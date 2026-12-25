import { Router } from 'express';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  creditNotes,
  customerLedgers,
  customers,
  manufacturers,
  medicineBatches,
  medicineCategories,
  medicines,
  purchaseItems,
  purchases,
  returns,
  saleItems,
  stockMovements,
  supplierLedgers,
  suppliers,
} from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import { adToBs, daysUntil, todayAd } from '../../lib/bsDate.ts';

export const inventoryAndPurchasesRouter = Router();

// List all medicines with aggregated non-expired stock, FEFO batch, categories, manufacturers
inventoryAndPurchasesRouter.get('/medicines', requirePermission('dashboard:view'), async (_req, res) => {
  try {
    const today = todayAd();
    const [allMeds, allBatches, allCats, allMfrs] = await Promise.all([
      db.select().from(medicines).where(eq(medicines.isActive, true)).orderBy(asc(medicines.name)),
      db.select().from(medicineBatches).orderBy(asc(medicineBatches.expiryDate)),
      db.select().from(medicineCategories).orderBy(asc(medicineCategories.name)),
      db.select().from(manufacturers).orderBy(asc(manufacturers.name)),
    ]);

    const catMap = new Map(allCats.map((c) => [c.id, c.name]));
    const mfrMap = new Map(allMfrs.map((m) => [m.id, m.name]));

    const enriched = allMeds.map((m) => {
      const medBatches = allBatches.filter((b) => b.medicineId === m.id);
      const sellableBatches = medBatches.filter(
        (b) => b.status === 'active' && b.qtyBase > 0 && b.expiryDate > today,
      );
      const expiredQty = medBatches
        .filter((b) => b.qtyBase > 0 && (b.expiryDate <= today || b.status === 'expired'))
        .reduce((s, b) => s + b.qtyBase, 0);
      const totalStockBase = sellableBatches.reduce((s, b) => s + b.qtyBase, 0);
      const fefoBatch = sellableBatches[0] || null;

      return {
        ...m,
        categoryName: m.categoryId ? catMap.get(m.categoryId) || '' : '',
        manufacturerName: m.manufacturerId ? mfrMap.get(m.manufacturerId) || '' : '',
        totalStockBase,
        expiredQtyBase: expiredQty,
        isLowStock: totalStockBase <= m.reorderLevelBase,
        fefoBatch,
        batches: medBatches,
      };
    });

    res.json({ medicines: enriched, categories: allCats, manufacturers: allMfrs });
  } catch (error) {
    console.error('Failed to load medicines:', error);
    res.status(500).json({ error: 'Unable to load medicine catalog.' });
  }
});

// Create medicine (with optional initial batch: mfgDate, expiryDate, qty, purchasePrice, sellingPrice)
inventoryAndPurchasesRouter.post('/medicines', requirePermission('medicines:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      code?: string;
      barcode?: string;
      name: string;
      genericName?: string;
      categoryId?: number | null;
      manufacturerId?: number | null;
      dosageForm?: string;
      strength?: string;
      unitType?: string;
      baseUnit?: string;
      tabletsPerStrip?: number;
      stripsPerBox?: number;
      reorderLevelBase?: number;
      isVatApplicable?: boolean;
      rackLocation?: string;
      isPrescriptionRequired?: boolean;
      // Initial batch fields
      batchNumber?: string;
      mfgDate?: string;
      expiryDate?: string;
      qtyUnit?: number;
      qtyUnitType?: 'strip' | 'tablet' | 'box' | 'bottle' | 'piece';
      purchasePrice?: number;
      sellingPrice?: number;
    };

    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Medicine name is required.' });
      return;
    }

    const qtyUnit = Number(body.qtyUnit || 0);
    if (qtyUnit > 0) {
      if (!body.mfgDate || !body.expiryDate) {
        res.status(400).json({ error: 'Mfg date and Expiry date are required when adding initial stock.' });
        return;
      }
      if (body.expiryDate <= body.mfgDate) {
        res.status(400).json({ error: 'Expiry date must be later than Mfg date.' });
        return;
      }
    }

    const code = body.code?.trim() || `MED-${Date.now().toString().slice(-5)}`;
    const barcode = body.barcode?.trim() || `89041${Date.now().toString().slice(-8)}`;
    const perStrip = Math.max(1, Number(body.tabletsPerStrip || 10));
    const perBox = Math.max(1, Number(body.stripsPerBox || 10));
    const authUser = req.authUser!;

    const result = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(medicines)
        .values({
          code,
          barcode,
          name: body.name.trim(),
          genericName: body.genericName?.trim() || '',
          categoryId: body.categoryId || null,
          manufacturerId: body.manufacturerId || null,
          dosageForm: body.dosageForm || 'Tablet',
          strength: body.strength?.trim() || '',
          unitType: body.unitType || 'strip',
          baseUnit: body.baseUnit || 'tablet',
          tabletsPerStrip: perStrip,
          stripsPerBox: perBox,
          reorderLevelBase: Math.max(0, Number(body.reorderLevelBase || 50)),
          isVatApplicable: Boolean(body.isVatApplicable),
          rackLocation: body.rackLocation?.trim() || '',
          isPrescriptionRequired: Boolean(body.isPrescriptionRequired),
        })
        .returning();

      let createdBatch: typeof medicineBatches.$inferSelect | null = null;

      if (qtyUnit > 0 && body.mfgDate && body.expiryDate) {
        const unitChoice = body.qtyUnitType || (body.unitType as 'strip' | 'tablet' | 'box' | 'bottle' | 'piece') || 'strip';
        let qtyBase = Math.round(qtyUnit);
        if (unitChoice === 'strip') qtyBase = Math.round(qtyUnit * perStrip);
        else if (unitChoice === 'box') qtyBase = Math.round(qtyUnit * perStrip * perBox);

        const sellStrip = Math.max(0, Number(body.sellingPrice || 0));
        const buyStrip = Math.max(0, Number(body.purchasePrice || 0));
        const sellBase = Number((sellStrip / perStrip).toFixed(4));
        const buyBase = Number((buyStrip / perStrip).toFixed(4));
        const batchNumber = body.batchNumber?.trim() || `B-${Date.now().toString().slice(-5)}`;

        const [batch] = await tx
          .insert(medicineBatches)
          .values({
            medicineId: created.id,
            branchId: authUser.branchId ?? 1,
            batchNumber,
            mfgDate: body.mfgDate,
            expiryDate: body.expiryDate,
            qtyBase,
            purchasePricePerStrip: buyStrip.toFixed(2),
            sellingPricePerStrip: sellStrip.toFixed(2),
            mrpPerStrip: sellStrip.toFixed(2),
            purchasePricePerBase: buyBase.toFixed(4),
            sellingPricePerBase: sellBase.toFixed(4),
            status: body.expiryDate > todayAd() ? 'active' : 'expired',
          })
          .returning();

        createdBatch = batch;

        await tx.insert(stockMovements).values({
          medicineId: created.id,
          batchId: batch.id,
          branchId: authUser.branchId ?? 1,
          movementType: 'adjustment_in',
          qtyBaseDelta: qtyBase,
          referenceNo: `INIT-${batchNumber}`,
          reason: `Initial stock added (${qtyUnit} ${unitChoice}, Exp ${body.expiryDate})`,
          userId: authUser.id,
        });
      }

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'MEDICINE_CREATED',
        entityType: 'medicine',
        entityId: String(created.id),
        summary: `Added medicine ${created.name} (${created.code})${createdBatch ? ` with batch ${createdBatch.batchNumber} (${createdBatch.qtyBase} base units)` : ''}`,
      });

      return { medicine: created, batch: createdBatch };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Create medicine failed:', error);
    res.status(400).json({ error: 'Unable to save medicine. Ensure code is unique.' });
  }
});

