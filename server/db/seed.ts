import crypto from 'node:crypto';
import { db } from './client.ts';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordSync(password: string, storedHash: string): boolean {
  if (!storedHash || !password) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hexDigest] = parts;
    try {
      const actual = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS);
      const expected = Buffer.from(hexDigest, 'hex');
      if (actual.length !== expected.length) return false;
      return crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }
  // Legacy SHA-256 verification (auto-upgraded to scrypt on next login)
  const legacyActual = crypto.createHash('sha256').update(`gr_saas_salt_${password}`).digest('hex');
  try {
    const a = Buffer.from(legacyActual, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function verifyPassword(password: string, storedHash: string): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (!storedHash || !password) return { valid: false, needsRehash: false };
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const [, salt, hexDigest] = parts;
    const valid = await new Promise<boolean>((resolve) => {
      crypto.scrypt(password, salt, 64, SCRYPT_PARAMS, (err, derived) => {
        if (err) { resolve(false); return; }
        try {
          const expected = Buffer.from(hexDigest, 'hex');
          resolve(derived.length === expected.length && crypto.timingSafeEqual(derived, expected));
        } catch {
          resolve(false);
        }
      });
    });
    return { valid, needsRehash: false };
  }
  const valid = verifyPasswordSync(password, storedHash);
  return { valid, needsRehash: valid };
}

export function makeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Clean SaaS Bootstrap:
 * Zero fake/default hotel data. Only ensures Super Admin & Developer platform accounts
 * configured in .env exist so the platform owner can sign in and provision real hotels.
 */
export function bootstrapPlatformAccounts() {
  const saEmail = (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  const saPass = process.env.SUPERADMIN_PASSWORD || '';
  const saName = process.env.SUPERADMIN_NAME || 'Platform Super Admin';

  if (saEmail && saPass) {
    const existing = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(saEmail) as
      | { id: number; password_hash: string }
      | undefined;
    if (!existing) {
      db.prepare(
        `INSERT INTO users (email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
         VALUES (?, ?, ?, ?, 'super_admin', 'Super Admin', 'Platform Governance', NULL, 'active', 1, 'SYSTEM')`
      ).run(saEmail, hashPassword(saPass), saName, makeInitials(saName));
    } else if (!verifyPasswordSync(saPass, existing.password_hash) || !existing.password_hash.startsWith('scrypt$')) {
      db.prepare("UPDATE users SET password_hash = ?, full_name = ?, initials = ?, status = 'active' WHERE id = ?")
        .run(hashPassword(saPass), saName, makeInitials(saName), existing.id);
    }
  }

  const devEmail = (process.env.DEVELOPER_EMAIL || '').trim().toLowerCase();
  const devPass = process.env.DEVELOPER_PASSWORD || '';
  const devName = process.env.DEVELOPER_NAME || 'Platform Developer';

  if (devEmail && devPass) {
    const existingDev = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(devEmail) as
      | { id: number; password_hash: string }
      | undefined;
    if (!existingDev) {
      db.prepare(
        `INSERT INTO users (email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
         VALUES (?, ?, ?, ?, 'developer', 'System Developer', 'Engineering', NULL, 'active', 1, 'SYSTEM')`
      ).run(devEmail, hashPassword(devPass), devName, makeInitials(devName));
    } else if (!verifyPasswordSync(devPass, existingDev.password_hash) || !existingDev.password_hash.startsWith('scrypt$')) {
      db.prepare("UPDATE users SET password_hash = ?, full_name = ?, initials = ?, status = 'active' WHERE id = ?")
        .run(hashPassword(devPass), devName, makeInitials(devName), existingDev.id);
    }
  }

  // Bootstrap default n8n automation rules (no fake logs)
  const defaultRules = [
    {
      event_name: 'hotel.created',
      title: 'Hotel Onboarding Automation',
      description: 'Logs tenant creation and dispatches welcome/verification workflow',
      action_type: 'notify_and_email',
    },
    {
      event_name: 'booking.created',
      title: 'Reservation Confirmation Flow',
      description: 'Creates front-desk arrival alert and sends confirmation email when guest email is provided',
      action_type: 'notify_hotel',
    },
    {
      event_name: 'guest.checkout',
      title: 'Checkout & Turnover Trigger',
      description: 'Triggers post-checkout housekeeping audit notification and invoice delivery',
      action_type: 'notify_hotel',
    },
    {
      event_name: 'maintenance.created',
      title: 'Engineering Escalation Hook',
      description: 'Dispatches high-priority maintenance ticket alert to property channel',
      action_type: 'notify_hotel',
    },
    {
      event_name: 'platform.diagnostic_ping',
      title: 'n8n Health Check & Sync',
      description: 'Verifies HMAC-SHA256 signed webhook execution end-to-end',
      action_type: 'log_only',
    },
  ];

  const insRule = db.prepare(
    `INSERT OR IGNORE INTO automation_rules (event_name, title, description, action_type, enabled) VALUES (?, ?, ?, ?, 1)`
  );
  for (const r of defaultRules) {
    insRule.run(r.event_name, r.title, r.description, r.action_type);
  }
}

/**
 * Generates clean empty available rooms (no fake guests or fake bookings)
 * when a Super Admin creates a new Hotel Tenant with `roomCount` keys.
 */
export function provisionCleanRoomsForHotel(hotelId: string, roomCount: number) {
  const count = Math.max(0, Math.min(200, Math.round(roomCount)));
  if (count === 0) return;

  const floors: Array<'ground' | 'first' | 'second' | 'third'> = ['ground', 'first', 'second', 'third'];
  const insertRoom = db.prepare(
    `INSERT INTO rooms (hotel_id, number, floor, type, tariff, status, hk_status, max_occupancy)
     VALUES (?, ?, ?, ?, ?, 'available', 'Clean', ?)`
  );

  for (let i = 0; i < count; i++) {
    const floorIdx = Math.min(3, Math.floor(i / 25));
    const floor = floors[floorIdx];
    const numOnFloor = (i % 25) + 1;
    const roomNum = `${floorIdx + 1}${numOnFloor < 10 ? '0' : ''}${numOnFloor}`;
    const type =
      floorIdx === 3
        ? 'Presidential Suite'
        : floorIdx === 2
        ? 'Executive Club'
        : floorIdx === 1
        ? 'Royal Suite'
        : 'Deluxe Room';
    const tariff =
      type === 'Presidential Suite' ? 15000 : type === 'Executive Club' ? 6500 : type === 'Royal Suite' ? 8500 : 4500;
    const maxOcc = type === 'Presidential Suite' ? 4 : 2;
    insertRoom.run(hotelId, roomNum, floor, type, tariff, maxOcc);
  }
}
