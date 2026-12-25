import { Router } from 'express';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  customerLedgers,
  customers,
  expenses,
  incomes,
  invoicePayments,
  medicineBatches,
  medicines,
  purchases,
  saleItems,
  sales,
  supplierLedgers,
  suppliers,
  users,
} from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import { adToBs, daysUntil, todayAd } from '../../lib/bsDate.ts';

export const partiesAndFinanceRouter = Router();

// --- DASHBOARD ---
partiesAndFinanceRouter.get('/dashboard', requirePermission('dashboard:view'), async (_req, res) => {
  try {
    const today = todayAd();
    const [allSales, allSaleItems, allPurchases, allCustomers, allSuppliers, allBatches, allMeds, allPayments] =
      await Promise.all([
        db.select().from(sales).orderBy(desc(sales.createdAt)),
        db.select().from(saleItems),
        db.select().from(purchases).orderBy(desc(purchases.createdAt)),
        db.select().from(customers),
        db.select().from(suppliers),
        db.select().from(medicineBatches),
        db.select().from(medicines),
        db.select().from(invoicePayments),
      ]);

    const completedSales = allSales.filter((s) => s.status === 'completed');
    const todaySalesList = completedSales.filter((s) => s.saleDate === today);
    const todaySaleIds = new Set(todaySalesList.map((s) => s.id));
    const todayPurchasesList = allPurchases.filter((p) => p.purchaseDate === today);

    const todaySalesTotal = todaySalesList.reduce((s, r) => s + parseFloat(r.grandTotal || '0'), 0);
    const todayPurchasesTotal = todayPurchasesList.reduce((s, r) => s + parseFloat(r.grandTotal || '0'), 0);

    // Today's estimated gross profit from actual sale items cost vs line total (excluding VAT)
    let todayCogs = 0;
    let todayNetRevenue = 0;
    for (const si of allSaleItems) {
      if (todaySaleIds.has(si.saleId)) {
        todayCogs += si.qtyBase * parseFloat(si.costRateBase || '0');
        todayNetRevenue += parseFloat(si.lineTotal || '0') - parseFloat(si.vatAmount || '0');
      }
    }
    const todayProfit = Number((todayNetRevenue - todayCogs).toFixed(2));

    // Today cash vs digital
    let cashReceived = 0;
    let digitalReceived = 0;
    for (const pay of allPayments) {
      if (todaySaleIds.has(pay.saleId) && pay.status === 'verified') {
        const amt = parseFloat(pay.amount || '0');
        if (pay.method === 'cash') cashReceived += amt;
        else digitalReceived += amt;
      }
    }

    const totalCustomerDues = allCustomers.reduce((s, c) => s + parseFloat(c.currentDue || '0'), 0);
    const totalSupplierDues = allSuppliers.reduce((s, sp) => s + parseFloat(sp.currentBalance || '0'), 0);

    // Stock & Expiry stats
    const activeBatches = allBatches.filter((b) => b.qtyBase > 0);
    let totalInventoryCost = 0;
    let expiring30 = 0;
    let expiring60 = 0;
    let expiring90 = 0;
    let expiredCount = 0;

    const stockByMed = new Map<number, number>();
    for (const b of activeBatches) {
      const days = daysUntil(b.expiryDate);
      if (days <= 0 || b.status === 'expired') {
        expiredCount += 1;
      } else {
        totalInventoryCost += b.qtyBase * parseFloat(b.purchasePricePerBase || '0');
        stockByMed.set(b.medicineId, (stockByMed.get(b.medicineId) || 0) + b.qtyBase);
        if (days <= 30) expiring30 += 1;
        else if (days <= 60) expiring60 += 1;
        else if (days <= 90) expiring90 += 1;
      }
    }

    const activeMeds = allMeds.filter((m) => m.isActive);
    const activeMedIds = new Set(activeMeds.map((m) => m.id));
    const lowStockMeds = activeMeds.filter((m) => (stockByMed.get(m.id) || 0) <= m.reorderLevelBase);
    const medNameMap = new Map(allMeds.map((m) => [m.id, m.name]));

    const expiryAlerts = activeBatches
      .filter((b) => activeMedIds.has(b.medicineId))
      .map((b) => ({
        id: b.id,
        medicineName: medNameMap.get(b.medicineId) || 'Medicine',
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        qtyBase: b.qtyBase,
        daysLeft: daysUntil(b.expiryDate),
      }))
      .filter((b) => b.daysLeft <= 90)
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 10);

    // Build 7-day sales vs purchases trend
    const dailySeries: { date: string; dateBs: string; sales: number; purchases: number }[] = [];
    const [ty, tm, td] = today.split('-').map(Number);
    for (let offset = 6; offset >= 0; offset--) {
      const dt = new Date(Date.UTC(ty, tm - 1, td - offset));
      const dStr = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      const dSales = completedSales
        .filter((s) => s.saleDate === dStr)
        .reduce((sum, s) => sum + parseFloat(s.grandTotal || '0'), 0);
      const dPurchases = allPurchases
        .filter((p) => p.purchaseDate === dStr)
        .reduce((sum, p) => sum + parseFloat(p.grandTotal || '0'), 0);
      dailySeries.push({
        date: dStr.slice(5),
        dateBs: adToBs(dStr).formatted.slice(5),
        sales: Number(dSales.toFixed(2)),
        purchases: Number(dPurchases.toFixed(2)),
      });
    }

    // Monthly performance summary
    const monthPrefix = today.slice(0, 7);
    const monthSales = completedSales
      .filter((s) => s.saleDate.startsWith(monthPrefix))
      .reduce((sum, s) => sum + parseFloat(s.grandTotal || '0'), 0);
    const monthPurchases = allPurchases
      .filter((p) => p.purchaseDate.startsWith(monthPrefix))
      .reduce((sum, p) => sum + parseFloat(p.grandTotal || '0'), 0);
    const monthVatCollected = completedSales
      .filter((s) => s.saleDate.startsWith(monthPrefix))
      .reduce((sum, s) => sum + parseFloat(s.vatAmount || '0'), 0);

    const supMap = new Map(allSuppliers.map((s) => [s.id, s.name]));

    res.json({
      kpis: {
        todaySales: Number(todaySalesTotal.toFixed(2)),
        todayPurchases: Number(todayPurchasesTotal.toFixed(2)),
        todayProfit,
        cashReceived: Number(cashReceived.toFixed(2)),
        digitalReceived: Number(digitalReceived.toFixed(2)),
        totalCustomerDues: Number(totalCustomerDues.toFixed(2)),
        totalSupplierDues: Number(totalSupplierDues.toFixed(2)),
        inventoryValue: Number(totalInventoryCost.toFixed(2)),
        totalMedicinesInStock: activeMeds.filter((m) => (stockByMed.get(m.id) || 0) > 0).length,
        lowStockCount: lowStockMeds.length,
        nearExpiryCount: expiring30 + expiring60 + expiring90,
        expiring30,
        expiring60,
        expiring90,
        expiredCount,
      },
      monthly: {
        monthLabel: monthPrefix,
        sales: Number(monthSales.toFixed(2)),
        purchases: Number(monthPurchases.toFixed(2)),
        vatCollected: Number(monthVatCollected.toFixed(2)),
        invoiceCount: completedSales.filter((s) => s.saleDate.startsWith(monthPrefix)).length,
      },
      dailySeries,
      expiryAlerts,
      lowStockList: lowStockMeds.slice(0, 8).map((m) => ({
        id: m.id,
        name: m.name,
        code: m.code,
        stockBase: stockByMed.get(m.id) || 0,
        reorderLevelBase: m.reorderLevelBase,
        baseUnit: m.baseUnit,
      })),
      recentInvoices: completedSales.slice(0, 8),
      recentPurchases: allPurchases.slice(0, 8).map((p) => ({
        ...p,
        supplierName: supMap.get(p.supplierId) || 'Supplier',
      })),
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({ error: 'Unable to load dashboard analytics.' });
  }
});

// --- CUSTOMERS & CUSTOMER DUES (UDHARO) ---
partiesAndFinanceRouter.get('/customers', requirePermission('dashboard:view'), async (_req, res) => {
  try {
    const rows = await db.select().from(customers).orderBy(desc(customers.currentDue), asc(customers.name));
    res.json({ customers: rows });
  } catch (error) {
    console.error('Load customers failed:', error);
    res.status(500).json({ error: 'Unable to load customers.' });
  }
});

partiesAndFinanceRouter.post('/customers', requirePermission('customers:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      name: string;
      phone?: string;
      email?: string;
      address?: string;
      panNumber?: string;
      creditLimit?: number;
      openingDue?: number;
    };
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }

    const openingDue = Math.max(0, Number(body.openingDue || 0));
    const today = todayAd();

    const created = await db.transaction(async (tx) => {
      const [cust] = await tx
        .insert(customers)
        .values({
          name: body.name.trim(),
          phone: body.phone?.trim() || '',
          email: body.email?.trim() || '',
          address: body.address?.trim() || '',
          panNumber: body.panNumber?.trim() || '',
          creditLimit: Number(body.creditLimit ?? 25000).toFixed(2),
          currentDue: openingDue.toFixed(2),
        })
        .returning();

      if (openingDue > 0) {
        await tx.insert(customerLedgers).values({
          customerId: cust.id,
          entryType: 'opening',
          referenceNo: 'OPENING',
          debit: openingDue.toFixed(2),
          credit: '0.00',
          balanceAfter: openingDue.toFixed(2),
          paymentMethod: 'credit',
          notes: 'Opening due balance',
          entryDate: today,
          entryDateBs: adToBs(today).formatted,
          userId: req.authUser!.id,
        });
      }
      return cust;
    });

    res.status(201).json({ customer: created });
  } catch (error) {
    console.error('Create customer error:', error);
    res.status(500).json({ error: 'Unable to save customer.' });
  }
});