// Add a new stock batch (mfgDate, expiryDate, qty, price) to an existing medicine
inventoryAndPurchasesRouter.post('/medicines/:id/batches', requirePermission('medicines:manage'), async (req: AuthRequest, res) => {
  try {
    const medicineId = Number(req.params['id']);
    const body = req.body as {
      batchNumber?: string;
      mfgDate: string;
      expiryDate: string;
      qtyUnit: number;
      qtyUnitType?: 'strip' | 'tablet' | 'box' | 'bottle' | 'piece';
      purchasePrice?: number;
      sellingPrice: number;
    };

    if (!Number.isInteger(medicineId) || medicineId <= 0) {
      res.status(400).json({ error: 'Invalid medicine ID.' });
      return;
    }
    if (!body.mfgDate || !body.expiryDate || Number(body.qtyUnit) <= 0) {
      res.status(400).json({ error: 'Mfg date, Expiry date, and positive quantity are required.' });
      return;
    }
    if (body.expiryDate <= body.mfgDate) {
      res.status(400).json({ error: 'Expiry date must be after Mfg date.' });
      return;
    }

    const authUser = req.authUser!;
    const createdBatch = await db.transaction(async (tx) => {
      const [med] = await tx.select().from(medicines).where(eq(medicines.id, medicineId)).limit(1);
      if (!med || !med.isActive) throw new Error('VALIDATION: Medicine not found.');

      const perStrip = Math.max(1, med.tabletsPerStrip || 1);
      const perBox = Math.max(1, med.stripsPerBox || 1);
      const unitChoice = body.qtyUnitType || (med.unitType as 'strip' | 'tablet' | 'box' | 'bottle' | 'piece') || 'strip';

      let qtyBase = Math.round(Number(body.qtyUnit));
      if (unitChoice === 'strip') qtyBase = Math.round(Number(body.qtyUnit) * perStrip);
      else if (unitChoice === 'box') qtyBase = Math.round(Number(body.qtyUnit) * perStrip * perBox);

      const sellStrip = Math.max(0, Number(body.sellingPrice || 0));
      const buyStrip = Math.max(0, Number(body.purchasePrice || 0));
      const batchNumber = body.batchNumber?.trim() || `B-${Date.now().toString().slice(-5)}`;

      const [batch] = await tx
        .insert(medicineBatches)
        .values({
          medicineId: med.id,
          branchId: authUser.branchId ?? 1,
          batchNumber,
          mfgDate: body.mfgDate,
          expiryDate: body.expiryDate,
          qtyBase,
          purchasePricePerStrip: buyStrip.toFixed(2),
          sellingPricePerStrip: sellStrip.toFixed(2),
          mrpPerStrip: sellStrip.toFixed(2),
          purchasePricePerBase: (buyStrip / perStrip).toFixed(4),
          sellingPricePerBase: (sellStrip / perStrip).toFixed(4),
          status: body.expiryDate > todayAd() ? 'active' : 'expired',
        })
        .returning();

      await tx.insert(stockMovements).values({
        medicineId: med.id,
        batchId: batch.id,
        branchId: authUser.branchId ?? 1,
        movementType: 'adjustment_in',
        qtyBaseDelta: qtyBase,
        referenceNo: `BATCH-${batchNumber}`,
        reason: `Added batch ${batchNumber} (${body.qtyUnit} ${unitChoice}, Exp ${body.expiryDate})`,
        userId: authUser.id,
      });

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'BATCH_ADDED',
        entityType: 'batch',
        entityId: String(batch.id),
        summary: `Added batch ${batchNumber} to ${med.name}: ${qtyBase} ${med.baseUnit}, Exp ${body.expiryDate}, Sell Rs. ${sellStrip}`,
      });

      return batch;
    });

    res.status(201).json({ batch: createdBatch });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to add batch.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Add batch failed:', error);
    res.status(500).json({ error: 'Unable to add medicine batch.' });
  }
});

