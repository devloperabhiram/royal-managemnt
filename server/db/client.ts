import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCHEMA_SQL } from './schema.ts';

const DATA_DIR = process.env.DB_PATH_OVERRIDE
  ? path.dirname(path.resolve(process.env.DB_PATH_OVERRIDE))
  : process.env.VERCEL
    ? path.join(os.tmpdir(), 'grand_royale_pms')
    : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = process.env.DB_PATH_OVERRIDE
  ? path.resolve(process.env.DB_PATH_OVERRIDE)
  : path.join(DATA_DIR, 'grand_royale_pms.sqlite');

export let db = new DatabaseSync(DB_PATH);

function runColumnMigrations() {
  const existingCols = (tbl: 'hotels' | 'guests' | 'users' | 'reservations') => {
    const q =
      tbl === 'hotels'
        ? 'PRAGMA table_info(hotels)'
        : tbl === 'guests'
          ? 'PRAGMA table_info(guests)'
          : tbl === 'reservations'
            ? 'PRAGMA table_info(reservations)'
            : 'PRAGMA table_info(users)';
    return new Set((db.prepare(q).all() as Array<{ name: string }>).map(c => c.name));
  };

  const migrations: Array<{ table: 'hotels' | 'guests' | 'users' | 'reservations'; column: string; sql: string }> = [
    { table: 'hotels', column: 'property_type', sql: "ALTER TABLE hotels ADD COLUMN property_type TEXT NOT NULL DEFAULT 'Hotel'" },
    { table: 'hotels', column: 'description', sql: "ALTER TABLE hotels ADD COLUMN description TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'map_url', sql: "ALTER TABLE hotels ADD COLUMN map_url TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'images_json', sql: "ALTER TABLE hotels ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'" },
    { table: 'hotels', column: 'facilities_json', sql: "ALTER TABLE hotels ADD COLUMN facilities_json TEXT NOT NULL DEFAULT '[]'" },
    { table: 'hotels', column: 'amenities_json', sql: "ALTER TABLE hotels ADD COLUMN amenities_json TEXT NOT NULL DEFAULT '[]'" },
    { table: 'hotels', column: 'rules_json', sql: "ALTER TABLE hotels ADD COLUMN rules_json TEXT NOT NULL DEFAULT '[]'" },
    { table: 'hotels', column: 'policies_json', sql: "ALTER TABLE hotels ADD COLUMN policies_json TEXT NOT NULL DEFAULT '{}'" },
    { table: 'hotels', column: 'approval_status', sql: "ALTER TABLE hotels ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'Approved'" },
    { table: 'hotels', column: 'rejection_reason', sql: "ALTER TABLE hotels ADD COLUMN rejection_reason TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'trial_ends_at', sql: "ALTER TABLE hotels ADD COLUMN trial_ends_at TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'white_label_domain', sql: "ALTER TABLE hotels ADD COLUMN white_label_domain TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'white_label_logo', sql: "ALTER TABLE hotels ADD COLUMN white_label_logo TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'subscription_started_at', sql: "ALTER TABLE hotels ADD COLUMN subscription_started_at TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'subscription_expires_at', sql: "ALTER TABLE hotels ADD COLUMN subscription_expires_at TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'grace_expires_at', sql: "ALTER TABLE hotels ADD COLUMN grace_expires_at TEXT NOT NULL DEFAULT ''" },
    { table: 'hotels', column: 'subscription_status', sql: "ALTER TABLE hotels ADD COLUMN subscription_status TEXT NOT NULL DEFAULT 'active'" },
    { table: 'guests', column: 'is_blacklisted', sql: 'ALTER TABLE guests ADD COLUMN is_blacklisted INTEGER NOT NULL DEFAULT 0' },
    { table: 'guests', column: 'blacklist_reason', sql: "ALTER TABLE guests ADD COLUMN blacklist_reason TEXT NOT NULL DEFAULT ''" },
    { table: 'guests', column: 'notes', sql: "ALTER TABLE guests ADD COLUMN notes TEXT NOT NULL DEFAULT ''" },
    { table: 'guests', column: 'dob', sql: "ALTER TABLE guests ADD COLUMN dob TEXT DEFAULT ''" },
    { table: 'guests', column: 'gender', sql: "ALTER TABLE guests ADD COLUMN gender TEXT DEFAULT ''" },
    { table: 'guests', column: 'address', sql: "ALTER TABLE guests ADD COLUMN address TEXT DEFAULT ''" },
    { table: 'guests', column: 'pincode', sql: "ALTER TABLE guests ADD COLUMN pincode TEXT DEFAULT ''" },
    { table: 'guests', column: 'post_office', sql: "ALTER TABLE guests ADD COLUMN post_office TEXT DEFAULT ''" },
    { table: 'guests', column: 'district', sql: "ALTER TABLE guests ADD COLUMN district TEXT DEFAULT ''" },
    { table: 'guests', column: 'state', sql: "ALTER TABLE guests ADD COLUMN state TEXT DEFAULT ''" },
    { table: 'guests', column: 'id_verified', sql: 'ALTER TABLE guests ADD COLUMN id_verified INTEGER NOT NULL DEFAULT 0' },
    { table: 'guests', column: 'id_verification_method', sql: "ALTER TABLE guests ADD COLUMN id_verification_method TEXT NOT NULL DEFAULT ''" },
    { table: 'guests', column: 'id_verified_at', sql: "ALTER TABLE guests ADD COLUMN id_verified_at TEXT DEFAULT ''" },
    { table: 'guests', column: 'id_locked', sql: 'ALTER TABLE guests ADD COLUMN id_locked INTEGER NOT NULL DEFAULT 0' },
    { table: 'reservations', column: 'guest_dob', sql: "ALTER TABLE reservations ADD COLUMN guest_dob TEXT DEFAULT ''" },
    { table: 'reservations', column: 'guest_address', sql: "ALTER TABLE reservations ADD COLUMN guest_address TEXT DEFAULT ''" },
    { table: 'reservations', column: 'guest_pincode', sql: "ALTER TABLE reservations ADD COLUMN guest_pincode TEXT DEFAULT ''" },
    { table: 'reservations', column: 'id_verified', sql: 'ALTER TABLE reservations ADD COLUMN id_verified INTEGER NOT NULL DEFAULT 0' },
    { table: 'reservations', column: 'id_verification_method', sql: "ALTER TABLE reservations ADD COLUMN id_verification_method TEXT NOT NULL DEFAULT ''" },
    { table: 'users', column: 'phone', sql: "ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''" },
    { table: 'users', column: 'two_factor_enabled', sql: 'ALTER TABLE users ADD COLUMN two_factor_enabled INTEGER NOT NULL DEFAULT 0' },
    { table: 'users', column: 'preferred_language', sql: "ALTER TABLE users ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'English'" },
    { table: 'users', column: 'timezone', sql: "ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata'" },
    { table: 'users', column: 'session_version', sql: 'ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1' },
  ];

  const colSets = {
    hotels: existingCols('hotels'),
    guests: existingCols('guests'),
    users: existingCols('users'),
    reservations: existingCols('reservations'),
  };

  for (const m of migrations) {
    if (!colSets[m.table].has(m.column)) {
      db.exec(m.sql);
    }
  }
}