partiesAndFinanceRouter.get('/customers/:id/ledger', requirePermission('dues:manage'), async (req, res) => {
  try {
    const id = Number(req.params['id']);
    const [customer] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const ledger = await db
      .select()
      .from(customerLedgers)
      .where(eq(customerLedgers.customerId, id))
      .orderBy(desc(customerLedgers.createdAt));

    res.json({ customer, ledger });
  } catch (error) {
    console.error('Customer ledger error:', error);
    res.status(500).json({ error: 'Unable to load customer statement.' });
  }
});

partiesAndFinanceRouter.post('/customers/:id/payments', requirePermission('dues:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as {
      amount: number;
      paymentMethod?: string;
      referenceNo?: string;
      notes?: string;
    };

    const amount = Number(body.amount || 0);
    if (amount <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }

    const today = todayAd();
    const todayBsStr = adToBs(today).formatted;
    const authUser = req.authUser!;

    const updated = await db.transaction(async (tx) => {
      const [cust] = await tx.select().from(customers).where(eq(customers.id, id)).limit(1);
      if (!cust) throw new Error('VALIDATION: Customer not found.');

      const currentDue = parseFloat(cust.currentDue || '0');
      if (amount > currentDue + 0.01) {
        throw new Error(`VALIDATION: Payment Rs. ${amount.toFixed(2)} exceeds current due Rs. ${currentDue.toFixed(2)}.`);
      }

      const newDue = Math.max(0, Number((currentDue - amount).toFixed(2)));
      const [savedCust] = await tx
        .update(customers)
        .set({ currentDue: newDue.toFixed(2) })
        .where(eq(customers.id, id))
        .returning();

      const refNo = body.referenceNo?.trim() || `RCPT-${Date.now().toString().slice(-6)}`;
      await tx.insert(customerLedgers).values({
        customerId: id,
        entryType: 'payment',
        referenceNo: refNo,
        debit: '0.00',
        credit: amount.toFixed(2),
        balanceAfter: newDue.toFixed(2),
        paymentMethod: body.paymentMethod || 'cash',
        notes: body.notes?.trim() || 'Customer due settlement',
        entryDate: today,
        entryDateBs: todayBsStr,
        userId: authUser.id,
      });

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'CUSTOMER_PAYMENT_RECEIVED',
        entityType: 'customer',
        entityId: String(id),
        summary: `Received Rs. ${amount.toFixed(2)} from ${cust.name} (${body.paymentMethod || 'cash'}). Remaining due: Rs. ${newDue.toFixed(2)}`,
      });

      return savedCust;
    });

    res.json({ customer: updated });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to record payment.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Customer payment error:', error);
    res.status(500).json({ error: 'Unable to record customer payment.' });
  }
});