// Remove a medicine (hard delete if unreferenced; soft-archive if linked to past sales/purchases)
inventoryAndPurchasesRouter.delete('/medicines/:id', requirePermission('medicines:manage'), async (req: AuthRequest, res) => {
  try {
    const medicineId = Number(req.params['id']);
    if (!Number.isInteger(medicineId) || medicineId <= 0) {
      res.status(400).json({ error: 'Invalid medicine ID.' });
      return;
    }

    const authUser = req.authUser!;
    const outcome = await db.transaction(async (tx) => {
      const [med] = await tx.select().from(medicines).where(eq(medicines.id, medicineId)).limit(1);
      if (!med) throw new Error('VALIDATION: Medicine not found.');

      const [linkedSales, linkedPurchases, linkedReturns] = await Promise.all([
        tx.select({ id: saleItems.id }).from(saleItems).where(eq(saleItems.medicineId, medicineId)).limit(1),
        tx.select({ id: purchaseItems.id }).from(purchaseItems).where(eq(purchaseItems.medicineId, medicineId)).limit(1),
        tx.select({ id: returns.id }).from(returns).where(eq(returns.medicineId, medicineId)).limit(1),
      ]);

      const hasHistory = linkedSales.length > 0 || linkedPurchases.length > 0 || linkedReturns.length > 0;

      if (hasHistory) {
        await tx
          .update(medicineBatches)
          .set({ qtyBase: 0, status: 'depleted' })
          .where(eq(medicineBatches.medicineId, medicineId));
        await tx.update(medicines).set({ isActive: false }).where(eq(medicines.id, medicineId));
      } else {
        const medBatches = await tx
          .select({ id: medicineBatches.id })
          .from(medicineBatches)
          .where(eq(medicineBatches.medicineId, medicineId));
        if (medBatches.length > 0) {
          const batchIds = medBatches.map((b) => b.id);
          await tx.delete(stockMovements).where(inArray(stockMovements.batchId, batchIds));
          await tx.delete(medicineBatches).where(eq(medicineBatches.medicineId, medicineId));
        }
        await tx.delete(medicines).where(eq(medicines.id, medicineId));
      }

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'MEDICINE_REMOVED',
        entityType: 'medicine',
        entityId: String(medicineId),
        summary: `Removed medicine ${med.name} (${med.code})${hasHistory ? ' (archived to preserve invoice history)' : ''}`,
      });

      return { archived: hasHistory, name: med.name };
    });

    res.json({ success: true, ...outcome });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to remove medicine.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Remove medicine failed:', error);
    res.status(500).json({ error: 'Unable to remove medicine.' });
  }
});

// Remove an individual batch
inventoryAndPurchasesRouter.delete('/batches/:id', requirePermission('medicines:manage'), async (req: AuthRequest, res) => {
  try {
    const batchId = Number(req.params['id']);
    if (!Number.isInteger(batchId) || batchId <= 0) {
      res.status(400).json({ error: 'Invalid batch ID.' });
      return;
    }
    const authUser = req.authUser!;

    await db.transaction(async (tx) => {
      const [batch] = await tx.select().from(medicineBatches).where(eq(medicineBatches.id, batchId)).limit(1);
      if (!batch) throw new Error('VALIDATION: Batch not found.');

      const [linkedSales, linkedPurchases, linkedReturns] = await Promise.all([
        tx.select({ id: saleItems.id }).from(saleItems).where(eq(saleItems.batchId, batchId)).limit(1),
        tx.select({ id: purchaseItems.id }).from(purchaseItems).where(eq(purchaseItems.batchId, batchId)).limit(1),
        tx.select({ id: returns.id }).from(returns).where(eq(returns.batchId, batchId)).limit(1),
      ]);

      const hasHistory = linkedSales.length > 0 || linkedPurchases.length > 0 || linkedReturns.length > 0;
      if (hasHistory) {
        await tx
          .update(medicineBatches)
          .set({ qtyBase: 0, status: 'depleted' })
          .where(eq(medicineBatches.id, batchId));
      } else {
        await tx.delete(stockMovements).where(eq(stockMovements.batchId, batchId));
        await tx.delete(medicineBatches).where(eq(medicineBatches.id, batchId));
      }

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'BATCH_REMOVED',
        entityType: 'batch',
        entityId: String(batchId),
        summary: `Removed batch ${batch.batchNumber} (${batch.qtyBase} base units)`,
      });
    });

    res.json({ success: true });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to remove batch.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Remove batch failed:', error);
    res.status(500).json({ error: 'Unable to remove batch.' });
  }
});

