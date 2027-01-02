import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../db/client.ts';
import { evaluateAndEnforceHotelSubscription } from '../services/subscriptionGuard.ts';
import { hydrateAllSaasRecordsFromFirestore, hydrateUserFromFirestore, isFirebaseAdminConfigured, registerFirebasePruneListener } from '../services/firebaseAdmin.ts';

export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'platform_team'
  | 'developer'
  | 'owner'
  | 'gm'
  | 'manager'
  | 'front_desk'
  | 'housekeeping'
  | 'pos'
  | 'accounts'
  | 'cleaner'
  | 'staff';

export interface AuthUser {
  id: number;
  firebase_uid: string | null;
  email: string;
  full_name: string;
  initials: string;
  role: UserRole;
  role_label: string;
  department: string;
  hotel_id: string | null;
  hotel_name: string | null;
  status: string;
  email_verified: number;
  session_version?: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const RAW_SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
if ((process.env.NODE_ENV === 'production' || process.env.VERCEL === '1') && RAW_SESSION_SECRET.length < 16) {
  throw new Error('CRITICAL SECURITY ERROR: SESSION_SECRET (min 16 chars) must be set in production.');
}
// Ephemeral cryptographic key for local dev only if .env lacks SESSION_SECRET (zero hardcoded literal)
const TOKEN_SECRET = RAW_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function signToken(payload: { userId: number; email?: string; role: UserRole; exp: number; sv?: number }): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token: string): { userId: number; email?: string; role: UserRole; exp: number; sv?: number } | null {
  try {
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

const AUTH_CACHE_TTL_MS = 5_000;
const MAX_AUTH_CACHE = 25_000;
const authUserCache = new Map<string, { user: AuthUser; hotelStatus: string | null; cachedAt: number }>();

export function invalidateAuthUserCache(userId?: number, hotelId?: string, email?: string) {
  if (email) {
    const cleanEmail = email.trim().toLowerCase();
    authUserCache.delete(`email:${cleanEmail}`);
    for (const [key, entry] of authUserCache.entries()) {
      if (entry.user.email.toLowerCase() === cleanEmail) authUserCache.delete(key);
    }
  }
  if (userId !== undefined) {
    authUserCache.delete(`id:${userId}`);
    for (const [key, entry] of authUserCache.entries()) {
      if (entry.user.id === userId) authUserCache.delete(key);
    }
    return;
  }
  if (hotelId !== undefined) {
    for (const [key, entry] of authUserCache.entries()) {
      if (entry.user.hotel_id === hotelId) {
        authUserCache.delete(key);
      }
    }
    return;
  }
  if (!email) {
    authUserCache.clear();
  }
}

registerFirebasePruneListener((emails, hotelIds) => {
  for (const em of emails) invalidateAuthUserCache(undefined, undefined, em);
  for (const hid of hotelIds) invalidateAuthUserCache(undefined, hid);
});

function queryAuthUserRow(userId: number, email?: string): (AuthUser & { hotel_status?: string | null }) | undefined {
  if (email) {
    const byEmail = db
      .prepare(
        `SELECT u.id, u.firebase_uid, u.email, u.full_name, u.initials, u.role, u.role_label,
                u.department, u.hotel_id, h.hotel_name, h.status as hotel_status,
                u.status, u.email_verified, u.session_version
         FROM users u
         LEFT JOIN hotels h ON h.id = u.hotel_id
         WHERE lower(u.email) = lower(?)`
      )
      .get(email) as (AuthUser & { hotel_status?: string | null }) | undefined;
    if (byEmail) return byEmail;
  }
  return db
    .prepare(
      `SELECT u.id, u.firebase_uid, u.email, u.full_name, u.initials, u.role, u.role_label,
              u.department, u.hotel_id, h.hotel_name, h.status as hotel_status,
              u.status, u.email_verified, u.session_version
       FROM users u
       LEFT JOIN hotels h ON h.id = u.hotel_id
       WHERE u.id = ?`
    )
    .get(userId) as (AuthUser & { hotel_status?: string | null }) | undefined;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const cookies = parseCookies(req.headers.cookie);
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7)
    : undefined;
  const token = cookies.gr_session || bearer;

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }

  const cacheKey = decoded.email ? `email:${decoded.email.toLowerCase()}` : `id:${decoded.userId}`;
  const now = Date.now();
  let cached = authUserCache.get(cacheKey);
  if (!cached || now - cached.cachedAt >= AUTH_CACHE_TTL_MS) {
    if (process.env.VERCEL === '1' && isFirebaseAdminConfigured()) {
      await hydrateAllSaasRecordsFromFirestore(false);
    }
    let row = queryAuthUserRow(decoded.userId, decoded.email);
    if (!row && decoded.email && isFirebaseAdminConfigured()) {
      await hydrateUserFromFirestore(decoded.email);
      row = queryAuthUserRow(decoded.userId, decoded.email);
    }

    if (!row) {
      res.status(401).json({ error: 'Account is inactive, suspended, or not found' });
      return;
    }

    const { hotel_status, ...userOnly } = row;
    if (authUserCache.size >= MAX_AUTH_CACHE) {
      const oldestUid = authUserCache.keys().next().value;
      if (oldestUid !== undefined) authUserCache.delete(oldestUid);
    }
    cached = { user: userOnly, hotelStatus: hotel_status ?? null, cachedAt: now };
    authUserCache.set(cacheKey, cached);
  }

  const user = cached.user;
  if (!user || user.status !== 'active') {
    res.status(401).json({ error: 'Account is inactive, suspended, or not found' });
    return;
  }

  if (decoded.sv !== undefined && user.session_version !== undefined && decoded.sv !== user.session_version) {
    authUserCache.delete(cacheKey);
    res.status(401).json({ error: 'Session revoked by administrator. Please sign in again.' });
    return;
  }

  if (user.hotel_id) {
    const subVerdict = evaluateAndEnforceHotelSubscription(user.hotel_id);
    if (subVerdict?.autoDeactivate) {
      invalidateAuthUserCache(undefined, user.hotel_id);
      res.status(403).json({
        error: 'Subscription expired after 1-day grace bonus. Portal has been auto-deactivated — contact Super Admin to renew.',
      });
      return;
    }
    const hotelStatus = subVerdict?.hotelStatus ?? cached.hotelStatus;
    if (hotelStatus !== 'active') {
      res.status(403).json({ error: 'This hotel property is currently suspended or inactive' });
      return;
    }
  }

  req.user = user;
  next();
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Access denied for your role' });
      return;
    }
    next();
  };
}

