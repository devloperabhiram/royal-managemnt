import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { db, logAudit } from '../db/client.ts';
import { syncFirebaseUserStatus } from './firebaseAdmin.ts';

export interface SubscriptionVerdict {
  status: 'ACTIVE' | 'GRACE_WARNING' | 'EXPIRED_DEACTIVATE';
  inGrace: boolean;
  autoDeactivate: boolean;
  expiresAt?: string;
  graceEndsAt?: string | null;
  hoursRemaining?: number | null;
  daysRemaining?: number | null;
  warning?: string;
  hotelStatus?: string;
  engine: 'python' | 'fallback';
}

const PY_BIN = process.env.PYTHON_BIN || 'python';
const SCRIPT_PATH = path.resolve(process.cwd(), 'engines', 'python', 'subscription_engine.py');
const SUB_CACHE_TTL_MS = 15_000;
const MAX_SUB_CACHE = 10_000;

interface CachedSubEntry {
  verdict: SubscriptionVerdict;
  cachedAt: number;
}
const subVerdictCache = new Map<string, CachedSubEntry>();

export function invalidateSubscriptionCache(hotelId?: string) {
  if (hotelId) {
    subVerdictCache.delete(hotelId);
  } else {
    subVerdictCache.clear();
  }
}

export function evaluateExpiryFast(expiresAt: string, nowIso?: string): SubscriptionVerdict {
  if (!expiresAt) {
    return { status: 'ACTIVE', inGrace: false, autoDeactivate: false, engine: 'fallback' };
  }
  const now = nowIso ? Date.parse(nowIso) : Date.now();
  const exp = Date.parse(expiresAt.endsWith('Z') ? expiresAt : `${expiresAt.replace(' ', 'T')}Z`);
  const graceEnd = exp + 24 * 60 * 60 * 1000;
  if (Number.isNaN(exp) || now <= exp) {
    return {
      status: 'ACTIVE',
      inGrace: false,
      autoDeactivate: false,
      expiresAt: Number.isNaN(exp) ? undefined : new Date(exp).toISOString(),
      graceEndsAt: Number.isNaN(exp) ? null : new Date(graceEnd).toISOString(),
      hoursRemaining: Number.isNaN(exp) ? null : Math.round(((exp - now) / 3600000) * 100) / 100,
      daysRemaining: Number.isNaN(exp) ? null : Math.max(0, Math.floor((exp - now) / 86400000)),
      engine: 'fallback',
    };
  }
  if (now <= graceEnd) {
    return {
      status: 'GRACE_WARNING',
      inGrace: true,
      autoDeactivate: false,
      expiresAt: new Date(exp).toISOString(),
      graceEndsAt: new Date(graceEnd).toISOString(),
      hoursRemaining: Math.round(((graceEnd - now) / 3600000) * 100) / 100,
      daysRemaining: 0,
      warning: 'Subscription expired! 1-day bonus grace active — renew now to avoid automatic deactivation.',
      engine: 'fallback',
    };
  }
  return {
    status: 'EXPIRED_DEACTIVATE',
    inGrace: false,
    autoDeactivate: true,
    expiresAt: new Date(exp).toISOString(),
    graceEndsAt: new Date(graceEnd).toISOString(),
    hoursRemaining: 0,
    daysRemaining: 0,
    warning: 'Subscription & 1-day grace period expired. Portal auto-deactivated.',
    engine: 'fallback',
  };
}

export function runPythonSubscriptionCheck(expiresAt: string, nowIso?: string): SubscriptionVerdict {
  try {
    const out = execFileSync(
      PY_BIN,
      [SCRIPT_PATH, JSON.stringify({ expiresAt, now: nowIso, graceDays: 1 })],
      { encoding: 'utf8', timeout: 3000 }
    );
    const parsed = JSON.parse(out.trim()) as Omit<SubscriptionVerdict, 'engine'>;
    return { ...parsed, engine: 'python' };
  } catch {
    return evaluateExpiryFast(expiresAt, nowIso);
  }
}