// Bulk CSV/JSON medicine import
inventoryAndPurchasesRouter.post('/medicines/bulk-import', requirePermission('medicines:manage'), async (req: AuthRequest, res) => {
  try {
    const rows = (req.body as { rows?: Record<string, string>[] }).rows;
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'No rows provided for import.' });
      return;
    }

    let importedCount = 0;
    await db.transaction(async (tx) => {
      for (const r of rows.slice(0, 200)) {
        const name = (r['name'] || r['Name'] || '').trim();
        if (!name) continue;
        const code = (r['code'] || r['Code'] || `IMP-${Date.now().toString().slice(-4)}-${importedCount}`).trim();
        const tabletsPerStrip = Math.max(1, Number(r['tabletsPerStrip'] || r['tablets_per_strip'] || 10));
        await tx
          .insert(medicines)
          .values({
            code,
            barcode: (r['barcode'] || r['Barcode'] || `89049${Date.now().toString().slice(-7)}${importedCount}`).trim(),
            name,
            genericName: (r['genericName'] || r['generic_name'] || '').trim(),
            dosageForm: (r['dosageForm'] || 'Tablet').trim(),
            strength: (r['strength'] || '').trim(),
            unitType: (r['unitType'] || 'strip').trim(),
            baseUnit: (r['baseUnit'] || 'tablet').trim(),
            tabletsPerStrip,
            stripsPerBox: Math.max(1, Number(r['stripsPerBox'] || 10)),
            reorderLevelBase: Math.max(0, Number(r['reorderLevelBase'] || 50)),
            isVatApplicable: String(r['isVatApplicable'] || '').toLowerCase() === 'true',
            rackLocation: (r['rackLocation'] || '').trim(),
          })
          .onConflictDoNothing({ target: medicines.code });
        importedCount += 1;
      }

      await tx.insert(auditLogs).values({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'MEDICINE_BULK_IMPORT',
        entityType: 'medicine',
        summary: `Bulk imported ${importedCount} medicine rows`,
      });
    });

    res.json({ importedCount });
  } catch (error) {
    console.error('Bulk import failed:', error);
    res.status(500).json({ error: 'Bulk import failed.' });
  }
});

// Batch & Expiry Explorer
inventoryAndPurchasesRouter.get('/batches', requirePermission('inventory:view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: medicineBatches.id,
        medicineId: medicineBatches.medicineId,
        medicineName: medicines.name,
        genericName: medicines.genericName,
        medicineCode: medicines.code,
        tabletsPerStrip: medicines.tabletsPerStrip,
        baseUnit: medicines.baseUnit,
        unitType: medicines.unitType,
        batchNumber: medicineBatches.batchNumber,
        mfgDate: medicineBatches.mfgDate,
        expiryDate: medicineBatches.expiryDate,
        qtyBase: medicineBatches.qtyBase,
        purchasePricePerStrip: medicineBatches.purchasePricePerStrip,
        sellingPricePerStrip: medicineBatches.sellingPricePerStrip,
        mrpPerStrip: medicineBatches.mrpPerStrip,
        purchasePricePerBase: medicineBatches.purchasePricePerBase,
        sellingPricePerBase: medicineBatches.sellingPricePerBase,
        status: medicineBatches.status,
      })
      .from(medicineBatches)
      .innerJoin(medicines, eq(medicineBatches.medicineId, medicines.id))
      .where(eq(medicines.isActive, true))
      .orderBy(asc(medicineBatches.expiryDate));

    const enriched = rows.map((b) => {
      const daysLeft = daysUntil(b.expiryDate);
      let expiryBucket: 'expired' | 'within_30' | 'within_60' | 'within_90' | 'safe' = 'safe';
      if (daysLeft <= 0 || b.status === 'expired') expiryBucket = 'expired';
      else if (daysLeft <= 30) expiryBucket = 'within_30';
      else if (daysLeft <= 60) expiryBucket = 'within_60';
      else if (daysLeft <= 90) expiryBucket = 'within_90';

      const stockValueCost = Number((b.qtyBase * parseFloat(b.purchasePricePerBase || '0')).toFixed(2));
      const stockValueRetail = Number((b.qtyBase * parseFloat(b.sellingPricePerBase || '0')).toFixed(2));

      return { ...b, daysLeft, expiryBucket, stockValueCost, stockValueRetail };
    });

    res.json({ batches: enriched });
  } catch (error) {
    console.error('Failed to load batches:', error);
    res.status(500).json({ error: 'Unable to load batch & expiry data.' });
  }
});

