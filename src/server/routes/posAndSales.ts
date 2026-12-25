import { Router } from 'express';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  customerLedgers,
  customers,
  invoicePayments,
  medicineBatches,
  medicines,
  paymentTransactions,
  pharmacies,
  saleItems,
  sales,
  stockMovements,
} from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import { adToBs, todayAd } from '../../lib/bsDate.ts';

export const posAndSalesRouter = Router();

interface SaleItemInput {
  medicineId: number;
  batchId?: number;
  qtySold: number;
  unitType: 'tablet' | 'capsule' | 'strip' | 'box' | 'bottle' | 'piece';
  discountPercent?: number;
}

function unitToBaseQty(
  qtySold: number,
  unitType: string,
  tabletsPerStrip: number,
  stripsPerBox: number,
): number {
  const perStrip = Math.max(1, tabletsPerStrip || 1);
  const perBox = Math.max(1, stripsPerBox || 1);
  if (unitType === 'tablet' || unitType === 'capsule' || unitType === 'bottle' || unitType === 'piece') {
    return Math.round(qtySold);
  }
  if (unitType === 'strip') {
    return Math.round(qtySold * perStrip);
  }
  if (unitType === 'box') {
    return Math.round(qtySold * perStrip * perBox);
  }
  return Math.round(qtySold);
}

// List sales (supports status, date range, search)
posAndSalesRouter.get('/', requirePermission('sales:view'), async (req: AuthRequest, res) => {
  try {
    const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : '';
    const dateFrom = typeof req.query['from'] === 'string' ? req.query['from'] : '';
    const dateTo = typeof req.query['to'] === 'string' ? req.query['to'] : '';

    const rows = await db
      .select()
      .from(sales)
      .orderBy(desc(sales.createdAt))
      .limit(250);

    const filtered = rows.filter((s) => {
      if (statusFilter && s.status !== statusFilter) return false;
      if (dateFrom && s.saleDate < dateFrom) return false;
      if (dateTo && s.saleDate > dateTo) return false;
      return true;
    });

    res.json({ sales: filtered });
  } catch (error) {
    console.error('Failed to list sales:', error);
    res.status(500).json({ error: 'Unable to load sales history.' });
  }
});

// Get single sale with items + pharmacy info for thermal/A4 print
posAndSalesRouter.get('/:id', requirePermission('sales:view'), async (req: AuthRequest, res) => {
  try {
    const saleId = Number(req.params['id']);
    if (!Number.isInteger(saleId) || saleId <= 0) {
      res.status(400).json({ error: 'Invalid invoice ID.' });
      return;
    }

    const [sale] = await db.select().from(sales).where(eq(sales.id, saleId)).limit(1);
    if (!sale) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }

    const items = await db.select().from(saleItems).where(eq(saleItems.saleId, saleId));
    const payments = await db.select().from(invoicePayments).where(eq(invoicePayments.saleId, saleId));
    const [pharmacy] = await db.select().from(pharmacies).limit(1);

    res.json({ sale, items, payments, pharmacy });
  } catch (error) {
    console.error('Failed to fetch invoice:', error);
    res.status(500).json({ error: 'Unable to load invoice details.' });
  }
});