function migrateUsersRoleConstraint() {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'")
    .get() as { sql?: string } | undefined;
  if (!row?.sql || row.sql.includes("'admin'")) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    const existingCols = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map(c => c.name);
    const colList = existingCols.join(', ');
    db.exec(`
      CREATE TABLE users_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        firebase_uid TEXT UNIQUE,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        initials TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('super_admin', 'admin', 'platform_team', 'developer', 'owner', 'gm', 'manager', 'front_desk', 'housekeeping', 'pos', 'accounts', 'cleaner', 'staff')),
        role_label TEXT NOT NULL,
        department TEXT NOT NULL,
        hotel_id TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'inactive', 'pending_verification')),
        email_verified INTEGER NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        phone TEXT NOT NULL DEFAULT '',
        two_factor_enabled INTEGER NOT NULL DEFAULT 0,
        preferred_language TEXT NOT NULL DEFAULT 'English',
        timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
        FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
      );
      INSERT INTO users_migrated (${colList}) SELECT ${colList} FROM users;
      DROP TABLE users;
      ALTER TABLE users_migrated RENAME TO users;
    `);
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

const SCALE_INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)',
  'CREATE INDEX IF NOT EXISTS idx_users_hotel_status ON users(hotel_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)',
  'CREATE INDEX IF NOT EXISTS idx_hotels_status_created ON hotels(status, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_hotels_sub_exp ON hotels(status, subscription_expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_rooms_hotel_num ON rooms(hotel_id, number)',
  'CREATE INDEX IF NOT EXISTS idx_rooms_hotel_status ON rooms(hotel_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_guests_hotel_spend ON guests(hotel_id, total_spend DESC, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_guests_hotel_phone ON guests(hotel_id, phone)',
  'CREATE INDEX IF NOT EXISTS idx_guests_hotel_name ON guests(hotel_id, full_name)',
  'CREATE INDEX IF NOT EXISTS idx_guests_hotel_tier ON guests(hotel_id, loyalty_tier)',
  'CREATE INDEX IF NOT EXISTS idx_res_hotel_checkin ON reservations(hotel_id, checkin_date DESC, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_res_hotel_status ON reservations(hotel_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_res_overlap ON reservations(hotel_id, room_number, status, checkin_date, checkout_date)',
  'CREATE INDEX IF NOT EXISTS idx_res_guest ON reservations(hotel_id, guest_id)',
  'CREATE INDEX IF NOT EXISTS idx_folios_res ON folios(reservation_id)',
  'CREATE INDEX IF NOT EXISTS idx_folios_hotel_guest ON folios(hotel_id, guest_id)',
  'CREATE INDEX IF NOT EXISTS idx_folio_items_folio ON folio_items(folio_id)',
  'CREATE INDEX IF NOT EXISTS idx_tx_hotel_type ON transactions(hotel_id, tx_type)',
  'CREATE INDEX IF NOT EXISTS idx_audit_hotel_id ON audit_logs(hotel_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_notif_hotel_id ON notifications(hotel_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_sub_hist_hotel ON saas_subscription_history(hotel_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_login_hist_user ON user_login_history(user_id, id DESC)',
];