// Stock Adjustment / Damage / Expired Write-off / Physical Verification
inventoryAndPurchasesRouter.post('/batches/adjust', requirePermission('inventory:adjust'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      batchId: number;
      movementType: 'adjustment_in' | 'adjustment_out' | 'damaged' | 'expired_writeoff' | 'transfer';
      qtyBase: number;
      reason: string;
    };

    if (!body.batchId || !body.qtyBase || body.qtyBase <= 0) {
      res.status(400).json({ error: 'Valid batch and positive base quantity are required.' });
      return;
    }

    const authUser = req.authUser!;
    const delta = body.movementType === 'adjustment_in' ? Math.round(body.qtyBase) : -Math.round(body.qtyBase);

    await db.transaction(async (tx) => {
      const [batch] = await tx
        .select()
        .from(medicineBatches)
        .where(eq(medicineBatches.id, body.batchId))
        .limit(1);
      if (!batch) throw new Error('VALIDATION: Batch not found.');

      const nextQty = batch.qtyBase + delta;
      if (nextQty < 0) {
        throw new Error(`VALIDATION: Cannot deduct ${Math.abs(delta)}; batch only has ${batch.qtyBase} base units.`);
      }

      const nextStatus =
        body.movementType === 'damaged' && nextQty === 0
          ? 'damaged'
          : body.movementType === 'expired_writeoff'
            ? 'expired'
            : nextQty === 0
              ? 'depleted'
              : batch.status;

      await tx
        .update(medicineBatches)
        .set({ qtyBase: nextQty, status: nextStatus })
        .where(eq(medicineBatches.id, batch.id));

      await tx.insert(stockMovements).values({
        medicineId: batch.medicineId,
        batchId: batch.id,
        branchId: authUser.branchId ?? 1,
        movementType: body.movementType,
        qtyBaseDelta: delta,
        referenceNo: `ADJ-${Date.now().toString().slice(-6)}`,
        reason: body.reason?.trim() || body.movementType,
        userId: authUser.id,
      });

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'STOCK_ADJUSTED',
        entityType: 'batch',
        entityId: String(batch.id),
        summary: `Adjusted batch ${batch.batchNumber} by ${delta} base units (${body.movementType}): ${body.reason || 'Stock verification'}`,
      });
    });

    res.json({ success: true });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Stock adjustment failed.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Stock adjustment failed:', error);
    res.status(500).json({ error: 'Unable to save stock adjustment.' });
  }
});

// Stock Movements history
inventoryAndPurchasesRouter.get('/stock-movements', requirePermission('inventory:view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: stockMovements.id,
        medicineName: medicines.name,
        batchNumber: medicineBatches.batchNumber,
        movementType: stockMovements.movementType,
        qtyBaseDelta: stockMovements.qtyBaseDelta,
        referenceNo: stockMovements.referenceNo,
        reason: stockMovements.reason,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(medicines, eq(stockMovements.medicineId, medicines.id))
      .innerJoin(medicineBatches, eq(stockMovements.batchId, medicineBatches.id))
      .orderBy(desc(stockMovements.createdAt))
      .limit(150);

    res.json({ movements: rows });
  } catch (error) {
    console.error('Failed to load stock movements:', error);
    res.status(500).json({ error: 'Unable to load stock movement log.' });
  }
});

// List Purchases
inventoryAndPurchasesRouter.get('/purchases', requirePermission('purchases:manage'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: purchases.id,
        purchaseNo: purchases.purchaseNo,
        supplierInvoiceNo: purchases.supplierInvoiceNo,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        purchaseDate: purchases.purchaseDate,
        purchaseDateBs: purchases.purchaseDateBs,
        subtotal: purchases.subtotal,
        vatAmount: purchases.vatAmount,
        grandTotal: purchases.grandTotal,
        paidAmount: purchases.paidAmount,
        dueAmount: purchases.dueAmount,
        paymentStatus: purchases.paymentStatus,
        notes: purchases.notes,
        createdAt: purchases.createdAt,
      })
      .from(purchases)
      .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .orderBy(desc(purchases.createdAt))
      .limit(200);

    res.json({ purchases: rows });
  } catch (error) {
    console.error('Failed to load purchases:', error);
    res.status(500).json({ error: 'Unable to load purchase records.' });
  }
});