// --- SUPPLIERS & SUPPLIER DUES ---
partiesAndFinanceRouter.get('/suppliers', requirePermission('dashboard:view'), async (_req, res) => {
  try {
    const rows = await db.select().from(suppliers).orderBy(desc(suppliers.currentBalance), asc(suppliers.name));
    res.json({ suppliers: rows });
  } catch (error) {
    console.error('Load suppliers failed:', error);
    res.status(500).json({ error: 'Unable to load suppliers.' });
  }
});

partiesAndFinanceRouter.post('/suppliers', requirePermission('suppliers:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      name: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      address?: string;
      panNumber?: string;
      openingBalance?: number;
    };
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }

    const opening = Math.max(0, Number(body.openingBalance || 0));
    const today = todayAd();

    const created = await db.transaction(async (tx) => {
      const [sup] = await tx
        .insert(suppliers)
        .values({
          name: body.name.trim(),
          contactPerson: body.contactPerson?.trim() || '',
          phone: body.phone?.trim() || '',
          email: body.email?.trim() || '',
          address: body.address?.trim() || '',
          panNumber: body.panNumber?.trim() || '',
          openingBalance: opening.toFixed(2),
          currentBalance: opening.toFixed(2),
        })
        .returning();

      if (opening > 0) {
        await tx.insert(supplierLedgers).values({
          supplierId: sup.id,
          entryType: 'opening',
          referenceNo: 'OPENING',
          debit: '0.00',
          credit: opening.toFixed(2),
          balanceAfter: opening.toFixed(2),
          paymentMethod: 'credit',
          notes: 'Opening supplier payable',
          entryDate: today,
          entryDateBs: adToBs(today).formatted,
          userId: req.authUser!.id,
        });
      }
      return sup;
    });

    res.status(201).json({ supplier: created });
  } catch (error) {
    console.error('Create supplier error:', error);
    res.status(500).json({ error: 'Unable to save supplier.' });
  }
});