function applyHighScalePragmas() {
  const pragmas = [
    'PRAGMA journal_mode = WAL;',
    'PRAGMA synchronous = NORMAL;',
    'PRAGMA busy_timeout = 10000;',
    'PRAGMA cache_size = -64000;',
    'PRAGMA temp_store = MEMORY;',
    'PRAGMA mmap_size = 268435456;',
    'PRAGMA foreign_keys = ON;',
  ];
  for (const p of pragmas) {
    try {
      db.exec(p);
    } catch {
      /* ignore unsupported pragma in constrained FS */
    }
  }
}

function createScaleIndexes() {
  for (const idxSql of SCALE_INDEXES) {
    try {
      db.exec(idxSql);
    } catch {
      /* ignore if optional table absent */
    }
  }
}

export function initDatabase() {
  // Check if upgrading from legacy non-SaaS schema (no hotels table)
  const hasHotels = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='hotels'")
    .get();
  const hasRooms = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rooms'")
    .get();

  if (hasRooms && !hasHotels) {
    db.close();
    fs.unlinkSync(DB_PATH);
    db = new DatabaseSync(DB_PATH);
  }

  applyHighScalePragmas();
  db.exec(SCHEMA_SQL);
  runColumnMigrations();
  migrateUsersRoleConstraint();
  createScaleIndexes();
  db.prepare('INSERT OR IGNORE INTO saas_global_settings (id) VALUES (1)').run();
}

export function getHotelBusinessDate(hotelId: string): string {
  const row = db
    .prepare('SELECT business_date FROM hotels WHERE id = ?')
    .get(hotelId) as { business_date: string } | undefined;
  if (row?.business_date) return row.business_date;
  return new Date().toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function logAudit(
  hotelId: string | null,
  module: string,
  action: string,
  title: string,
  description: string,
  userName: string,
  userRole: string
) {
  db.prepare(
    `INSERT INTO audit_logs (hotel_id, module, action, title, description, user_name, user_role)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(hotelId, module, action, title, description, userName, userRole);
}

export function createNotification(
  hotelId: string | null,
  title: string,
  description: string,
  type = 'info'
) {
  db.prepare(
    `INSERT INTO notifications (hotel_id, title, description, type, is_read) VALUES (?, ?, ?, ?, 0)`
  ).run(hotelId, title, description, type);
}