// Create Purchase Entry — Creates/updates batches & updates supplier due ledger atomically
inventoryAndPurchasesRouter.post('/purchases', requirePermission('purchases:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      supplierId: number;
      supplierInvoiceNo?: string;
      purchaseDate?: string;
      paidAmount?: number;
      notes?: string;
      items: {
        medicineId: number;
        batchNumber: string;
        mfgDate: string;
        expiryDate: string;
        qtyUnit: number;
        unitType: 'box' | 'strip' | 'bottle' | 'piece';
        ratePerUnit: number;
        sellingPricePerStrip: number;
        mrpPerStrip?: number;
        vatPercent?: number;
      }[];
    };

    if (!body.supplierId || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Supplier and at least one purchase item are required.' });
      return;
    }

    const authUser = req.authUser!;
    const pDate = body.purchaseDate || todayAd();
    const pDateBs = adToBs(pDate).formatted;

    const created = await db.transaction(async (tx) => {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, body.supplierId))
        .limit(1);
      if (!supplier) throw new Error('VALIDATION: Supplier not found.');

      const seq = await tx.execute(sql`SELECT COUNT(*)::int AS cnt FROM purchases`);
      const nextNum = Number((seq.rows[0] as { cnt?: number })?.cnt ?? 0) + 1;
      const purchaseNo = `PUR-${pDateBs.slice(0, 4)}-${String(nextNum).padStart(4, '0')}`;

      let subtotal = 0;
      let taxableAmount = 0;
      let vatAmount = 0;

      const preparedItems: {
        medicineId: number;
        batchId: number;
        batchNumber: string;
        mfgDate: string;
        expiryDate: string;
        qtyUnit: number;
        unitType: string;
        qtyBase: number;
        ratePerUnit: number;
        mrpPerUnit: number;
        sellingPricePerUnit: number;
        vatPercent: number;
        lineTotal: number;
      }[] = [];

      for (const item of body.items) {
        const [med] = await tx
          .select()
          .from(medicines)
          .where(eq(medicines.id, item.medicineId))
          .limit(1);
        if (!med) throw new Error(`VALIDATION: Medicine ID ${item.medicineId} not found.`);
        if (!item.batchNumber?.trim() || !item.expiryDate) {
          throw new Error(`VALIDATION: Batch number and expiry date are required for ${med.name}.`);
        }

        const perStrip = Math.max(1, med.tabletsPerStrip || 1);
        const perBox = Math.max(1, med.stripsPerBox || 1);

        let qtyBase = Math.round(item.qtyUnit);
        let purchasePerStrip = Number(item.ratePerUnit);
        if (item.unitType === 'strip') {
          qtyBase = Math.round(item.qtyUnit * perStrip);
          purchasePerStrip = Number(item.ratePerUnit);
        } else if (item.unitType === 'box') {
          qtyBase = Math.round(item.qtyUnit * perStrip * perBox);
          purchasePerStrip = Number((item.ratePerUnit / perBox).toFixed(2));
        }

        const sellingPerStrip = Number(item.sellingPricePerStrip || purchasePerStrip * 1.25);
        const mrpPerStrip = Number(item.mrpPerStrip || sellingPerStrip);
        const purchasePerBase = Number((purchasePerStrip / perStrip).toFixed(4));
        const sellingPerBase = Number((sellingPerStrip / perStrip).toFixed(4));

        const lineBase = Number((item.qtyUnit * item.ratePerUnit).toFixed(2));
        const vatPct = Number(item.vatPercent ?? (med.isVatApplicable ? 13 : 0));
        const lineVat = vatPct > 0 ? Number(((lineBase * vatPct) / 100).toFixed(2)) : 0;
        const lineTotal = Number((lineBase + lineVat).toFixed(2));

        subtotal += lineBase;
        if (vatPct > 0) {
          taxableAmount += lineBase;
          vatAmount += lineVat;
        }

        const [newBatch] = await tx
          .insert(medicineBatches)
          .values({
            medicineId: med.id,
            branchId: authUser.branchId ?? 1,
            supplierId: supplier.id,
            batchNumber: item.batchNumber.trim(),
            mfgDate: item.mfgDate || pDate,
            expiryDate: item.expiryDate,
            qtyBase,
            purchasePricePerStrip: purchasePerStrip.toFixed(2),
            sellingPricePerStrip: sellingPerStrip.toFixed(2),
            mrpPerStrip: mrpPerStrip.toFixed(2),
            purchasePricePerBase: purchasePerBase.toFixed(4),
            sellingPricePerBase: sellingPerBase.toFixed(4),
            status: item.expiryDate > todayAd() ? 'active' : 'expired',
          })
          .returning();

        await tx.insert(stockMovements).values({
          medicineId: med.id,
          batchId: newBatch.id,
          branchId: authUser.branchId ?? 1,
          movementType: 'purchase',
          qtyBaseDelta: qtyBase,
          referenceNo: purchaseNo,
          reason: `Purchase from ${supplier.name} (${item.qtyUnit} ${item.unitType})`,
          userId: authUser.id,
        });

        preparedItems.push({
          medicineId: med.id,
          batchId: newBatch.id,
          batchNumber: newBatch.batchNumber,
          mfgDate: newBatch.mfgDate,
          expiryDate: newBatch.expiryDate,
          qtyUnit: item.qtyUnit,
          unitType: item.unitType,
          qtyBase,
          ratePerUnit: item.ratePerUnit,
          mrpPerUnit: mrpPerStrip,
          sellingPricePerUnit: sellingPerStrip,
          vatPercent: vatPct,
          lineTotal,
        });
      }

      const grandTotal = Number((subtotal + vatAmount).toFixed(2));
      const paidAmount = Math.max(0, Math.min(grandTotal, Number(body.paidAmount ?? grandTotal)));
      const dueAmount = Number(Math.max(0, grandTotal - paidAmount).toFixed(2));
      const paymentStatus = dueAmount <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'credit';

      const [purchase] = await tx
        .insert(purchases)
        .values({
          purchaseNo,
          supplierInvoiceNo: body.supplierInvoiceNo?.trim() || '',
          supplierId: supplier.id,
          branchId: authUser.branchId ?? 1,
          userId: authUser.id,
          purchaseDate: pDate,
          purchaseDateBs: pDateBs,
          subtotal: subtotal.toFixed(2),
          discountAmount: '0.00',
          taxableAmount: taxableAmount.toFixed(2),
          vatAmount: vatAmount.toFixed(2),
          grandTotal: grandTotal.toFixed(2),
          paidAmount: paidAmount.toFixed(2),
          dueAmount: dueAmount.toFixed(2),
          paymentStatus,
          notes: body.notes?.trim() || '',
        })
        .returning();

      await tx.insert(purchaseItems).values(
        preparedItems.map((pi) => ({
          purchaseId: purchase.id,
          medicineId: pi.medicineId,
          batchId: pi.batchId,
          batchNumber: pi.batchNumber,
          mfgDate: pi.mfgDate,
          expiryDate: pi.expiryDate,
          qtyUnit: pi.qtyUnit.toFixed(2),
          unitType: pi.unitType,
          qtyBase: pi.qtyBase,
          ratePerUnit: pi.ratePerUnit.toFixed(2),
          mrpPerUnit: pi.mrpPerUnit.toFixed(2),
          sellingPricePerUnit: pi.sellingPricePerUnit.toFixed(2),
          vatPercent: pi.vatPercent.toFixed(2),
          lineTotal: pi.lineTotal.toFixed(2),
        })),
      );

      if (dueAmount > 0) {
        const nextBal = Number((parseFloat(supplier.currentBalance || '0') + dueAmount).toFixed(2));
        await tx
          .update(suppliers)
          .set({ currentBalance: nextBal.toFixed(2) })
          .where(eq(suppliers.id, supplier.id));

        await tx.insert(supplierLedgers).values({
          supplierId: supplier.id,
          entryType: 'credit_purchase',
          referenceNo: purchaseNo,
          debit: '0.00',
          credit: dueAmount.toFixed(2),
          balanceAfter: nextBal.toFixed(2),
          paymentMethod: 'credit',
          notes: `Supplier invoice ${body.supplierInvoiceNo || purchaseNo}`,
          entryDate: pDate,
          entryDateBs: pDateBs,
          userId: authUser.id,
        });
      }

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'PURCHASE_RECORDED',
        entityType: 'purchase',
        entityId: String(purchase.id),
        summary: `Recorded purchase ${purchaseNo} from ${supplier.name} totaling Rs. ${grandTotal.toFixed(2)}`,
      });

      return purchase;
    });

    res.status(201).json({ purchase: created });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to save purchase.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Purchase creation failed:', error);
    res.status(500).json({ error: 'Unable to record supplier purchase.' });
  }
});

