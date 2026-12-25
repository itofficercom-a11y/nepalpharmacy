import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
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
  getDefaultBranchId,
  hashPassword,
  requireAuth,
  requirePermission,
  resolveRolePermissions,
  verifyPassword,
  type AuthRequest,
  type RoleName,
} from '../../middleware/auth.ts';
import { ensureSeedData } from '../../db/seed.ts';
import {
  getGatewayStatuses,
  initiateProviderQr,
  verifyProviderTransaction,
  type PaymentProvider,
} from '../paymentGateways.ts';

export const staffAndSettingsRouter = Router();

// Lightweight sliding-window login throttle (10 failed attempts / 10 min per IP+identifier)
const loginAttempts = new Map<string, number[]>();
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 10;

function isLoginRateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (loginAttempts.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (recent.length === 0) loginAttempts.delete(key);
  else loginAttempts.set(key, recent);
  return recent.length >= MAX_FAILED_ATTEMPTS;
}

function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const recent = (loginAttempts.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  recent.push(now);
  loginAttempts.set(key, recent);
}

function clearFailedAttempts(key: string): void {
  loginAttempts.delete(key);
}

// Public password login for both Staff and Owner (scrypt verified, creates DB session, token kept in memory)
staffAndSettingsRouter.post('/auth/staff-login', async (req, res) => {
  try {
    await ensureSeedData();
    const body = req.body as {
      username?: string;
      password?: string;
      portal?: 'owner' | 'staff';
    };
    const identifier = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const portal = body.portal === 'owner' ? 'owner' : body.portal === 'staff' ? 'staff' : undefined;

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username (or email) and password are required.' });
      return;
    }

    const throttleKey = `${req.ip || 'unknown'}:${identifier}`;
    if (isLoginRateLimited(throttleKey)) {
      res.status(429).json({
        error: 'Too many failed login attempts. Please wait 10 minutes before trying again.',
      });
      return;
    }

    const matches = await db
      .select({
        user: users,
        roleName: roles.name,
        roleDisplayName: roles.displayName,
        permissionsJson: roles.permissionsJson,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(
        or(
          eq(sql`lower(${users.username})`, identifier),
          eq(sql`lower(${users.email})`, identifier),
        ),
      )
      .limit(1);

    const found = matches[0];
    const loginMethod = portal === 'owner' ? 'owner_password' : 'staff_password';

    if (!found) {
      recordFailedAttempt(throttleKey);
      await db.insert(loginHistory).values({
        email: identifier,
        method: loginMethod,
        status: 'failed',
        ipAddress: req.ip || '',
      });
      res.status(401).json({
        error:
          portal === 'owner'
            ? 'Owner account not found. Check your username/email or use Google Sign-In.'
            : 'Invalid username/email or password. Ask your pharmacy owner to create or verify your staff account.',
      });
      return;
    }

    if (!found.user.isActive) {
      await db.insert(loginHistory).values({
        userId: found.user.id,
        email: found.user.email,
        method: loginMethod,
        status: 'failed',
        ipAddress: req.ip || '',
      });
      res.status(403).json({ error: 'This account has been disabled by the pharmacy owner.' });
      return;
    }

    if (portal === 'owner' && found.roleName !== 'owner') {
      res.status(403).json({
        error: `This account has the ${found.roleDisplayName} role. Please switch to the Staff Login tab.`,
      });
      return;
    }

    if (!found.user.passwordHash) {
      await db.insert(loginHistory).values({
        userId: found.user.id,
        email: found.user.email,
        method: loginMethod,
        status: 'failed',
        ipAddress: req.ip || '',
      });
      res.status(401).json({
        error:
          found.roleName === 'owner'
            ? 'No password is set for this Owner account yet. Sign in with Google first, then set an Owner password in Staff & Roles.'
            : 'This account uses Google Sign-In and does not have a password set yet.',
      });
      return;
    }

    const ok = verifyPassword(password, found.user.passwordHash);
    if (!ok) {
      recordFailedAttempt(throttleKey);
      await db.insert(loginHistory).values({
        userId: found.user.id,
        email: found.user.email,
        method: loginMethod,
        status: 'failed',
        ipAddress: req.ip || '',
      });
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }

    clearFailedAttempts(throttleKey);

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
      method: found.roleName === 'owner' ? 'owner_password' : 'staff_password',
      status: 'success',
      ipAddress: req.ip || '',
    });

    const roleName = (found.roleName as RoleName) || 'cashier';
    const permissions = resolveRolePermissions(roleName, found.permissionsJson);

    res.json({
      token: rawToken,
      user: {
        id: found.user.id,
        email: found.user.email,
        username: found.user.username,
        fullName: found.user.fullName,
        roleName,
        permissions,
        branchId: found.user.branchId,
        hasPassword: true,
      },
    });
  } catch (error) {
    console.error('Password login error:', error);
    res.status(500).json({ error: 'Unable to complete sign-in. Please try again.' });
  }
});

