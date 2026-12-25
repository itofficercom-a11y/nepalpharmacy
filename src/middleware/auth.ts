import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq, and, isNull, gt } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { roles, users, userSessions, loginHistory } from '../db/schema.ts';
import { ensureSeedData } from '../db/seed.ts';

export type RoleName = 'owner' | 'manager' | 'pharmacist' | 'cashier' | 'inventory';

export const ROLE_PERMISSIONS: Record<RoleName, string[]> = {
  owner: [
    'dashboard:view',
    'pos:bill',
    'sales:view',
    'sales:cancel',
    'medicines:manage',
    'inventory:view',
    'inventory:adjust',
    'batches:manage',
    'purchases:manage',
    'suppliers:manage',
    'customers:manage',
    'dues:manage',
    'returns:manage',
    'payments:manage',
    'accounting:view',
    'accounting:manage',
    'reports:view',
    'staff:manage',
    'settings:manage',
    'audit:view',
  ],
  manager: [
    'dashboard:view',
    'pos:bill',
    'sales:view',
    'sales:cancel',
    'medicines:manage',
    'inventory:view',
    'inventory:adjust',
    'batches:manage',
    'purchases:manage',
    'suppliers:manage',
    'customers:manage',
    'dues:manage',
    'returns:manage',
    'payments:manage',
    'accounting:view',
    'accounting:manage',
    'reports:view',
    'staff:view',
    'audit:view',
  ],
  pharmacist: [
    'dashboard:view',
    'pos:bill',
    'sales:view',
    'medicines:manage',
    'inventory:view',
    'inventory:adjust',
    'batches:manage',
    'customers:manage',
    'returns:manage',
  ],
  cashier: [
    'dashboard:view',
    'pos:bill',
    'sales:view',
    'customers:manage',
    'dues:manage',
    'payments:manage',
    'returns:manage',
  ],
  inventory: [
    'dashboard:view',
    'medicines:manage',
    'inventory:view',
    'inventory:adjust',
    'batches:manage',
    'purchases:manage',
    'suppliers:manage',
    'returns:manage',
  ],
};