// Returns & Credit Notes (Customer Return & Supplier Return)
inventoryAndPurchasesRouter.get('/returns', requirePermission('returns:manage'), async (_req, res) => {
  try {
    const [retRows, cnRows] = await Promise.all([
      db
        .select({
          id: returns.id,
          returnNo: returns.returnNo,
          returnType: returns.returnType,
          medicineName: medicines.name,
          batchNumber: medicineBatches.batchNumber,
          qtyBase: returns.qtyBase,
          qtyUnit: returns.qtyUnit,
          unitType: returns.unitType,
          refundAmount: returns.refundAmount,
          vatAdjustment: returns.vatAdjustment,
          reason: returns.reason,
          restocked: returns.restocked,
          creditNoteNo: returns.creditNoteNo,
          returnDate: returns.returnDate,
          returnDateBs: returns.returnDateBs,
        })
        .from(returns)
        .innerJoin(medicines, eq(returns.medicineId, medicines.id))
        .innerJoin(medicineBatches, eq(returns.batchId, medicineBatches.id))
        .orderBy(desc(returns.createdAt))
        .limit(150),
      db.select().from(creditNotes).orderBy(desc(creditNotes.createdAt)).limit(100),
    ]);

    res.json({ returns: retRows, creditNotes: cnRows });
  } catch (error) {
    console.error('Failed to load returns:', error);
    res.status(500).json({ error: 'Unable to load returns and credit notes.' });
  }
});