// Logout password session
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

// Authenticated profile + Pharmacy + Branches (optionally logs explicit Google login event)
staffAndSettingsRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    if (req.query['recordLogin'] === '1') {
      const authHeader = req.headers.authorization || '';
      const isStaffToken = authHeader.startsWith('Bearer staff.');
      if (!isStaffToken) {
        await db
          .update(users)
          .set({ lastLoginAt: new Date() })
          .where(eq(users.id, user.id));
        await db.insert(loginHistory).values({
          userId: user.id,
          email: user.email,
          method: 'google_firebase',
          status: 'success',
          ipAddress: req.ip || '',
        });
      }
    }

    const [pharmacy] = await db.select().from(pharmacies).limit(1);
    const branchList = await db.select().from(branches);
    res.json({
      user,
      pharmacy,
      branches: branchList,
      gateways: getGatewayStatuses(),
    });
  } catch (error) {
    console.error('Auth me error:', error);
    res.status(500).json({ error: 'Unable to load account context.' });
  }
});

// Self-service account credentials update (allows Owner or Staff to set/change password & Owner username)
staffAndSettingsRouter.put('/auth/account', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const body = req.body as {
      username?: string;
      currentPassword?: string;
      newPassword?: string;
    };

    const [dbUser] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);
    if (!dbUser) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const updates: Partial<typeof users.$inferInsert> = {};

    if (body.username !== undefined) {
      const cleanUsername = body.username.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
        res.status(400).json({
          error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
        });
        return;
      }
      if (cleanUsername !== dbUser.username.toLowerCase()) {
        const conflict = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(sql`lower(${users.username})`, cleanUsername), ne(users.id, authUser.id)))
          .limit(1);
        if (conflict[0]) {
          res.status(409).json({ error: `Username "@${cleanUsername}" is already taken.` });
          return;
        }
        updates.username = cleanUsername;
      }
    }

    let passwordChanged = false;
    if (body.newPassword !== undefined && body.newPassword.length > 0) {
      if (body.newPassword.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      // If user already has a password and signed in via password (not Google), verify currentPassword
      const authHeader = req.headers.authorization || '';
      const signedInViaPassword = authHeader.startsWith('Bearer staff.');
      if (dbUser.passwordHash && signedInViaPassword) {
        if (!body.currentPassword || !verifyPassword(body.currentPassword, dbUser.passwordHash)) {
          res.status(400).json({ error: 'Current password is incorrect.' });
          return;
        }
      }
      updates.passwordHash = hashPassword(body.newPassword);
      passwordChanged = true;
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'Provide a new username or password to update.' });
      return;
    }

    await db.update(users).set(updates).where(eq(users.id, authUser.id));

    // If password changed, revoke other active sessions (keep current token active if any)
    if (passwordChanged) {
      const authHeader = req.headers.authorization || '';
      const currentToken = authHeader.startsWith('Bearer staff.')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
      const currentHash = currentToken
        ? crypto.createHash('sha256').update(currentToken).digest('hex')
        : '';

      if (currentHash) {
        await db
          .update(userSessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(userSessions.userId, authUser.id),
              isNull(userSessions.revokedAt),
              ne(userSessions.tokenHash, currentHash),
            ),
          );
      } else {
        await db
          .update(userSessions)
          .set({ revokedAt: new Date() })
          .where(and(eq(userSessions.userId, authUser.id), isNull(userSessions.revokedAt)));
      }
    }

    await db.insert(auditLogs).values({
      userId: authUser.id,
      userEmail: authUser.email,
      action: 'ACCOUNT_CREDENTIALS_UPDATED',
      entityType: 'user',
      entityId: String(authUser.id),
      summary: `Updated login credentials for ${authUser.fullName} (${updates.username ? `username: @${updates.username}` : 'password updated'})`,
    });

    res.json({
      success: true,
      username: updates.username || dbUser.username,
      hasPassword: Boolean(updates.passwordHash || dbUser.passwordHash),
    });
  } catch (error) {
    console.error('Update own credentials error:', error);
    res.status(500).json({ error: 'Unable to update login credentials.' });
  }
});