partiesAndFinanceRouter.get('/suppliers/:id/ledger', requirePermission('suppliers:manage'), async (req, res) => {
  try {
    const id = Number(req.params['id']);
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!supplier) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }
    const ledger = await db
      .select()
      .from(supplierLedgers)
      .where(eq(supplierLedgers.supplierId, id))
      .orderBy(desc(supplierLedgers.createdAt));

    res.json({ supplier, ledger });
  } catch (error) {
    console.error('Supplier ledger error:', error);
    res.status(500).json({ error: 'Unable to load supplier ledger.' });
  }
});

partiesAndFinanceRouter.post('/suppliers/:id/payments', requirePermission('suppliers:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as {
      amount: number;
      paymentMethod?: string;
      referenceNo?: string;
      notes?: string;
    };

    const amount = Number(body.amount || 0);
    if (amount <= 0) {
      res.status(400).json({ error: 'Payment amount must be positive.' });
      return;
    }

    const today = todayAd();
    const todayBsStr = adToBs(today).formatted;
    const authUser = req.authUser!;

    const updated = await db.transaction(async (tx) => {
      const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
      if (!sup) throw new Error('VALIDATION: Supplier not found.');

      const currentBal = parseFloat(sup.currentBalance || '0');
      if (amount > currentBal + 0.01) {
        throw new Error(`VALIDATION: Payment Rs. ${amount.toFixed(2)} exceeds payable balance Rs. ${currentBal.toFixed(2)}.`);
      }

      const newBal = Math.max(0, Number((currentBal - amount).toFixed(2)));
      const [savedSup] = await tx
        .update(suppliers)
        .set({ currentBalance: newBal.toFixed(2) })
        .where(eq(suppliers.id, id))
        .returning();

      const refNo = body.referenceNo?.trim() || `SPAY-${Date.now().toString().slice(-6)}`;
      await tx.insert(supplierLedgers).values({
        supplierId: id,
        entryType: 'payment',
        referenceNo: refNo,
        debit: amount.toFixed(2),
        credit: '0.00',
        balanceAfter: newBal.toFixed(2),
        paymentMethod: body.paymentMethod || 'bank',
        notes: body.notes?.trim() || 'Supplier payable settlement',
        entryDate: today,
        entryDateBs: todayBsStr,
        userId: authUser.id,
      });

      await tx.insert(auditLogs).values({
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'SUPPLIER_PAYMENT_SENT',
        entityType: 'supplier',
        entityId: String(id),
        summary: `Paid Rs. ${amount.toFixed(2)} to ${sup.name} (${body.paymentMethod || 'bank'}). Remaining payable: Rs. ${newBal.toFixed(2)}`,
      });

      return savedSup;
    });

    res.json({ supplier: updated });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unable to record supplier payment.';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '').trim() });
      return;
    }
    console.error('Supplier payment error:', error);
    res.status(500).json({ error: 'Unable to record supplier payment.' });
  }
});