// Create POS Bill (Completed or Suspended) — Full Atomic Transaction + FEFO + Expiry Guard
posAndSalesRouter.post('/', requirePermission('pos:bill'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      invoiceType?: 'PAN' | 'VAT';
      customerId?: number | null;
      customerName?: string;
      customerPhone?: string;
      customerPan?: string;
      prescriptionRef?: string;
      discountPercent?: number;
      paymentMethod?: 'cash' | 'credit' | 'esewa' | 'khalti' | 'fonepay' | 'mixed';
      paidAmount?: number;
      payments?: { method: string; amount: number; referenceNo?: string; transactionUuid?: string }[];
      status?: 'completed' | 'suspended';
      resumedSaleId?: number;
      notes?: string;
      items?: SaleItemInput[];
    };

    const itemsInput = Array.isArray(body.items) ? body.items : [];
    if (itemsInput.length === 0) {
      res.status(400).json({ error: 'Add at least one medicine to generate a bill.' });
      return;
    }

    const status = body.status === 'suspended' ? 'suspended' : 'completed';
    const paymentMethod = body.paymentMethod || 'cash';
    const today = todayAd();
    const todayBsStr = adToBs(today).formatted;
    const authUser = req.authUser!;

    const created = await db.transaction(async (tx) => {
      const [pharmacy] = await tx.select().from(pharmacies).limit(1);
      const vatPercent = parseFloat(pharmacy?.defaultVatPercent || '13') || 13;
      const prefix = pharmacy?.invoicePrefix || 'HCP';
      const fiscalShort = (pharmacy?.fiscalYearBs || '2083/84').split('/')[0];

      // Delete old suspended draft if resuming and completing
      if (body.resumedSaleId && Number.isInteger(body.resumedSaleId)) {
        const [draft] = await tx
          .select()
          .from(sales)
          .where(and(eq(sales.id, body.resumedSaleId), eq(sales.status, 'suspended')))
          .limit(1);
        if (draft) {
          await tx.delete(saleItems).where(eq(saleItems.saleId, draft.id));
          await tx.delete(sales).where(eq(sales.id, draft.id));
        }
      }

      // Generate unique sequential invoice number
      const seqResult = await tx.execute(
        sql`SELECT COUNT(*)::int AS cnt FROM sales`,
      );
      const nextNum = Number((seqResult.rows[0] as { cnt?: number })?.cnt ?? 0) + 1;
      const suffix = status === 'suspended' ? `HOLD-${Date.now().toString().slice(-5)}` : String(nextNum).padStart(4, '0');
      const invoiceNo = `${prefix}-${fiscalShort}-${suffix}`;

      // Resolve customer if provided
      let customerRecord: typeof customers.$inferSelect | null = null;
      if (body.customerId) {
        const [c] = await tx.select().from(customers).where(eq(customers.id, body.customerId)).limit(1);
        if (c) customerRecord = c;
      }

      if (status === 'completed' && paymentMethod === 'credit' && !customerRecord) {
        throw new Error('VALIDATION: Select a registered customer account for Credit (Udharo) billing.');
      }

      // If digital QR payment is claimed on completion, enforce verified payment transaction check!
      const incomingPayments = Array.isArray(body.payments) ? body.payments : [];
      for (const p of incomingPayments) {
        if (['esewa', 'khalti', 'fonepay'].includes(p.method)) {
          if (!p.transactionUuid) {
            throw new Error(
              `VALIDATION: ${p.method.toUpperCase()} payments require an official verified QR transaction. Never mark paid without provider verification.`,
            );
          }
          const [pt] = await tx
            .select()
            .from(paymentTransactions)
            .where(eq(paymentTransactions.transactionUuid, p.transactionUuid))
            .limit(1);
          if (!pt || pt.status !== 'verified') {
            throw new Error(
              `VALIDATION: ${p.method.toUpperCase()} transaction ${p.transactionUuid} is not verified by the payment gateway yet.`,
            );
          }
        }
      }

      if (
        status === 'completed' &&
        ['esewa', 'khalti', 'fonepay'].includes(paymentMethod) &&
        incomingPayments.length === 0
      ) {
        throw new Error(
          `VALIDATION: Generate and verify the official ${paymentMethod.toUpperCase()} QR payment before completing the bill.`,
        );
      }

      const resolvedLineItems: {
        medicineId: number;
        batchId: number;
        batchNumber: string;
        expiryDate: string;
        medicineName: string;
        qtySold: number;
        unitType: string;
        qtyBase: number;
        unitRate: number;
        costRateBase: number;
        discountAmount: number;
        isVatApplicable: boolean;
        vatAmount: number;
        lineTotal: number;
      }[] = [];

      let subtotal = 0;
      let totalLineDiscount = 0;
      let taxableAmount = 0;
      let nonTaxableAmount = 0;
      let totalVat = 0;
      const billDiscountPct = Math.min(50, Math.max(0, Number(body.discountPercent || 0)));

      for (const item of itemsInput) {
        if (!item.medicineId || !item.qtySold || item.qtySold <= 0) {
          throw new Error('VALIDATION: Each line item must have a valid medicine and positive quantity.');
        }

        const [med] = await tx
          .select()
          .from(medicines)
          .where(eq(medicines.id, item.medicineId))
          .limit(1);
        if (!med) {
          throw new Error(`VALIDATION: Medicine ID ${item.medicineId} not found.`);
        }

        const neededBase = unitToBaseQty(
          Number(item.qtySold),
          item.unitType || med.unitType,
          med.tabletsPerStrip,
          med.stripsPerBox,
        );
        if (neededBase <= 0) {
          throw new Error(`VALIDATION: Invalid quantity for ${med.name}.`);
        }

        // Load active, non-expired batches sorted strictly by earliest expiryDate (FEFO!)
        const availableBatches = await tx
          .select()
          .from(medicineBatches)
          .where(
            and(
              eq(medicineBatches.medicineId, med.id),
              eq(medicineBatches.status, 'active'),
              gt(medicineBatches.qtyBase, 0),
            ),
          )
          .orderBy(asc(medicineBatches.expiryDate), asc(medicineBatches.id));

        // Filter out expired batches (expiryDate <= today)
        const nonExpiredBatches = availableBatches.filter((b) => b.expiryDate > today);

        if (item.batchId) {
          const chosen = availableBatches.find((b) => b.id === item.batchId);
          if (chosen && chosen.expiryDate <= today) {
            throw new Error(
              `VALIDATION: Batch ${chosen.batchNumber} of ${med.name} expired on ${chosen.expiryDate} and cannot be sold.`,
            );
          }
          // Prioritize requested non-expired batch first if valid, then FEFO remaining
          nonExpiredBatches.sort((a, b) => {
            if (a.id === item.batchId) return -1;
            if (b.id === item.batchId) return 1;
            return a.expiryDate.localeCompare(b.expiryDate);
          });
        }

        const totalNonExpiredStock = nonExpiredBatches.reduce((sum, b) => sum + b.qtyBase, 0);
        if (status === 'completed' && totalNonExpiredStock < neededBase) {
          throw new Error(
            `VALIDATION: Insufficient non-expired stock for ${med.name}. Requested ${neededBase} ${med.baseUnit}, available ${totalNonExpiredStock}.`,
          );
        }

        // Allocate across batches via FEFO
        let remainingBase = neededBase;
        const batchesToUse =
          nonExpiredBatches.length > 0
            ? nonExpiredBatches
            : availableBatches.slice(0, 1);

        if (batchesToUse.length === 0) {
          throw new Error(`VALIDATION: No active stock batch available for ${med.name}.`);
        }

        for (const batch of batchesToUse) {
          if (remainingBase <= 0) break;
          const takeBase =
            status === 'suspended' ? remainingBase : Math.min(batch.qtyBase, remainingBase);
          if (takeBase <= 0) continue;

          const sellBase = parseFloat(batch.sellingPricePerBase || '0');
          const costBase = parseFloat(batch.purchasePricePerBase || '0');
          const perStrip = Math.max(1, med.tabletsPerStrip || 1);
          const perBox = Math.max(1, med.stripsPerBox || 1);

          let qtyInUnit = takeBase;
          let unitRate = sellBase;
          if (item.unitType === 'strip') {
            qtyInUnit = Number((takeBase / perStrip).toFixed(2));
            unitRate = parseFloat(batch.sellingPricePerStrip || String(sellBase * perStrip));
          } else if (item.unitType === 'box') {
            qtyInUnit = Number((takeBase / (perStrip * perBox)).toFixed(2));
            unitRate = parseFloat(batch.sellingPricePerStrip || String(sellBase * perStrip)) * perBox;
          }

          const grossLine = Number((takeBase * sellBase).toFixed(2));
          const itemDiscPct = Math.min(50, Math.max(0, Number(item.discountPercent || 0)));
          const combinedDiscPct = Math.min(50, itemDiscPct + billDiscountPct);
          const lineDiscount = Number(((grossLine * combinedDiscPct) / 100).toFixed(2));
          const netBeforeVat = Number((grossLine - lineDiscount).toFixed(2));

          const invoiceIsVat = (body.invoiceType || (pharmacy?.isVatRegistered ? 'VAT' : 'PAN')) === 'VAT';
          const applyVat = invoiceIsVat && med.isVatApplicable;
          const lineVat = applyVat ? Number(((netBeforeVat * vatPercent) / 100).toFixed(2)) : 0;
          const lineTotal = Number((netBeforeVat + lineVat).toFixed(2));

          subtotal += grossLine;
          totalLineDiscount += lineDiscount;
          if (applyVat) {
            taxableAmount += netBeforeVat;
            totalVat += lineVat;
          } else {
            nonTaxableAmount += netBeforeVat;
          }

          resolvedLineItems.push({
            medicineId: med.id,
            batchId: batch.id,
            batchNumber: batch.batchNumber,
            expiryDate: batch.expiryDate,
            medicineName: med.name,
            qtySold: qtyInUnit,
            unitType: item.unitType || med.unitType,
            qtyBase: takeBase,
            unitRate,
            costRateBase: costBase,
            discountAmount: lineDiscount,
            isVatApplicable: applyVat,
            vatAmount: lineVat,
            lineTotal,
          });

          if (status === 'completed') {
            const newQty = batch.qtyBase - takeBase;
            await tx
              .update(medicineBatches)
              .set({
                qtyBase: newQty,
                status: newQty <= 0 ? 'depleted' : 'active',
              })
              .where(eq(medicineBatches.id, batch.id));

            await tx.insert(stockMovements).values({
              medicineId: med.id,
              batchId: batch.id,
              branchId: authUser.branchId ?? 1,
              movementType: 'sale',
              qtyBaseDelta: -takeBase,
              referenceNo: invoiceNo,
              reason: `POS Sale (${qtyInUnit} ${item.unitType || med.unitType})`,
              userId: authUser.id,
            });
          }

          remainingBase -= takeBase;
        }
      }

      const grandTotal = Number((taxableAmount + nonTaxableAmount + totalVat).toFixed(2));
      let paidAmount =
        body.paidAmount !== undefined ? Number(body.paidAmount) : paymentMethod === 'credit' ? 0 : grandTotal;
      if (paymentMethod === 'cash' && paidAmount > grandTotal) {
        paidAmount = grandTotal;
      }
      paidAmount = Math.max(0, Math.min(grandTotal, Number(paidAmount.toFixed(2))));
      const dueAmount = status === 'completed' ? Number(Math.max(0, grandTotal - paidAmount).toFixed(2)) : 0;

      if (status === 'completed' && dueAmount > 0 && !customerRecord) {
        throw new Error('VALIDATION: Partial/Credit due amount requires selecting a customer account.');
      }

      const [insertedSale] = await tx
        .insert(sales)
        .values({
          invoiceNo,
          invoiceType: body.invoiceType || (taxableAmount > 0 ? 'VAT' : 'PAN'),
          customerId: customerRecord?.id ?? null,
          customerName: customerRecord?.name || body.customerName?.trim() || 'Walk-in Customer',
          customerPhone: customerRecord?.phone || body.customerPhone?.trim() || '',
          customerPan: customerRecord?.panNumber || body.customerPan?.trim() || '',
          prescriptionRef: body.prescriptionRef?.trim() || '',
          branchId: authUser.branchId ?? 1,
          userId: authUser.id,
          saleDate: today,
          saleDateBs: todayBsStr,
          subtotal: subtotal.toFixed(2),
          discountPercent: billDiscountPct.toFixed(2),
          discountAmount: totalLineDiscount.toFixed(2),
          taxableAmount: taxableAmount.toFixed(2),
          nonTaxableAmount: nonTaxableAmount.toFixed(2),
          vatAmount: totalVat.toFixed(2),
          grandTotal: grandTotal.toFixed(2),
          paidAmount: paidAmount.toFixed(2),
          dueAmount: dueAmount.toFixed(2),
          paymentMethod,
          status,
          notes: body.notes?.trim() || '',
        })
        .returning();

      await tx.insert(saleItems).values(
        resolvedLineItems.map((li) => ({
          saleId: insertedSale.id,
          medicineId: li.medicineId,
          batchId: li.batchId,
          batchNumber: li.batchNumber,
          expiryDate: li.expiryDate,
          medicineName: li.medicineName,
          qtySold: li.qtySold.toFixed(2),
          unitType: li.unitType,
          qtyBase: li.qtyBase,
          unitRate: li.unitRate.toFixed(4),
          costRateBase: li.costRateBase.toFixed(4),
          discountAmount: li.discountAmount.toFixed(2),
          isVatApplicable: li.isVatApplicable,
          vatAmount: li.vatAmount.toFixed(2),
          lineTotal: li.lineTotal.toFixed(2),
        })),
      );

      if (status === 'completed') {
        if (incomingPayments.length > 0) {
          for (const p of incomingPayments) {
            if (p.amount > 0) {
              await tx.insert(invoicePayments).values({
                saleId: insertedSale.id,
                method: p.method,
                amount: Number(p.amount).toFixed(2),
                referenceNo: p.referenceNo || p.transactionUuid || '',
                status: 'verified',
                userId: authUser.id,
              });
              if (p.transactionUuid) {
                await tx
                  .update(paymentTransactions)
                  .set({ saleId: insertedSale.id })
                  .where(eq(paymentTransactions.transactionUuid, p.transactionUuid));
              }
            }
          }
        } else if (paidAmount > 0) {
          await tx.insert(invoicePayments).values({
            saleId: insertedSale.id,
            method: paymentMethod === 'credit' ? 'cash' : paymentMethod,
            amount: paidAmount.toFixed(2),
            referenceNo: `POS-${invoiceNo}`,
            status: 'verified',
            userId: authUser.id,
          });
        }

        // Credit Udharo update
        if (dueAmount > 0 && customerRecord) {
          const prevDue = parseFloat(customerRecord.currentDue || '0');
          const newDue = Number((prevDue + dueAmount).toFixed(2));
          await tx
            .update(customers)
            .set({ currentDue: newDue.toFixed(2) })
            .where(eq(customers.id, customerRecord.id));

          await tx.insert(customerLedgers).values({
            customerId: customerRecord.id,
            entryType: 'credit_sale',
            referenceNo: invoiceNo,
            debit: dueAmount.toFixed(2),
            credit: '0.00',
            balanceAfter: newDue.toFixed(2),
            paymentMethod: 'credit',
            notes: `Credit balance from invoice ${invoiceNo}`,
            entryDate: today,
            entryDateBs: todayBsStr,
            userId: authUser.id,
          });
        }

        await tx.insert(auditLogs).values({
          userId: authUser.id,
          userEmail: authUser.email,
          action: 'SALE_COMPLETED',
          entityType: 'sale',
          entityId: String(insertedSale.id),
          summary: `Issued ${insertedSale.invoiceType} invoice ${invoiceNo} for Rs. ${grandTotal.toFixed(2)} (${paymentMethod})`,
        });
      }

      return { sale: insertedSale, items: resolvedLineItems, pharmacy };
    });

    res.status(201).json(created);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to complete sale.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Sale creation failed:', error);
    res.status(500).json({ error: 'Unable to complete bill transaction.' });
  }
});

