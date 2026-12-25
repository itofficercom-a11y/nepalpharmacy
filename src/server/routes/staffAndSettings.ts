import crypto from 'node:crypto';
import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  branches,
  customers,
  loginHistory,
  medicineBatches,
  medicines,
  paymentTransactions,
  pharmacies,
  purchases,
  roles,
  sales,
  suppliers,
  systemSettings,
  userSessions,
  users,
} from '../../db/schema.ts';
import {
  createSignedStaffToken,
  hashPassword,
  requireAuth,
  requirePermission,
  verifyPassword,
  type AuthRequest,
} from '../../middleware/auth.ts';
import { ensureSeedData } from '../../db/seed.ts';
import {
  getGatewayStatuses,
  initiateProviderQr,
  verifyProviderTransaction,
  type PaymentProvider,
} from '../paymentGateways.ts';

export const staffAndSettingsRouter = Router();

// Public staff username/password login (scrypt verified, creates DB session, token kept in memory)
staffAndSettingsRouter.post('/auth/staff-login', async (req, res) => {
  try {
    await ensureSeedData();
    const body = req.body as { username?: string; password?: string };
    const identifier = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username (or email) and password are required.' });
      return;
    }

    const allMatches = await db
      .select({
        user: users,
        roleName: roles.name,
        permissionsJson: roles.permissionsJson,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id));

    const found = allMatches.find(
      (r) =>
        r.user.username.toLowerCase() === identifier || r.user.email.toLowerCase() === identifier,
    );

    if (!found || !found.user.passwordHash || !found.user.isActive) {
      await db.insert(loginHistory).values({
        email: identifier,
        method: 'staff_password',
        status: 'failed',
        ipAddress: req.ip || '',
      });
      res.status(401).json({ error: 'Invalid staff credentials or account disabled.' });
      return;
    }

    const ok = verifyPassword(password, found.user.passwordHash);
    if (!ok) {
      await db.insert(loginHistory).values({
        userId: found.user.id,
        email: found.user.email,
        method: 'staff_password',
        status: 'failed',
        ipAddress: req.ip || '',
      });
      res.status(401).json({ error: 'Invalid staff credentials.' });
      return;
    }

    const { rawToken, tokenHash } = createSignedStaffToken();
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000); // 12h shift session

    await db.insert(userSessions).values({
      userId: found.user.id,
      tokenHash,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
      ipAddress: req.ip || '',
      expiresAt,
    });

    await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, found.user.id));

    await db.insert(loginHistory).values({
      userId: found.user.id,
      email: found.user.email,
      method: 'staff_password',
      status: 'success',
      ipAddress: req.ip || '',
    });

    res.json({
      token: rawToken,
      user: {
        id: found.user.id,
        email: found.user.email,
        username: found.user.username,
        fullName: found.user.fullName,
        roleName: found.roleName,
        permissions: JSON.parse(found.permissionsJson || '[]'),
        branchId: found.user.branchId,
      },
    });
  } catch (error) {
    console.error('Staff login error:', error);
    res.status(500).json({ error: 'Unable to complete staff sign-in.' });
  }
});

// Logout staff session
staffAndSettingsRouter.post('/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.startsWith('staff.')) {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(eq(userSessions.tokenHash, tokenHash));
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Logout failed.' });
  }
});

// Authenticated profile + Pharmacy + Branches
staffAndSettingsRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [pharmacy] = await db.select().from(pharmacies).limit(1);
    const branchList = await db.select().from(branches);
    res.json({
      user: req.authUser,
      pharmacy,
      branches: branchList,
      gateways: getGatewayStatuses(),
    });
  } catch (error) {
    console.error('Auth me error:', error);
    res.status(500).json({ error: 'Unable to load account context.' });
  }
});