// --- ACCOUNTING (BOOKKEEPING, EXPENSES, INCOMES, P&L, VAT REGISTER) ---
partiesAndFinanceRouter.get('/accounting/summary', requirePermission('accounting:view'), async (req, res) => {
  try {
    const from = typeof req.query['from'] === 'string' ? req.query['from'] : '';
    const to = typeof req.query['to'] === 'string' ? req.query['to'] : '';

    const [allSales, allSaleItems, allPurchases, allExpenses, allIncomes, allPayments, allCustomers, allSuppliers] =
      await Promise.all([
        db.select().from(sales).orderBy(desc(sales.saleDate)),
        db.select().from(saleItems),
        db.select().from(purchases).orderBy(desc(purchases.purchaseDate)),
        db.select().from(expenses).orderBy(desc(expenses.expenseDate)),
        db.select().from(incomes).orderBy(desc(incomes.incomeDate)),
        db.select().from(invoicePayments),
        db.select().from(customers),
        db.select().from(suppliers),
      ]);

    const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);
    const filteredSales = allSales.filter((s) => s.status === 'completed' && inRange(s.saleDate));
    const filteredSaleIds = new Set(filteredSales.map((s) => s.id));
    const filteredPurchases = allPurchases.filter((p) => inRange(p.purchaseDate));
    const filteredExpenses = allExpenses.filter((e) => inRange(e.expenseDate));
    const filteredIncomes = allIncomes.filter((i) => inRange(i.incomeDate));

    const totalSalesRevenue = filteredSales.reduce((s, r) => s + parseFloat(r.grandTotal || '0'), 0);
    const outputVat = filteredSales.reduce((s, r) => s + parseFloat(r.vatAmount || '0'), 0);
    const netSalesExVat = totalSalesRevenue - outputVat;

    const totalPurchases = filteredPurchases.reduce((s, r) => s + parseFloat(r.grandTotal || '0'), 0);
    const inputVat = filteredPurchases.reduce((s, r) => s + parseFloat(r.vatAmount || '0'), 0);

    let cogs = 0;
    for (const si of allSaleItems) {
      if (filteredSaleIds.has(si.saleId)) {
        cogs += si.qtyBase * parseFloat(si.costRateBase || '0');
      }
    }

    const totalExpenses = filteredExpenses.reduce((s, r) => s + parseFloat(r.amount || '0'), 0);
    const otherIncome = filteredIncomes.reduce((s, r) => s + parseFloat(r.amount || '0'), 0);

    const grossProfit = netSalesExVat - cogs;
    const netProfit = grossProfit + otherIncome - totalExpenses;

    // Cashbook & Bank/Digital Book
    let cashIn = filteredIncomes
      .filter((i) => i.paymentAccount === 'cash')
      .reduce((s, i) => s + parseFloat(i.amount || '0'), 0);
    let bankDigitalIn = filteredIncomes
      .filter((i) => i.paymentAccount !== 'cash')
      .reduce((s, i) => s + parseFloat(i.amount || '0'), 0);

    for (const p of allPayments) {
      if (filteredSaleIds.has(p.saleId) && p.status === 'verified') {
        const amt = parseFloat(p.amount || '0');
        if (p.method === 'cash') cashIn += amt;
        else bankDigitalIn += amt;
      }
    }

    const cashOut = filteredExpenses
      .filter((e) => e.paymentAccount === 'cash')
      .reduce((s, e) => s + parseFloat(e.amount || '0'), 0);
    const bankDigitalOut = filteredExpenses
      .filter((e) => e.paymentAccount !== 'cash')
      .reduce((s, e) => s + parseFloat(e.amount || '0'), 0);

    res.json({
      pnl: {
        totalSalesRevenue: Number(totalSalesRevenue.toFixed(2)),
        netSalesExVat: Number(netSalesExVat.toFixed(2)),
        cogs: Number(cogs.toFixed(2)),
        grossProfit: Number(grossProfit.toFixed(2)),
        otherIncome: Number(otherIncome.toFixed(2)),
        totalExpenses: Number(totalExpenses.toFixed(2)),
        netProfit: Number(netProfit.toFixed(2)),
      },
      vatSummary: {
        taxableSales: Number(
          filteredSales.reduce((s, r) => s + parseFloat(r.taxableAmount || '0'), 0).toFixed(2),
        ),
        nonTaxableSales: Number(
          filteredSales.reduce((s, r) => s + parseFloat(r.nonTaxableAmount || '0'), 0).toFixed(2),
        ),
        outputVat: Number(outputVat.toFixed(2)),
        inputVat: Number(inputVat.toFixed(2)),
        netVatPayable: Number((outputVat - inputVat).toFixed(2)),
      },
      books: {
        cashIn: Number(cashIn.toFixed(2)),
        cashOut: Number(cashOut.toFixed(2)),
        cashNet: Number((cashIn - cashOut).toFixed(2)),
        bankDigitalIn: Number(bankDigitalIn.toFixed(2)),
        bankDigitalOut: Number(bankDigitalOut.toFixed(2)),
        bankDigitalNet: Number((bankDigitalIn - bankDigitalOut).toFixed(2)),
        receivables: Number(
          allCustomers.reduce((s, c) => s + parseFloat(c.currentDue || '0'), 0).toFixed(2),
        ),
        payables: Number(
          allSuppliers.reduce((s, sp) => s + parseFloat(sp.currentBalance || '0'), 0).toFixed(2),
        ),
        totalPurchases: Number(totalPurchases.toFixed(2)),
      },
      salesBook: filteredSales,
      purchaseBook: filteredPurchases,
      expenses: filteredExpenses,
      incomes: filteredIncomes,
    });
  } catch (error) {
    console.error('Accounting summary failed:', error);
    res.status(500).json({ error: 'Unable to compute accounting summary.' });
  }
});