export function evaluateAndEnforceHotelSubscription(hotelId: string, usePythonEngine = false): SubscriptionVerdict | null {
  const now = Date.now();
  if (!usePythonEngine) {
    const cached = subVerdictCache.get(hotelId);
    if (cached && now - cached.cachedAt < SUB_CACHE_TTL_MS) {
      const expMs = cached.verdict.expiresAt ? Date.parse(cached.verdict.expiresAt) : NaN;
      const graceMs = cached.verdict.graceEndsAt ? Date.parse(cached.verdict.graceEndsAt) : NaN;
      const crossedExpiry = cached.verdict.status === 'ACTIVE' && !Number.isNaN(expMs) && now > expMs;
      const crossedGrace = cached.verdict.status === 'GRACE_WARNING' && !Number.isNaN(graceMs) && now > graceMs;
      if (!crossedExpiry && !crossedGrace) {
        return cached.verdict;
      }
    }
  }

  const hotel = db
    .prepare('SELECT id, hotel_name, status, subscription_expires_at, subscription_status FROM hotels WHERE id = ?')
    .get(hotelId) as
    | { id: string; hotel_name: string; status: string; subscription_expires_at: string; subscription_status: string }
    | undefined;
  if (!hotel) return null;

  let verdict: SubscriptionVerdict;
  if (!hotel.subscription_expires_at) {
    verdict = { status: 'ACTIVE', inGrace: false, autoDeactivate: false, hotelStatus: hotel.status, engine: 'fallback' };
  } else {
    verdict = usePythonEngine
      ? runPythonSubscriptionCheck(hotel.subscription_expires_at)
      : evaluateExpiryFast(hotel.subscription_expires_at);
    verdict.hotelStatus = hotel.status;
  }

  if (verdict.status === 'GRACE_WARNING') {
    if (hotel.subscription_status !== 'grace_warning') {
      db.prepare("UPDATE hotels SET subscription_status = 'grace_warning', grace_expires_at = ?, updated_at = datetime('now') WHERE id = ?")
        .run(verdict.graceEndsAt || '', hotel.id);
      db.prepare(
        `INSERT INTO saas_subscription_history (hotel_id, action, days_added, previous_expiry, new_expiry, performed_by, notes)
         VALUES (?, 'grace_entered', 1, ?, ?, 'SubscriptionEngine', '1-day bonus grace started automatically')`
      ).run(hotel.id, hotel.subscription_expires_at, verdict.graceEndsAt || '');
      db.prepare('INSERT INTO notifications (hotel_id, title, description, type) VALUES (?, ?, ?, ?)')
        .run(hotel.id, 'URGENT: Subscription Expired (1-Day Grace Bonus)', verdict.warning || 'Renew immediately.', 'danger');
    }
  } else if (verdict.status === 'EXPIRED_DEACTIVATE') {
    verdict.hotelStatus = 'suspended';
    if (hotel.status !== 'suspended' || hotel.subscription_status !== 'expired') {
      db.prepare("UPDATE hotels SET status = 'suspended', subscription_status = 'expired', updated_at = datetime('now') WHERE id = ?")
        .run(hotel.id);
      db.prepare(
        `INSERT INTO saas_subscription_history (hotel_id, action, days_added, previous_expiry, new_expiry, performed_by, notes)
         VALUES (?, 'auto_expired', 0, ?, ?, 'SubscriptionEngine', 'Auto-deactivated after 1-day grace period elapsed')`
      ).run(hotel.id, hotel.subscription_expires_at, verdict.graceEndsAt || '');
      logAudit(hotel.id, 'subscription', 'auto_expire', `Auto-Deactivated: ${hotel.hotel_name}`, 'Subscription and 1-day grace expired', 'Subscription Engine', 'SYSTEM');

      // Suspend tenant accounts in SQLite and Firebase best-effort
      const tenantUsers = db.prepare('SELECT id, firebase_uid, email, role FROM users WHERE hotel_id = ?').all(hotel.id) as Array<{
        id: number; firebase_uid: string | null; email: string; role: string;
      }>;
      db.prepare("UPDATE users SET session_version = COALESCE(session_version, 1) + 1 WHERE hotel_id = ?").run(hotel.id);
      for (const u of tenantUsers) {
        void syncFirebaseUserStatus({
          uid: u.firebase_uid,
          email: u.email,
          role: u.role,
          hotelId: hotel.id,
          hotelName: hotel.hotel_name,
          status: 'suspended',
        }).catch(() => {});
      }
    }
  }

  if (subVerdictCache.size >= MAX_SUB_CACHE) {
    const oldestKey = subVerdictCache.keys().next().value;
    if (oldestKey) subVerdictCache.delete(oldestKey);
  }
  subVerdictCache.set(hotelId, { verdict, cachedAt: now });

  return verdict;
}

export function sweepAllHotelSubscriptions() {
  try {
    const activeHotels = db
      .prepare("SELECT id FROM hotels WHERE status = 'active' AND subscription_expires_at != ''")
      .all() as Array<{ id: string }>;
    for (const h of activeHotels) {
      evaluateAndEnforceHotelSubscription(h.id, false);
    }
  } catch { /* ignore pre-init */ }
}