// --- STAFF & ROLES ---
staffAndSettingsRouter.get('/staff', requireAuth, requirePermission('staff:view'), async (_req, res) => {
  try {
    const [staffRows, roleRows, branchRows, historyRows, auditRows] = await Promise.all([
      db
        .select({
          id: users.id,
          email: users.email,
          username: users.username,
          fullName: users.fullName,
          phone: users.phone,
          roleId: users.roleId,
          roleName: roles.name,
          roleDisplayName: roles.displayName,
          branchId: users.branchId,
          isActive: users.isActive,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .orderBy(desc(users.createdAt)),
      db.select().from(roles),
      db.select().from(branches),
      db.select().from(loginHistory).orderBy(desc(loginHistory.createdAt)).limit(50),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(80),
    ]);

    res.json({
      staff: staffRows,
      roles: roleRows,
      branches: branchRows,
      loginHistory: historyRows,
      auditLogs: auditRows,
    });
  } catch (error) {
    console.error('Load staff error:', error);
    res.status(500).json({ error: 'Unable to load staff directory.' });
  }
});

staffAndSettingsRouter.post('/staff', requireAuth, requirePermission('staff:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      fullName: string;
      username: string;
      email: string;
      phone?: string;
      password: string;
      roleId: number;
      branchId?: number;
    };

    if (!body.fullName?.trim() || !body.username?.trim() || !body.email?.trim() || !body.password || body.password.length < 6) {
      res.status(400).json({ error: 'Full name, username, email, and a password (min 6 characters) are required.' });
      return;
    }

    const passwordHash = hashPassword(body.password);
    const [created] = await db
      .insert(users)
      .values({
        fullName: body.fullName.trim(),
        username: body.username.trim().toLowerCase(),
        email: body.email.trim().toLowerCase(),
        phone: body.phone?.trim() || '',
        passwordHash,
        roleId: Number(body.roleId),
        branchId: body.branchId || 1,
        isActive: true,
      })
      .returning({
        id: users.id,
        fullName: users.fullName,
        username: users.username,
        email: users.email,
        roleId: users.roleId,
        isActive: users.isActive,
      });

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      action: 'STAFF_CREATED',
      entityType: 'user',
      entityId: String(created.id),
      summary: `Created staff account ${created.fullName} (@${created.username})`,
    });

    res.status(201).json({ staff: created });
  } catch (error) {
    console.error('Create staff error:', error);
    res.status(400).json({ error: 'Unable to create staff account. Ensure username and email are unique.' });
  }
});

staffAndSettingsRouter.put('/staff/:id', requireAuth, requirePermission('staff:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as { roleId?: number; isActive?: boolean; newPassword?: string };

    const updates: Record<string, unknown> = {};
    if (body.roleId) updates['roleId'] = Number(body.roleId);
    if (typeof body.isActive === 'boolean') updates['isActive'] = body.isActive;
    if (body.newPassword && body.newPassword.length >= 6) {
      updates['passwordHash'] = hashPassword(body.newPassword);
    }

    await db.update(users).set(updates).where(eq(users.id, id));
    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      action: 'STAFF_UPDATED',
      entityType: 'user',
      entityId: String(id),
      summary: `Updated staff account #${id} permissions/status`,
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Update staff error:', error);
    res.status(500).json({ error: 'Unable to update staff account.' });
  }
});

// --- QR PAYMENTS (eSewa, Khalti, Fonepay via RuDwar) ---
staffAndSettingsRouter.get('/payments/qr', requireAuth, requirePermission('payments:manage'), async (_req, res) => {
  try {
    const txns = await db
      .select()
      .from(paymentTransactions)
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(100);
    res.json({ transactions: txns, gateways: getGatewayStatuses() });
  } catch (error) {
    console.error('Load QR payments failed:', error);
    res.status(500).json({ error: 'Unable to load QR payment records.' });
  }
});