// --- STAFF & ROLES ---
staffAndSettingsRouter.get('/staff', requireAuth, requirePermission('staff:view'), async (_req, res) => {
  try {
    const [staffRows, roleRows, branchRows, historyRows, auditRows] = await Promise.all([
      db
        .select({
          id: users.id,
          uid: users.uid,
          email: users.email,
          username: users.username,
          fullName: users.fullName,
          phone: users.phone,
          passwordHash: users.passwordHash,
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

    // Never expose passwordHash or raw uid to client
    const safeStaff = staffRows.map(({ passwordHash, uid, ...rest }) => ({
      ...rest,
      hasPassword: Boolean(passwordHash && passwordHash.trim().length > 0),
      hasGoogleLinked: Boolean(uid && uid.trim().length > 0),
    }));

    res.json({
      staff: safeStaff,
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

    const fullName = body.fullName?.trim() || '';
    const username = body.username?.trim().toLowerCase() || '';
    const email = body.email?.trim().toLowerCase() || '';
    const password = body.password || '';
    const roleId = Number(body.roleId);

    if (!fullName || !username || !email || password.length < 6) {
      res.status(400).json({
        error: 'Full name, username, email, and a password (min 6 characters) are required.',
      });
      return;
    }

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }

    const [roleExists] = await db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!roleExists) {
      res.status(400).json({ error: 'Please select a valid staff role.' });
      return;
    }

    const existingUsername = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(sql`lower(${users.username})`, username))
      .limit(1);
    if (existingUsername[0]) {
      res.status(409).json({ error: `Username "@${username}" is already in use.` });
      return;
    }

    const existingEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email))
      .limit(1);
    if (existingEmail[0]) {
      res.status(409).json({ error: `Email "${email}" is already registered.` });
      return;
    }

    let targetBranchId: number | null = null;
    if (body.branchId) {
      const [br] = await db.select({ id: branches.id }).from(branches).where(eq(branches.id, Number(body.branchId))).limit(1);
      targetBranchId = br?.id ?? (await getDefaultBranchId());
    } else {
      targetBranchId = await getDefaultBranchId();
    }

    const passwordHash = hashPassword(password);
    const [created] = await db
      .insert(users)
      .values({
        fullName,
        username,
        email,
        phone: body.phone?.trim() || '',
        passwordHash,
        roleId: roleExists.id,
        branchId: targetBranchId,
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
      summary: `Created ${roleExists.displayName} account for ${created.fullName} (@${created.username})`,
    });

    res.status(201).json({ staff: created });
  } catch (error) {
    console.error('Create staff error:', error);
    res.status(400).json({ error: 'Unable to create staff account. Please check all fields and try again.' });
  }
});

staffAndSettingsRouter.put('/staff/:id', requireAuth, requirePermission('staff:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid staff ID.' });
      return;
    }

    const body = req.body as {
      roleId?: number;
      isActive?: boolean;
      newPassword?: string;
      username?: string;
      fullName?: string;
    };

    const [target] = await db
      .select({ user: users, roleName: roles.name })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, id))
      .limit(1);

    if (!target) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }

    // Guard against disabling or demoting the last active owner
    if (target.roleName === 'owner') {
      const nextRole = body.roleId
        ? (await db.select().from(roles).where(eq(roles.id, Number(body.roleId))).limit(1))[0]
        : null;
      const demotingOwner = Boolean(nextRole && nextRole.name !== 'owner');
      const disablingOwner = body.isActive === false;
      if (demotingOwner || disablingOwner) {
        const activeOwners = await db
          .select({ id: users.id })
          .from(users)
          .innerJoin(roles, eq(users.roleId, roles.id))
          .where(and(eq(roles.name, 'owner'), eq(users.isActive, true)));
        if (activeOwners.length <= 1) {
          res.status(400).json({ error: 'Cannot disable or demote the last active Owner account.' });
          return;
        }
      }
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    if (body.roleId) {
      const [validRole] = await db.select().from(roles).where(eq(roles.id, Number(body.roleId))).limit(1);
      if (!validRole) {
        res.status(400).json({ error: 'Selected role does not exist.' });
        return;
      }
      updates.roleId = validRole.id;
    }
    if (typeof body.isActive === 'boolean') updates.isActive = body.isActive;
    if (body.fullName?.trim()) updates.fullName = body.fullName.trim();
    if (body.username !== undefined) {
      const cleanUsername = body.username.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
        res.status(400).json({ error: 'Username must be 3–32 alphanumeric/dot/underscore characters.' });
        return;
      }
      const conflict = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(sql`lower(${users.username})`, cleanUsername), ne(users.id, id)))
        .limit(1);
      if (conflict[0]) {
        res.status(409).json({ error: `Username "@${cleanUsername}" is already taken.` });
        return;
      }
      updates.username = cleanUsername;
    }
    if (body.newPassword !== undefined && body.newPassword.length > 0) {
      if (body.newPassword.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }
      updates.passwordHash = hashPassword(body.newPassword);
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No updates provided.' });
      return;
    }

    await db.update(users).set(updates).where(eq(users.id, id));

    // Revoke active sessions immediately if disabled or password reset
    if (updates.isActive === false || updates.passwordHash) {
      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.userId, id), isNull(userSessions.revokedAt)));
    }

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      action: 'STAFF_UPDATED',
      entityType: 'user',
      entityId: String(id),
      summary: `Updated staff account ${target.user.fullName} (@${updates.username || target.user.username})${updates.passwordHash ? ' — password reset' : ''}`,
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Update staff error:', error);
    res.status(500).json({ error: 'Unable to update staff account.' });
  }
});