partiesAndFinanceRouter.post('/expenses', requirePermission('accounting:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      category: string;
      description: string;
      amount: number;
      paymentAccount?: string;
      referenceNo?: string;
      expenseDate?: string;
    };
    if (!body.category?.trim() || !body.description?.trim() || Number(body.amount) <= 0) {
      res.status(400).json({ error: 'Category, description, and positive amount are required.' });
      return;
    }

    const eDate = body.expenseDate || todayAd();
    const [row] = await db
      .insert(expenses)
      .values({
        category: body.category.trim(),
        description: body.description.trim(),
        amount: Number(body.amount).toFixed(2),
        paymentAccount: body.paymentAccount || 'cash',
        referenceNo: body.referenceNo?.trim() || '',
        expenseDate: eDate,
        expenseDateBs: adToBs(eDate).formatted,
        userId: req.authUser!.id,
      })
      .returning();

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      action: 'EXPENSE_RECORDED',
      entityType: 'expense',
      entityId: String(row.id),
      summary: `Recorded expense (${row.category}) Rs. ${row.amount} via ${row.paymentAccount}`,
    });

    res.status(201).json({ expense: row });
  } catch (error) {
    console.error('Create expense error:', error);
    res.status(500).json({ error: 'Unable to record expense.' });
  }
});

partiesAndFinanceRouter.post('/incomes', requirePermission('accounting:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      category: string;
      description: string;
      amount: number;
      paymentAccount?: string;
      referenceNo?: string;
      incomeDate?: string;
    };
    if (!body.category?.trim() || !body.description?.trim() || Number(body.amount) <= 0) {
      res.status(400).json({ error: 'Category, description, and positive amount are required.' });
      return;
    }

    const iDate = body.incomeDate || todayAd();
    const [row] = await db
      .insert(incomes)
      .values({
        category: body.category.trim(),
        description: body.description.trim(),
        amount: Number(body.amount).toFixed(2),
        paymentAccount: body.paymentAccount || 'cash',
        referenceNo: body.referenceNo?.trim() || '',
        incomeDate: iDate,
        incomeDateBs: adToBs(iDate).formatted,
        userId: req.authUser!.id,
      })
      .returning();

    res.status(201).json({ income: row });
  } catch (error) {
    console.error('Create income error:', error);
    res.status(500).json({ error: 'Unable to record income.' });
  }
});