staffAndSettingsRouter.post('/payments/qr/initiate', requireAuth, requirePermission('pos:bill'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      provider: PaymentProvider;
      amount: number;
      invoiceRef?: string;
    };

    if (!['esewa', 'khalti', 'fonepay'].includes(body.provider) || Number(body.amount) <= 0) {
      res.status(400).json({ error: 'Select eSewa, Khalti, or Fonepay and provide a positive amount.' });
      return;
    }

    const [pharmacy] = await db.select().from(pharmacies).limit(1);
    const result = await initiateProviderQr({
      provider: body.provider,
      amount: Number(body.amount),
      invoiceRef: body.invoiceRef?.trim() || `POS-${Date.now().toString().slice(-5)}`,
      pharmacyName: pharmacy?.name || 'Nepal Pharmacy',
    });

    const [saved] = await db
      .insert(paymentTransactions)
      .values({
        provider: result.provider,
        transactionUuid: result.transactionUuid,
        providerRefId: result.providerRefId,
        amount: result.amount.toFixed(2),
        qrPayload: result.qrPayload,
        status: result.status,
        gatewayConfigured: result.gatewayConfigured,
        rawResponseJson: JSON.stringify(result.rawResponse),
        userId: req.authUser!.id,
      })
      .returning();

    res.status(201).json({
      transaction: saved,
      message: result.message,
      gatewayConfigured: result.gatewayConfigured,
    });
  } catch (error) {
    console.error('QR initiate error:', error);
    res.status(500).json({ error: 'Unable to initiate QR payment request.' });
  }
});

staffAndSettingsRouter.post('/payments/qr/verify', requireAuth, requirePermission('pos:bill'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as { transactionUuid: string };
    if (!body.transactionUuid?.trim()) {
      res.status(400).json({ error: 'transactionUuid is required.' });
      return;
    }

    const [txn] = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.transactionUuid, body.transactionUuid.trim()))
      .limit(1);
    if (!txn) {
      res.status(404).json({ error: 'QR payment transaction not found.' });
      return;
    }
    if (txn.status === 'verified') {
      res.json({ verified: true, transaction: txn, message: 'Transaction already verified.' });
      return;
    }

    const check = await verifyProviderTransaction({
      provider: txn.provider as PaymentProvider,
      transactionUuid: txn.transactionUuid,
      providerRefId: txn.providerRefId,
      amount: parseFloat(txn.amount || '0'),
    });

    const [updated] = await db
      .update(paymentTransactions)
      .set({
        status: check.status,
        providerRefId: check.providerRefId,
        rawResponseJson: JSON.stringify(check.rawResponse),
        verifiedAt: check.verified ? new Date() : null,
      })
      .where(eq(paymentTransactions.id, txn.id))
      .returning();

    if (check.verified) {
      await db.insert(auditLogs).values({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'QR_PAYMENT_VERIFIED',
        entityType: 'payment_transaction',
        entityId: String(txn.id),
        summary: `Official ${txn.provider.toUpperCase()} verification confirmed for Rs. ${txn.amount} (${check.providerRefId})`,
      });
    }

    res.status(check.verified ? 200 : 422).json({
      verified: check.verified,
      transaction: updated,
      message: check.message,
    });
  } catch (error) {
    console.error('QR verify error:', error);
    res.status(500).json({ error: 'Unable to verify payment status with provider.' });
  }
});

// --- SETTINGS & BACKUP ---
staffAndSettingsRouter.get('/settings', requireAuth, requirePermission('dashboard:view'), async (_req, res) => {
  try {
    const [pharmacy] = await db.select().from(pharmacies).limit(1);
    const branchList = await db.select().from(branches);
    const settingsRows = await db.select().from(systemSettings);
    res.json({
      pharmacy,
      branches: branchList,
      settings: Object.fromEntries(settingsRows.map((s) => [s.key, s.value])),
      gateways: getGatewayStatuses(),
    });
  } catch (error) {
    console.error('Load settings error:', error);
    res.status(500).json({ error: 'Unable to load settings.' });
  }
});