staffAndSettingsRouter.delete('/staff/:id', requireAuth, requirePermission('staff:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid staff ID.' });
      return;
    }
    if (id === req.authUser!.id) {
      res.status(400).json({ error: 'You cannot delete your own currently signed-in account.' });
      return;
    }

    const [target] = await db
      .select({ user: users, roleName: roles.name })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, id))
      .limit(1);

    if (!target) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }

    if (target.roleName === 'owner') {
      const activeOwners = await db
        .select({ id: users.id })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .where(and(eq(roles.name, 'owner'), eq(users.isActive, true)));
      if (activeOwners.length <= 1) {
        res.status(400).json({ error: 'Cannot remove the last active Owner account.' });
        return;
      }
    }

    // Revoke all active sessions first
    await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.userId, id), isNull(userSessions.revokedAt)));

    // Try hard delete; if user is referenced by sales/audit/history, deactivate & wipe credentials instead
    try {
      await db.delete(userSessions).where(eq(userSessions.userId, id));
      await db.delete(loginHistory).where(eq(loginHistory.userId, id));
      await db.delete(users).where(eq(users.id, id));
      await db.insert(auditLogs).values({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'STAFF_DELETED',
        entityType: 'user',
        entityId: String(id),
        summary: `Deleted staff account ${target.user.fullName} (@${target.user.username})`,
      });
      res.json({ success: true, mode: 'deleted' });
    } catch {
      await db
        .update(users)
        .set({ isActive: false, passwordHash: null })
        .where(eq(users.id, id));
      await db.insert(auditLogs).values({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'STAFF_DEACTIVATED',
        entityType: 'user',
        entityId: String(id),
        summary: `Deactivated staff account ${target.user.fullName} (@${target.user.username}) to preserve historical records`,
      });
      res.json({
        success: true,
        mode: 'deactivated',
        message: 'Account has past activity records so it was disabled and its login credentials were cleared.',
      });
    }
  } catch (error) {
    console.error('Delete staff error:', error);
    res.status(500).json({ error: 'Unable to remove staff account.' });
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