inventoryAndPurchasesRouter.post('/returns', requirePermission('returns:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      returnType: 'customer_return' | 'supplier_return';
      originalSaleId?: number | null;
      customerId?: number | null;
      supplierId?: number | null;
      medicineId: number;
      batchId: number;
      qtyBase: number;
      refundAmount: number;
      vatAdjustment?: number;
      reason: string;
      restocked?: boolean;
    };

    if (!body.medicineId || !body.batchId || !body.qtyBase || body.qtyBase <= 0) {
      res.status(400).json({ error: 'Medicine, batch, and positive quantity are required.' });
      return;
    }

    const authUser = req.authUser!;
    const today = todayAd();
    const todayBsStr = adToBs(today).formatted;

    const result = await db.transaction(async (tx) => {
      const [batch] = await tx
        .select()
        .from(medicineBatches)
        .where(eq(medicineBatches.id, body.batchId))
        .limit(1);
      if (!batch) throw new Error('VALIDATION: Selected batch not found.');

      const returnNo = `RET-${todayBsStr.slice(0, 4)}-${Date.now().toString().slice(-5)}`;
      const restock = body.returnType === 'customer_return' && body.restocked !== false && batch.expiryDate > today;
      let creditNoteNo = '';

      if (body.returnType === 'customer_return') {
        creditNoteNo = `CN-${todayBsStr.slice(0, 4)}-${Date.now().toString().slice(-5)}`;
        if (restock) {
          await tx
            .update(medicineBatches)
            .set({ qtyBase: batch.qtyBase + body.qtyBase, status: 'active' })
            .where(eq(medicineBatches.id, batch.id));

          await tx.insert(stockMovements).values({
            medicineId: body.medicineId,
            batchId: batch.id,
            branchId: authUser.branchId ?? 1,
            movementType: 'customer_return',
            qtyBaseDelta: body.qtyBase,
            referenceNo: returnNo,
            reason: body.reason || 'Customer return restocked',
            userId: authUser.id,
          });
        }

        if (body.customerId) {
          const [cust] = await tx
            .select()
            .from(customers)
            .where(eq(customers.id, body.customerId))
            .limit(1);
          if (cust) {
            const newDue = Math.max(0, Number((parseFloat(cust.currentDue || '0') - body.refundAmount).toFixed(2)));
            await tx
              .update(customers)
              .set({ currentDue: newDue.toFixed(2) })
              .where(eq(customers.id, cust.id));

            await tx.insert(customerLedgers).values({
              customerId: cust.id,
              entryType: 'credit_note',
              referenceNo: creditNoteNo,
              debit: '0.00',
              credit: Number(body.refundAmount).toFixed(2),
              balanceAfter: newDue.toFixed(2),
              paymentMethod: 'credit',
              notes: `Credit Note ${creditNoteNo}: ${body.reason || 'Medicine return'}`,
              entryDate: today,
              entryDateBs: todayBsStr,
              userId: authUser.id,
            });
          }
        }
      } else {
        // Supplier return deducts batch stock and reduces supplier balance
        if (batch.qtyBase < body.qtyBase) {
          throw new Error(`VALIDATION: Batch only has ${batch.qtyBase} base units to return.`);
        }
        const nextQty = batch.qtyBase - body.qtyBase;
        await tx
          .update(medicineBatches)
          .set({ qtyBase: nextQty, status: nextQty === 0 ? 'depleted' : batch.status })
          .where(eq(medicineBatches.id, batch.id));

        await tx.insert(stockMovements).values({
          medicineId: body.medicineId,
          batchId: batch.id,
          branchId: authUser.branchId ?? 1,
          movementType: 'supplier_return',
          qtyBaseDelta: -body.qtyBase,
          referenceNo: returnNo,
          reason: body.reason || 'Returned to supplier',
          userId: authUser.id,
        });

        const targetSupplierId = body.supplierId || batch.supplierId;
        if (targetSupplierId) {
          const [sup] = await tx
            .select()
            .from(suppliers)
            .where(eq(suppliers.id, targetSupplierId))
            .limit(1);
          if (sup) {
            const nextBal = Math.max(0, Number((parseFloat(sup.currentBalance || '0') - body.refundAmount).toFixed(2)));
            await tx
              .update(suppliers)
              .set({ currentBalance: nextBal.toFixed(2) })
              .where(eq(suppliers.id, sup.id));

            await tx.insert(supplierLedgers).values({
              supplierId: sup.id,
              entryType: 'supplier_return',
              referenceNo: returnNo,
              debit: Number(body.refundAmount).toFixed(2),
              credit: '0.00',
              balanceAfter: nextBal.toFixed(2),
              paymentMethod: 'credit',
              notes: `Supplier return ${returnNo}: ${body.reason || 'Near-expiry/damaged return'}`,
              entryDate: today,
              entryDateBs: todayBsStr,
              userId: authUser.id,
            });
          }
        }
      }

      const [retRow] = await tx
        .insert(returns)
        .values({
          returnNo,
          returnType: body.returnType,
          originalSaleId: body.originalSaleId || null,
          customerId: body.customerId || null,
          supplierId: body.supplierId || batch.supplierId || null,
          medicineId: body.medicineId,
          batchId: batch.id,
          qtyBase: body.qtyBase,
          unitType: 'base',
          qtyUnit: Number(body.qtyBase).toFixed(2),
          refundAmount: Number(body.refundAmount).toFixed(2),
          vatAdjustment: Number(body.vatAdjustment || 0).toFixed(2),
          reason: body.reason?.trim() || '',
          restocked: restock,
          creditNoteNo,
          returnDate: today,
          returnDateBs: todayBsStr,
          userId: authUser.id,
        })
        .returning();

      if (creditNoteNo) {
        const vatAdj = Number(body.vatAdjustment || 0);
        const taxableAdj = Math.max(0, Number((body.refundAmount - vatAdj).toFixed(2)));
        await tx.insert(creditNotes).values({
          creditNoteNo,
          saleId: body.originalSaleId || null,
          returnId: retRow.id,
          customerId: body.customerId || null,
          taxableAmount: taxableAdj.toFixed(2),
          vatAmount: vatAdj.toFixed(2),
          totalAmount: Number(body.refundAmount).toFixed(2),
          reason: body.reason?.trim() || 'Sales return credit note',
          issueDate: today,
          issueDateBs: todayBsStr,
          userId: authUser.id,
        });
      }

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: body.returnType === 'customer_return' ? 'CUSTOMER_RETURN' : 'SUPPLIER_RETURN',
        entityType: 'return',
        entityId: String(retRow.id),
        summary: `Processed ${body.returnType} ${returnNo} for Rs. ${Number(body.refundAmount).toFixed(2)}`,
      });

      return retRow;
    });

    res.status(201).json({ returnRecord: result });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Return processing failed.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Return error:', error);
    res.status(500).json({ error: 'Unable to process return.' });
  }
});