// --- COMPREHENSIVE REPORTS ENDPOINT ---
partiesAndFinanceRouter.get('/reports', requirePermission('reports:view'), async (req, res) => {
  try {
    const type = typeof req.query['type'] === 'string' ? req.query['type'] : 'sales';
    const from = typeof req.query['from'] === 'string' ? req.query['from'] : '';
    const to = typeof req.query['to'] === 'string' ? req.query['to'] : '';
    const staffId = req.query['staffId'] ? Number(req.query['staffId']) : null;

    const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);

    if (type === 'medicine_sales' || type === 'fast_slow') {
      const [allSales, allItems, allMeds] = await Promise.all([
        db.select().from(sales),
        db.select().from(saleItems),
        db.select().from(medicines),
      ]);
      const validSaleIds = new Set(
        allSales
          .filter((s) => s.status === 'completed' && inRange(s.saleDate) && (!staffId || s.userId === staffId))
          .map((s) => s.id),
      );
      const agg = new Map<number, { qtyBase: number; revenue: number; cost: number; bills: number }>();
      for (const it of allItems) {
        if (!validSaleIds.has(it.saleId)) continue;
        const cur = agg.get(it.medicineId) || { qtyBase: 0, revenue: 0, cost: 0, bills: 0 };
        cur.qtyBase += it.qtyBase;
        cur.revenue += parseFloat(it.lineTotal || '0') - parseFloat(it.vatAmount || '0');
        cur.cost += it.qtyBase * parseFloat(it.costRateBase || '0');
        cur.bills += 1;
        agg.set(it.medicineId, cur);
      }

      const rows = allMeds
        .map((m) => {
          const stat = agg.get(m.id) || { qtyBase: 0, revenue: 0, cost: 0, bills: 0 };
          return {
            code: m.code,
            medicineName: m.name,
            genericName: m.genericName,
            qtySoldBase: stat.qtyBase,
            billsCount: stat.bills,
            revenue: Number(stat.revenue.toFixed(2)),
            cost: Number(stat.cost.toFixed(2)),
            grossProfit: Number((stat.revenue - stat.cost).toFixed(2)),
            velocity: stat.qtyBase >= 40 ? 'Fast-Moving' : stat.qtyBase > 0 ? 'Moderate' : 'Slow-Moving',
          };
        })
        .sort((a, b) => b.qtySoldBase - a.qtySoldBase);

      res.json({ type, rows });
      return;
    }

    if (type === 'staff_performance') {
      const [allUsers, allSales] = await Promise.all([db.select().from(users), db.select().from(sales)]);
      const completed = allSales.filter((s) => s.status === 'completed' && inRange(s.saleDate));
      const rows = allUsers.map((u) => {
        const uSales = completed.filter((s) => s.userId === u.id);
        return {
          staffName: u.fullName,
          email: u.email,
          invoiceCount: uSales.length,
          totalSales: Number(uSales.reduce((s, r) => s + parseFloat(r.grandTotal || '0'), 0).toFixed(2)),
          creditIssued: Number(uSales.reduce((s, r) => s + parseFloat(r.dueAmount || '0'), 0).toFixed(2)),
          discountGiven: Number(uSales.reduce((s, r) => s + parseFloat(r.discountAmount || '0'), 0).toFixed(2)),
        };
      });
      res.json({ type, rows });
      return;
    }

    if (type === 'vat_register') {
      const allSales = await db.select().from(sales).orderBy(desc(sales.saleDate));
      const rows = allSales
        .filter((s) => s.status === 'completed' && inRange(s.saleDate))
        .map((s) => ({
          invoiceNo: s.invoiceNo,
          invoiceType: s.invoiceType,
          dateAd: s.saleDate,
          dateBs: s.saleDateBs,
          customerName: s.customerName,
          customerPan: s.customerPan || '-',
          nonTaxable: Number(parseFloat(s.nonTaxableAmount || '0').toFixed(2)),
          taxable: Number(parseFloat(s.taxableAmount || '0').toFixed(2)),
          vatAmount: Number(parseFloat(s.vatAmount || '0').toFixed(2)),
          grandTotal: Number(parseFloat(s.grandTotal || '0').toFixed(2)),
        }));
      res.json({ type, rows });
      return;
    }

    if (type === 'stock_valuation' || type === 'expiry' || type === 'low_stock') {
      const [allMeds, allBatches] = await Promise.all([
        db.select().from(medicines).where(eq(medicines.isActive, true)).orderBy(asc(medicines.name)),
        db.select().from(medicineBatches).orderBy(asc(medicineBatches.expiryDate)),
      ]);
      const medMap = new Map(allMeds.map((m) => [m.id, m]));

      if (type === 'low_stock') {
        const today = todayAd();
        const rows = allMeds
          .map((m) => {
            const avail = allBatches
              .filter((b) => b.medicineId === m.id && b.status === 'active' && b.expiryDate > today)
              .reduce((s, b) => s + b.qtyBase, 0);
            return {
              code: m.code,
              medicineName: m.name,
              genericName: m.genericName,
              availableBase: avail,
              reorderLevelBase: m.reorderLevelBase,
              shortage: Math.max(0, m.reorderLevelBase - avail),
              rackLocation: m.rackLocation,
            };
          })
          .filter((r) => r.availableBase <= r.reorderLevelBase);
        res.json({ type, rows });
        return;
      }

      const rows = allBatches
        .filter((b) => b.qtyBase > 0 && medMap.has(b.medicineId))
        .map((b) => {
          const m = medMap.get(b.medicineId);
          const dLeft = daysUntil(b.expiryDate);
          return {
            medicineName: m?.name || 'Unknown',
            batchNumber: b.batchNumber,
            mfgDate: b.mfgDate,
            expiryDate: b.expiryDate,
            daysLeft: dLeft,
            qtyBase: b.qtyBase,
            costValue: Number((b.qtyBase * parseFloat(b.purchasePricePerBase || '0')).toFixed(2)),
            retailValue: Number((b.qtyBase * parseFloat(b.sellingPricePerBase || '0')).toFixed(2)),
            status: dLeft <= 0 ? 'Expired' : dLeft <= 30 ? 'Expiring <=30d' : dLeft <= 90 ? 'Expiring <=90d' : 'Healthy',
          };
        })
        .filter((r) => (type === 'expiry' ? r.daysLeft <= 90 : true));
      res.json({ type, rows });
      return;
    }

    if (type === 'customer_dues') {
      const rows = (await db.select().from(customers).orderBy(desc(customers.currentDue)))
        .filter((c) => parseFloat(c.currentDue || '0') > 0)
        .map((c) => ({
          name: c.name,
          phone: c.phone,
          address: c.address,
          creditLimit: Number(parseFloat(c.creditLimit || '0').toFixed(2)),
          outstandingDue: Number(parseFloat(c.currentDue || '0').toFixed(2)),
        }));
      res.json({ type, rows });
      return;
    }

    if (type === 'supplier_dues') {
      const rows = (await db.select().from(suppliers).orderBy(desc(suppliers.currentBalance)))
        .filter((s) => parseFloat(s.currentBalance || '0') > 0)
        .map((s) => ({
          name: s.name,
          contactPerson: s.contactPerson,
          phone: s.phone,
          panNumber: s.panNumber,
          payableBalance: Number(parseFloat(s.currentBalance || '0').toFixed(2)),
        }));
      res.json({ type, rows });
      return;
    }

    if (type === 'purchases') {
      const [allP, allS] = await Promise.all([
        db.select().from(purchases).orderBy(desc(purchases.purchaseDate)),
        db.select().from(suppliers),
      ]);
      const supMap = new Map(allS.map((s) => [s.id, s.name]));
      const rows = allP
        .filter((p) => inRange(p.purchaseDate))
        .map((p) => ({
          purchaseNo: p.purchaseNo,
          supplierInvoiceNo: p.supplierInvoiceNo,
          supplierName: supMap.get(p.supplierId) || 'Supplier',
          dateAd: p.purchaseDate,
          dateBs: p.purchaseDateBs,
          subtotal: Number(parseFloat(p.subtotal || '0').toFixed(2)),
          vatAmount: Number(parseFloat(p.vatAmount || '0').toFixed(2)),
          grandTotal: Number(parseFloat(p.grandTotal || '0').toFixed(2)),
          paidAmount: Number(parseFloat(p.paidAmount || '0').toFixed(2)),
          dueAmount: Number(parseFloat(p.dueAmount || '0').toFixed(2)),
        }));
      res.json({ type, rows });
      return;
    }

    // Default: Sales Report
    const allSales = await db.select().from(sales).orderBy(desc(sales.saleDate));
    const rows = allSales
      .filter((s) => s.status === 'completed' && inRange(s.saleDate) && (!staffId || s.userId === staffId))
      .map((s) => ({
        invoiceNo: s.invoiceNo,
        invoiceType: s.invoiceType,
        dateAd: s.saleDate,
        dateBs: s.saleDateBs,
        customerName: s.customerName,
        paymentMethod: s.paymentMethod,
        subtotal: Number(parseFloat(s.subtotal || '0').toFixed(2)),
        discount: Number(parseFloat(s.discountAmount || '0').toFixed(2)),
        vatAmount: Number(parseFloat(s.vatAmount || '0').toFixed(2)),
        grandTotal: Number(parseFloat(s.grandTotal || '0').toFixed(2)),
        paidAmount: Number(parseFloat(s.paidAmount || '0').toFixed(2)),
        dueAmount: Number(parseFloat(s.dueAmount || '0').toFixed(2)),
      }));
    res.json({ type, rows });
  } catch (error) {
    console.error('Reports error:', error);
    res.status(500).json({ error: 'Unable to generate report.' });
  }
});