export function requirePlatformAccessAny(
  sectionKeys: string[],
  action: 'view' | 'create' | 'edit' | 'delete' | 'approve' = 'view'
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role === 'super_admin') {
      next();
      return;
    }
    if (req.user.role === 'developer' && sectionKeys.some(k => k.startsWith('dev-'))) {
      next();
      return;
    }
    if (req.user.role === 'admin' || req.user.role === 'platform_team') {
      const field = `can_${action}`;
      for (const sectionKey of sectionKeys) {
        const perm = db
          .prepare('SELECT can_view, can_create, can_edit, can_delete, can_approve FROM platform_user_permissions WHERE user_id = ? AND section_key = ?')
          .get(req.user.id, sectionKey) as Record<string, number> | undefined;
        if (perm && perm.can_view && perm[field]) {
          next();
          return;
        }
      }
      res.status(403).json({ error: `Permission denied: "${sectionKeys.join(' / ')}" (${action}) is not assigned to your Admin role.` });
      return;
    }
    res.status(403).json({ error: 'Access denied for your role' });
  };
}

export function requirePlatformAccess(
  sectionKey: string,
  action: 'view' | 'create' | 'edit' | 'delete' | 'approve' = 'view'
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role === 'super_admin') {
      next();
      return;
    }
    if (req.user.role === 'developer' && sectionKey.startsWith('dev-')) {
      const override = db
        .prepare('SELECT can_view, can_create, can_edit, can_delete, can_approve FROM platform_user_permissions WHERE user_id = ? AND section_key = ?')
        .get(req.user.id, sectionKey) as Record<string, number> | undefined;
      if (!override) {
        next();
        return;
      }
      const field = `can_${action}`;
      if (override.can_view && override[field]) {
        next();
        return;
      }
      res.status(403).json({ error: 'Permission denied for this developer action.' });
      return;
    }
    if (req.user.role === 'admin' || req.user.role === 'platform_team') {
      const perm = db
        .prepare('SELECT can_view, can_create, can_edit, can_delete, can_approve FROM platform_user_permissions WHERE user_id = ? AND section_key = ?')
        .get(req.user.id, sectionKey) as Record<string, number> | undefined;
      const field = `can_${action}`;
      if (perm && perm.can_view && perm[field]) {
        next();
        return;
      }
      res.status(403).json({ error: `Permission denied: "${sectionKey}" (${action}) is not assigned to your Admin role.` });
      return;
    }
    res.status(403).json({ error: 'Access denied for your role' });
  };
}

export function resolveHotelId(req: Request): string | null {
  if (!req.user) return null;
  const qHotel = ((req.query.hotelId as string) || (req.headers['x-hotel-id'] as string) || '').trim();
  if (req.user.role === 'super_admin' || req.user.role === 'developer' || req.user.role === 'admin' || req.user.role === 'platform_team') {
    if (qHotel) return qHotel;
    const first = db.prepare("SELECT id FROM hotels WHERE status = 'active' ORDER BY created_at LIMIT 1").get() as
      | { id: string }
      | undefined;
    return first?.id || null;
  }
  if (req.user.role === 'owner' && qHotel) {
    const owned = db
      .prepare("SELECT id FROM hotels WHERE id = ? AND lower(owner_email) = lower(?) AND status != 'inactive'")
      .get(qHotel, req.user.email) as { id: string } | undefined;
    if (owned?.id) return owned.id;
  }
  return req.user.hotel_id;
}