// Cancel an invoice (Owner / Manager only) — restores batch stock & reverses customer credit
posAndSalesRouter.post('/:id/cancel', requirePermission('sales:cancel'), async (req: AuthRequest, res) => {
  try {
    const saleId = Number(req.params['id']);
    const reason = String((req.body as { reason?: string }).reason || 'Authorized cancellation').trim();
    const authUser = req.authUser!;
    const today = todayAd();
    const todayBsStr = adToBs(today).formatted;

    await db.transaction(async (tx) => {
      const [sale] = await tx.select().from(sales).where(eq(sales.id, saleId)).limit(1);
      if (!sale) throw new Error('VALIDATION: Invoice not found.');
      if (sale.status === 'cancelled') throw new Error('VALIDATION: Invoice is already cancelled.');

      const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, saleId));

      if (sale.status === 'completed') {
        for (const item of items) {
          if (item.batchId) {
            const [batch] = await tx
              .select()
              .from(medicineBatches)
              .where(eq(medicineBatches.id, item.batchId))
              .limit(1);
            if (batch) {
              const restored = batch.qtyBase + item.qtyBase;
              await tx
                .update(medicineBatches)
                .set({
                  qtyBase: restored,
                  status: batch.expiryDate > today ? 'active' : 'expired',
                })
                .where(eq(medicineBatches.id, batch.id));

              await tx.insert(stockMovements).values({
                medicineId: item.medicineId,
                batchId: batch.id,
                branchId: sale.branchId ?? 1,
                movementType: 'customer_return',
                qtyBaseDelta: item.qtyBase,
                referenceNo: sale.invoiceNo,
                reason: `Invoice cancelled: ${reason}`,
                userId: authUser.id,
              });
            }
          }
        }

        const dueNum = parseFloat(sale.dueAmount || '0');
        if (dueNum > 0 && sale.customerId) {
          const [cust] = await tx
            .select()
            .from(customers)
            .where(eq(customers.id, sale.customerId))
            .limit(1);
          if (cust) {
            const newDue = Math.max(0, Number((parseFloat(cust.currentDue || '0') - dueNum).toFixed(2)));
            await tx
              .update(customers)
              .set({ currentDue: newDue.toFixed(2) })
              .where(eq(customers.id, cust.id));

            await tx.insert(customerLedgers).values({
              customerId: cust.id,
              entryType: 'credit_note',
              referenceNo: `CANCEL-${sale.invoiceNo}`,
              debit: '0.00',
              credit: dueNum.toFixed(2),
              balanceAfter: newDue.toFixed(2),
              paymentMethod: 'credit',
              notes: `Reversal for cancelled invoice ${sale.invoiceNo}: ${reason}`,
              entryDate: today,
              entryDateBs: todayBsStr,
              userId: authUser.id,
            });
          }
        }
      }

      await tx
        .update(sales)
        .set({ status: 'cancelled', cancelledBy: authUser.id, cancelReason: reason })
        .where(eq(sales.id, saleId));

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'SALE_CANCELLED',
        entityType: 'sale',
        entityId: String(saleId),
        summary: `Cancelled invoice ${sale.invoiceNo} (Rs. ${sale.grandTotal}) — ${reason}`,
      });
    });

    res.json({ success: true });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to cancel invoice.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Cancel invoice error:', error);
    res.status(500).json({ error: 'Unable to cancel invoice.' });
  }
});