staffAndSettingsRouter.put('/settings', requireAuth, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      name: string;
      nepaliName?: string;
      address?: string;
      phone?: string;
      email?: string;
      panNumber?: string;
      vatNumber?: string;
      ddaRegNo?: string;
      isVatRegistered?: boolean;
      defaultVatPercent?: number;
      fiscalYearBs?: string;
      invoicePrefix?: string;
    };

    const [existing] = await db.select().from(pharmacies).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Pharmacy profile not found.' });
      return;
    }

    const [updated] = await db
      .update(pharmacies)
      .set({
        name: body.name?.trim() || existing.name,
        nepaliName: body.nepaliName?.trim() ?? existing.nepaliName,
        address: body.address?.trim() ?? existing.address,
        phone: body.phone?.trim() ?? existing.phone,
        email: body.email?.trim() ?? existing.email,
        panNumber: body.panNumber?.trim() ?? existing.panNumber,
        vatNumber: body.vatNumber?.trim() ?? existing.vatNumber,
        ddaRegNo: body.ddaRegNo?.trim() ?? existing.ddaRegNo,
        isVatRegistered: typeof body.isVatRegistered === 'boolean' ? body.isVatRegistered : existing.isVatRegistered,
        defaultVatPercent:
          body.defaultVatPercent !== undefined
            ? Number(body.defaultVatPercent).toFixed(2)
            : existing.defaultVatPercent,
        fiscalYearBs: body.fiscalYearBs?.trim() || existing.fiscalYearBs,
        invoicePrefix: body.invoicePrefix?.trim() || existing.invoicePrefix,
      })
      .where(eq(pharmacies.id, existing.id))
      .returning();

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      action: 'SETTINGS_UPDATED',
      entityType: 'pharmacy',
      entityId: String(updated.id),
      summary: `Updated pharmacy PAN/VAT & tax settings (${updated.name}, PAN: ${updated.panNumber})`,
    });

    res.json({ pharmacy: updated });
  } catch (error) {
    console.error('Save settings error:', error);
    res.status(500).json({ error: 'Unable to update pharmacy settings.' });
  }
});

staffAndSettingsRouter.post('/branches', requireAuth, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const body = req.body as { name: string; code: string; address?: string; phone?: string };
    if (!body.name?.trim() || !body.code?.trim()) {
      res.status(400).json({ error: 'Branch name and unique code are required.' });
      return;
    }
    const [pharmacy] = await db.select().from(pharmacies).limit(1);
    const [branch] = await db
      .insert(branches)
      .values({
        pharmacyId: pharmacy.id,
        name: body.name.trim(),
        code: body.code.trim().toUpperCase(),
        address: body.address?.trim() || '',
        phone: body.phone?.trim() || '',
      })
      .returning();
    res.status(201).json({ branch });
  } catch (error) {
    console.error('Create branch error:', error);
    res.status(400).json({ error: 'Unable to create branch. Ensure code is unique.' });
  }
});

staffAndSettingsRouter.get('/settings/backup', requireAuth, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const [pharmacyList, medList, batchList, custList, supList, saleList, purchaseList] = await Promise.all([
      db.select().from(pharmacies),
      db.select().from(medicines),
      db.select().from(medicineBatches),
      db.select().from(customers),
      db.select().from(suppliers),
      db.select().from(sales),
      db.select().from(purchases),
    ]);

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      action: 'DATABASE_BACKUP_EXPORTED',
      entityType: 'system',
      summary: 'Exported full JSON backup snapshot of pharmacy records',
    });

    res.json({
      exportedAt: new Date().toISOString(),
      pharmacies: pharmacyList,
      medicines: medList,
      batches: batchList,
      customers: custList,
      suppliers: supList,
      sales: saleList,
      purchases: purchaseList,
    });
  } catch (error) {
    console.error('Backup export error:', error);
    res.status(500).json({ error: 'Unable to export backup.' });
  }
});