export interface AuthenticatedUser {
  id: number;
  uid: string | null;
  email: string;
  username: string;
  fullName: string;
  roleName: RoleName;
  permissions: string[];
  branchId: number | null;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

const SESSION_SECRET = process.env['STAFF_SESSION_SECRET'] || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function createSignedStaffToken(): { rawToken: string; tokenHash: string } {
  const nonce = crypto.randomBytes(32).toString('hex');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(nonce).digest('hex');
  const rawToken = `staff.${nonce}.${sig}`;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return { rawToken, tokenHash };
}

function verifyStaffTokenFormat(token: string): boolean {
  if (!token.startsWith('staff.')) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [, nonce, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(nonce).digest('hex');
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

async function loadAuthUserById(userId: number): Promise<AuthenticatedUser | null> {
  const rows = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      username: users.username,
      fullName: users.fullName,
      branchId: users.branchId,
      isActive: users.isActive,
      roleName: roles.name,
      permissionsJson: roles.permissionsJson,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) return null;

  const roleName = (row.roleName as RoleName) || 'cashier';
  let permissions: string[] = ROLE_PERMISSIONS[roleName] ?? [];
  try {
    const parsed = JSON.parse(row.permissionsJson);
    if (Array.isArray(parsed) && parsed.length > 0) permissions = parsed;
  } catch {
    // fallback to ROLE_PERMISSIONS
  }

  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    username: row.username,
    fullName: row.fullName,
    roleName,
    permissions,
    branchId: row.branchId,
  };
}

export async function syncFirebaseUser(uid: string, email: string, name?: string): Promise<AuthenticatedUser> {
  await ensureSeedData();
  const normalizedEmail = email.trim().toLowerCase();

  // Check if user already exists by uid or email
  const existingByUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (existingByUid[0]) {
    await db
      .update(users)
      .set({ email: normalizedEmail, lastLoginAt: new Date() })
      .where(eq(users.id, existingByUid[0].id));
    const authUser = await loadAuthUserById(existingByUid[0].id);
    if (!authUser) throw new Error('Account is inactive.');
    return authUser;
  }

  const existingByEmail = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
  if (existingByEmail[0]) {
    await db
      .update(users)
      .set({ uid, lastLoginAt: new Date() })
      .where(eq(users.id, existingByEmail[0].id));
    const authUser = await loadAuthUserById(existingByEmail[0].id);
    if (!authUser) throw new Error('Account is inactive.');
    return authUser;
  }

  // Provision new user: Owner if primary owner email or no owner linked to Firebase yet, else Cashier
  const ownerRoleRows = await db.select().from(roles).where(eq(roles.name, 'owner')).limit(1);
  const cashierRoleRows = await db.select().from(roles).where(eq(roles.name, 'cashier')).limit(1);
  const existingLinkedOwners = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(eq(roles.name, 'owner'));

  const isPrimaryOwner =
    normalizedEmail === 'itofficer.com@gmail.com' ||
    existingLinkedOwners.every((u) => u.id === 0) ||
    existingLinkedOwners.length === 0;

  // Also check if any real Firebase-linked owner exists
  const firebaseOwners = await db
    .select({ id: users.id, uid: users.uid })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(eq(roles.name, 'owner'));
  const hasFirebaseOwner = firebaseOwners.some((o) => Boolean(o.uid));

  const targetRoleId =
    isPrimaryOwner || !hasFirebaseOwner
      ? (ownerRoleRows[0]?.id ?? 1)
      : (cashierRoleRows[0]?.id ?? ownerRoleRows[0]?.id ?? 1);

  const baseUsername = normalizedEmail.split('@')[0].replace(/[^a-z0-9_]/gi, '').slice(0, 18) || 'user';
  const username = `${baseUsername}_${uid.slice(0, 5).toLowerCase()}`;

  const inserted = await db
    .insert(users)
    .values({
      uid,
      email: normalizedEmail,
      username,
      fullName: name?.trim() || normalizedEmail.split('@')[0],
      roleId: targetRoleId,
      branchId: 1,
      isActive: true,
      lastLoginAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email: normalizedEmail, lastLoginAt: new Date() },
    })
    .returning();

  await db.insert(loginHistory).values({
    userId: inserted[0].id,
    email: normalizedEmail,
    method: 'google_firebase',
    status: 'success',
  });

  const authUser = await loadAuthUserById(inserted[0].id);
  if (!authUser) throw new Error('Account provisioning failed.');
  return authUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    // Path 1: Staff username/password bearer session token
    if (token.startsWith('staff.')) {
      if (!verifyStaffTokenFormat(token)) {
        res.status(401).json({ error: 'Unauthorized: Invalid staff session signature' });
        return;
      }
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const now = new Date();
      const sessionRows = await db
        .select()
        .from(userSessions)
        .where(
          and(
            eq(userSessions.tokenHash, tokenHash),
            isNull(userSessions.revokedAt),
            gt(userSessions.expiresAt, now),
          ),
        )
        .limit(1);

      if (!sessionRows[0]) {
        res.status(401).json({ error: 'Session expired or revoked. Please log in again.' });
        return;
      }

      const authUser = await loadAuthUserById(sessionRows[0].userId);
      if (!authUser) {
        res.status(401).json({ error: 'User account is inactive.' });
        return;
      }

      req.authUser = authUser;
      next();
      return;
    }

    // Path 2: Firebase Google ID Token
    const decoded = await adminAuth.verifyIdToken(token);
    const authUser = await syncFirebaseUser(
      decoded.uid,
      decoded.email ?? `${decoded.uid}@pharmacy.local`,
      decoded.name,
    );
    req.authUser = authUser;
    next();
  } catch (error) {
    console.error('Authentication verification failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
  }
};

export function requirePermission(permission: string) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (user.roleName === 'owner' || user.permissions.includes(permission)) {
      next();
      return;
    }
    res.status(403).json({
      error: `Access denied: Your role (${user.roleName}) does not have permission for ${permission}.`,
    });
  };
}
