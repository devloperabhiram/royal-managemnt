import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { requireAuth, requirePlatformAccess, invalidateAuthUserCache } from '../middleware/auth.ts';
import { sendEmailViaResend, triggerN8nAutomation } from '../services/integrations.ts';
import { syncFirebaseUserStatus, syncHotelDocToFirebase, syncUserPermissionsToFirestore, hydrateAllSaasRecordsFromFirestore } from '../services/firebaseAdmin.ts';
import { evaluateAndEnforceHotelSubscription, invalidateSubscriptionCache } from '../services/subscriptionGuard.ts';

export const superadminRouter = Router();
superadminRouter.use(requireAuth);

function csvCell(v: unknown): string {
  const s = String(v ?? '').replace(/"/g, '""');
  return /[",\n\r]/.test(s) ? `"${s}"` : s;
}

// --- 01. SUPER ADMIN DASHBOARD (ZERO FAKE DATA, INDEX-BOUNDED FOR 100K+ SCALE) ---
superadminRouter.get('/dashboard', requirePlatformAccess('sa-dashboard', 'view'), async (req, res) => {
  if (process.env.VERCEL === '1') {
    await hydrateAllSaasRecordsFromFirestore();
  }
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 250)));

  const hotels = db
    .prepare(
      `WITH page_hotels AS (
         SELECT * FROM hotels ORDER BY created_at DESC LIMIT ?
       )
       SELECT ph.*,
         COALESCE(r.c, 0) as room_count,
         COALESCE(u.c, 0) as user_count,
         COALESCE(res.c, 0) as booking_count,
         COALESCE(tx.s, 0) as gtv_revenue
       FROM page_hotels ph
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM rooms GROUP BY hotel_id) r ON r.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM users GROUP BY hotel_id) u ON u.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM reservations GROUP BY hotel_id) res ON res.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, SUM(amount) as s FROM transactions WHERE tx_type = 'Receipt' GROUP BY hotel_id) tx ON tx.hotel_id = ph.id
       ORDER BY ph.created_at DESC`
    )
    .all(limit) as Array<Record<string, unknown>>;

  const hotelCounts = db
    .prepare(
      `SELECT
         COUNT(*) as totalProperties,
         COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) as activeProperties,
         COALESCE(SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END), 0) as inactiveProperties,
         COALESCE(SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END), 0) as suspendedProperties,
         COALESCE(SUM(CASE WHEN approval_status = 'Pending' THEN 1 ELSE 0 END), 0) as pendingApprovals
       FROM hotels`
    )
    .get() as {
      totalProperties: number;
      activeProperties: number;
      inactiveProperties: number;
      suspendedProperties: number;
      pendingApprovals: number;
    };

  const users = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.initials, u.role, u.role_label, u.department, u.hotel_id, h.hotel_name, u.status, u.email_verified, u.created_at
       FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id ORDER BY u.id DESC LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;

  const userCounts = db
    .prepare(
      `SELECT
         COUNT(*) as totalUsers,
         COALESCE(SUM(CASE WHEN role = 'owner' THEN 1 ELSE 0 END), 0) as totalOwners,
         COALESCE(SUM(CASE WHEN role IN ('admin', 'platform_team') THEN 1 ELSE 0 END), 0) as totalAdmins
       FROM users`
    )
    .get() as { totalUsers: number; totalOwners: number; totalAdmins: number };

  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);

  const saasRevMonth = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM saas_payments WHERE status = 'Success' AND substr(created_at,1,7) = ?").get(month) as { s: number }).s;
  const saasRevYear = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM saas_payments WHERE status = 'Success' AND substr(created_at,1,4) = ?").get(year) as { s: number }).s;
  const pendingInvoices = (db.prepare("SELECT COALESCE(SUM(total_amount),0) as s, COUNT(*) as c FROM saas_invoices WHERE status IN ('Unpaid','Overdue')").get() as { s: number; c: number });
  const totalBookings = (db.prepare('SELECT COUNT(*) as c FROM reservations').get() as { c: number }).c;
  const openTickets = (db.prepare("SELECT COUNT(*) as c FROM owner_support_tickets WHERE status != 'Resolved'").get() as { c: number }).c;
  const openIncidents = (db.prepare("SELECT COUNT(*) as c FROM saas_incidents WHERE status != 'Resolved'").get() as { c: number }).c;
  const recentAudit = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12').all();
  const settings = db.prepare('SELECT * FROM saas_global_settings WHERE id = 1').get();

  res.json({
    kpis: {
      totalProperties: hotelCounts.totalProperties,
      activeProperties: hotelCounts.activeProperties,
      inactiveProperties: hotelCounts.inactiveProperties,
      suspendedProperties: hotelCounts.suspendedProperties,
      pendingApprovals: hotelCounts.pendingApprovals,
      totalOwners: userCounts.totalOwners,
      totalAdmins: userCounts.totalAdmins,
      totalUsers: userCounts.totalUsers,
      activeSubscriptions: hotelCounts.activeProperties,
      expiredSubscriptions: Math.max(0, hotelCounts.totalProperties - hotelCounts.activeProperties),
      monthlyRevenue: saasRevMonth,
      yearlyRevenue: saasRevYear,
      pendingPaymentsAmount: pendingInvoices.s,
      pendingPaymentsCount: pendingInvoices.c,
      totalBookings,
      openTickets,
      openIncidents,
    },
    hotels,
    users,
    recentAudit,
    settings,
  });
});

// --- 02 & 03. PROPERTY LIST, APPROVAL, LIFECYCLE, TRANSFER & WHITE-LABEL ---
superadminRouter.get('/properties', requirePlatformAccess('sa-properties', 'view'), async (req, res) => {
  if (process.env.VERCEL === '1') {
    await hydrateAllSaasRecordsFromFirestore();
  }
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 250)));
  const offset = Math.max(0, Number(req.query.offset || 0));
  const hotels = db
    .prepare(
      `WITH page_hotels AS (
         SELECT * FROM hotels ORDER BY created_at DESC LIMIT ? OFFSET ?
       )
       SELECT ph.*,
         COALESCE(r.c, 0) as room_count,
         COALESCE(u.c, 0) as user_count,
         COALESCE(res.c, 0) as booking_count
       FROM page_hotels ph
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM rooms GROUP BY hotel_id) r ON r.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM users GROUP BY hotel_id) u ON u.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM reservations GROUP BY hotel_id) res ON res.hotel_id = ph.id
       ORDER BY ph.created_at DESC`
    )
    .all(limit, offset);
  const total = (db.prepare('SELECT COUNT(*) as c FROM hotels').get() as { c: number }).c;
  res.json({ hotels, total });
});

superadminRouter.get('/users', requirePlatformAccess('sa-owners', 'view'), async (req, res) => {
  if (process.env.VERCEL === '1') {
    await hydrateAllSaasRecordsFromFirestore();
  }
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 250)));
  const offset = Math.max(0, Number(req.query.offset || 0));
  const users = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.initials, u.role, u.role_label, u.department, u.hotel_id, h.hotel_name, u.status, u.email_verified, u.created_at
       FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id ORDER BY u.id DESC LIMIT ? OFFSET ?`
    )
    .all(limit, offset);
  const total = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  res.json({ users, total });
});

superadminRouter.patch('/properties/:id/lifecycle', requirePlatformAccess('sa-approvals', 'approve'), (req, res) => {
  const { id } = req.params;
  const b = req.body as Record<string, string>;
  const existing = db.prepare('SELECT * FROM hotels WHERE id = ?').get(id) as { id: string; hotel_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Property not found.' });
    return;
  }

  db.prepare(
    `UPDATE hotels SET
      approval_status = COALESCE(?, approval_status),
      rejection_reason = COALESCE(?, rejection_reason),
      verified = COALESCE(?, verified),
      status = COALESCE(?, status),
      plan = COALESCE(?, plan),
      owner_email = COALESCE(?, owner_email),
      owner_name = COALESCE(?, owner_name),
      white_label_domain = COALESCE(?, white_label_domain),
      white_label_logo = COALESCE(?, white_label_logo),
      updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    b.approval_status ?? null,
    b.rejection_reason ?? null,
    b.approval_status === 'Approved' ? 1 : b.approval_status === 'Rejected' ? 0 : null,
    b.status ?? null,
    b.plan ?? null,
    b.owner_email ?? null,
    b.owner_name ?? null,
    b.white_label_domain ?? null,
    b.white_label_logo ?? null,
    id
  );

  invalidateSubscriptionCache(id);
  invalidateAuthUserCache(undefined, id);
  const updatedHotel = db.prepare('SELECT * FROM hotels WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (updatedHotel) {
    void syncHotelDocToFirebase({
      id: String(updatedHotel.id),
      hotel_name: String(updatedHotel.hotel_name || ''),
      branch_name: String(updatedHotel.branch_name || 'Main Property'),
      owner_uid: (updatedHotel.owner_uid as string) || null,
      owner_email: String(updatedHotel.owner_email || ''),
      owner_name: String(updatedHotel.owner_name || ''),
      status: String(updatedHotel.status || 'active'),
      verified: Number(updatedHotel.verified || 0),
      total_rooms: Number(updatedHotel.total_rooms || 0),
      plan: String(updatedHotel.plan || 'Enterprise SaaS'),
    }).catch(() => {});
  }
  logAudit(id, 'superadmin', 'lifecycle', `Property Lifecycle Updated: ${existing.hotel_name}`, JSON.stringify(b), req.user!.full_name, req.user!.role_label);
  res.json({ hotel: updatedHotel });
});

// --- 05, 06 & 07. ADMIN / TEAM GRANULAR PERMISSIONS & ROLES ---
superadminRouter.get('/admin-permissions/:userId', requirePlatformAccess('sa-admins', 'view'), (req, res) => {
  const userId = Number(req.params.userId);
  const target = db.prepare('SELECT id, email, full_name, role, role_label, department, status FROM users WHERE id = ?').get(userId);
  const perms = db.prepare('SELECT * FROM platform_user_permissions WHERE user_id = ?').all(userId);
  const roles = db.prepare('SELECT * FROM saas_roles ORDER BY id DESC').all();
  res.json({ target, permissions: perms, roles });
});

superadminRouter.put('/admin-permissions/:userId', requirePlatformAccess('sa-admins', 'edit'), async (req, res) => {
  const userId = Number(req.params.userId);
  const { custom_role_name, permissions } = req.body as {
    custom_role_name?: string;
    permissions: Array<{
      section_key: string;
      can_view?: boolean;
      can_create?: boolean;
      can_edit?: boolean;
      can_delete?: boolean;
      can_approve?: boolean;
    }>;
  };
  if (!Array.isArray(permissions)) {
    res.status(400).json({ error: 'Permissions array is required.' });
    return;
  }

  db.prepare('DELETE FROM platform_user_permissions WHERE user_id = ?').run(userId);
  const ins = db.prepare(
    `INSERT INTO platform_user_permissions (user_id, section_key, custom_role_name, can_view, can_create, can_edit, can_delete, can_approve, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );
  for (const p of permissions) {
    ins.run(
      userId,
      p.section_key,
      custom_role_name || '',
      p.can_view ? 1 : 0,
      p.can_create ? 1 : 0,
      p.can_edit ? 1 : 0,
      p.can_delete ? 1 : 0,
      p.can_approve ? 1 : 0
    );
  }
  const targetUser = db.prepare('SELECT email FROM users WHERE id = ?').get(userId) as { email: string } | undefined;
  if (targetUser) {
    await syncUserPermissionsToFirestore(targetUser.email, custom_role_name || '', permissions);
  }
  invalidateAuthUserCache(userId);
  logAudit(null, 'superadmin', 'update_permissions', `Admin Permissions Saved`, `Updated ${permissions.length} rules for User #${userId}`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true, permissions: db.prepare('SELECT * FROM platform_user_permissions WHERE user_id = ?').all(userId) });
});

superadminRouter.get('/roles', requirePlatformAccess('sa-roles', 'view'), (_req, res) => {
  res.json({ roles: db.prepare('SELECT * FROM saas_roles ORDER BY id DESC').all() });
});

superadminRouter.post('/roles', requirePlatformAccess('sa-roles', 'create'), (req, res) => {
  const { name, description, permissions } = req.body as { name?: string; description?: string; permissions?: unknown };
  if (!name?.trim()) {
    res.status(400).json({ error: 'Role name is required.' });
    return;
  }
  const ins = db.prepare('INSERT INTO saas_roles (name, description, permissions_json) VALUES (?, ?, ?)').run(
    name.trim(),
    description || '',
    JSON.stringify(permissions || {})
  );
  res.status(201).json({ role: db.prepare('SELECT * FROM saas_roles WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.delete('/roles/:id', requirePlatformAccess('sa-roles', 'delete'), (req, res) => {
  db.prepare('DELETE FROM saas_roles WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// --- 08, 09, 10 & 11. SUBSCRIPTION PLANS, INVOICES & PAYMENTS ---
superadminRouter.get('/plans', requirePlatformAccess('sa-plans', 'view'), (_req, res) => {
  res.json({ plans: db.prepare('SELECT * FROM saas_subscription_plans ORDER BY monthly_price ASC').all() });
});

superadminRouter.post('/plans', requirePlatformAccess('sa-plans', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number | string[]>;
  if (!String(b.name || '').trim()) {
    res.status(400).json({ error: 'Plan name is required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO saas_subscription_plans (name, tier, monthly_price, yearly_price, max_properties, max_rooms, max_staff, trial_days, grace_days, features_json, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    String(b.name).trim(),
    String(b.tier || 'Standard'),
    Number(b.monthly_price || 0),
    Number(b.yearly_price || 0),
    Number(b.max_properties || 1),
    Number(b.max_rooms || 50),
    Number(b.max_staff || 25),
    Number(b.trial_days || 14),
    Number(b.grace_days || 7),
    JSON.stringify(Array.isArray(b.features) ? b.features : [])
  );
  res.status(201).json({ plan: db.prepare('SELECT * FROM saas_subscription_plans WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.delete('/plans/:id', requirePlatformAccess('sa-plans', 'delete'), (req, res) => {
  db.prepare('DELETE FROM saas_subscription_plans WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

superadminRouter.get('/billing', requirePlatformAccess('sa-billing', 'view'), (_req, res) => {
  const invoices = db.prepare('SELECT * FROM saas_invoices ORDER BY created_at DESC').all();
  const payments = db.prepare('SELECT * FROM saas_payments ORDER BY created_at DESC').all();
  res.json({ invoices, payments });
});

superadminRouter.post('/invoices', requirePlatformAccess('sa-billing', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.owner_email || '').trim()) {
    res.status(400).json({ error: 'Owner email is required.' });
    return;
  }
  const amt = Number(b.amount || 0);
  const tax = Math.round(amt * (Number(b.gst_rate ?? 18) / 100));
  const total = amt + tax;
  const id = `SINV-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO saas_invoices (id, hotel_id, hotel_name, owner_email, plan_name, amount, tax_amount, total_amount, status, due_date, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    b.hotel_id ? String(b.hotel_id) : null,
    String(b.hotel_name || ''),
    String(b.owner_email).trim(),
    String(b.plan_name || 'Enterprise SaaS'),
    amt,
    tax,
    total,
    String(b.status || 'Unpaid'),
    String(b.due_date || new Date().toISOString().slice(0, 10)),
    String(b.notes || '')
  );
  res.status(201).json({ invoice: db.prepare('SELECT * FROM saas_invoices WHERE id = ?').get(id) });
});

superadminRouter.post('/invoices/:id/pay', requirePlatformAccess('sa-billing', 'edit'), (req, res) => {
  const inv = db.prepare('SELECT * FROM saas_invoices WHERE id = ?').get(req.params.id) as
    | { id: string; hotel_id: string | null; owner_email: string; total_amount: number }
    | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Invoice not found.' });
    return;
  }
  const method = String((req.body as { method?: string })?.method || 'UPI');
  const payId = `SPAY-${Date.now().toString(36).toUpperCase()}`;
  db.prepare("UPDATE saas_invoices SET status = 'Paid', paid_at = datetime('now') WHERE id = ?").run(inv.id);
  db.prepare(
    `INSERT INTO saas_payments (id, invoice_id, hotel_id, owner_email, amount, method, gateway_ref, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Success')`
  ).run(payId, inv.id, inv.hotel_id, inv.owner_email, inv.total_amount, method, payId);
  res.json({ ok: true });
});

// --- 12 & 13. GLOBAL BOOKINGS & CUSTOMERS OVERVIEW ---
superadminRouter.get('/bookings-customers', requirePlatformAccess('sa-bookings', 'view'), (_req, res) => {
  const bookings = db
    .prepare(
      `SELECT r.*, h.hotel_name, h.property_type
       FROM reservations r LEFT JOIN hotels h ON h.id = r.hotel_id
       ORDER BY r.created_at DESC LIMIT 100`
    )
    .all();
  const customers = db
    .prepare(
      `SELECT g.*, h.hotel_name
       FROM guests g LEFT JOIN hotels h ON h.id = g.hotel_id
       ORDER BY g.id DESC LIMIT 100`
    )
    .all();
  res.json({ bookings, customers });
});

// --- 15, 16 & 17. ANNOUNCEMENTS, NOTIFICATIONS & SUPPORT HELPDESK ---
superadminRouter.get('/comms-support', requirePlatformAccess('sa-comms', 'view'), (_req, res) => {
  const announcements = db.prepare('SELECT * FROM saas_announcements ORDER BY id DESC').all();
  const tickets = db
    .prepare(
      `SELECT t.*, h.hotel_name
       FROM owner_support_tickets t LEFT JOIN hotels h ON h.id = t.hotel_id
       ORDER BY t.created_at DESC`
    )
    .all();
  res.json({ announcements, tickets });
});

superadminRouter.post('/announcements', requirePlatformAccess('sa-comms', 'create'), async (req, res) => {
  const b = req.body as Record<string, string | boolean>;
  if (!String(b.title || '').trim() || !String(b.message || '').trim()) {
    res.status(400).json({ error: 'Title and message are required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO saas_announcements (title, category, audience, message, scheduled_at, status, created_by)
     VALUES (?, ?, ?, ?, ?, 'Published', ?)`
  ).run(
    String(b.title).trim(),
    String(b.category || 'Platform Update'),
    String(b.audience || 'All Owners'),
    String(b.message).trim(),
    String(b.scheduled_at || ''),
    req.user!.full_name
  );

  // Also broadcast in-app notification to active hotels
  const hotels = db.prepare("SELECT id, owner_email FROM hotels WHERE status = 'active'").all() as Array<{ id: string; owner_email: string }>;
  const insNotif = db.prepare('INSERT INTO notifications (hotel_id, title, description, type) VALUES (?, ?, ?, ?)');
  for (const h of hotels) {
    insNotif.run(h.id, String(b.title).trim(), String(b.message).trim(), 'info');
  }
  if (b.sendEmail) {
    for (const h of hotels.slice(0, 20)) {
      await sendEmailViaResend({ to: h.owner_email, subject: String(b.title).trim(), html: `<p>${String(b.message)}</p>` });
    }
  }
  await triggerN8nAutomation('platform.announcement', { title: b.title, audience: b.audience });
  res.status(201).json({ announcement: db.prepare('SELECT * FROM saas_announcements WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/support-tickets/:id/reply', requirePlatformAccess('sa-support', 'edit'), (req, res) => {
  const existing = db.prepare('SELECT * FROM owner_support_tickets WHERE id = ?').get(req.params.id) as
    | { id: string; replies_json: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  const { message, status } = req.body as { message?: string; status?: string };
  const replies = JSON.parse(existing.replies_json || '[]') as Array<{ sender: string; message: string; at: string }>;
  if (message?.trim()) {
    replies.push({ sender: `${req.user!.full_name} (Platform Support)`, message: message.trim(), at: new Date().toISOString() });
  }
  db.prepare('UPDATE owner_support_tickets SET replies_json = ?, status = COALESCE(?, status) WHERE id = ?')
    .run(JSON.stringify(replies), status ?? null, req.params.id);
  res.json({ ticket: db.prepare('SELECT * FROM owner_support_tickets WHERE id = ?').get(req.params.id) });
});

// --- 14, 19, 22, 23, 24 & 27. GLOBAL SETTINGS, CMS, FEATURE FLAGS, DOMAINS ---
superadminRouter.get('/platform-config', requirePlatformAccess('sa-cms', 'view'), (_req, res) => {
  const settings = db.prepare('SELECT * FROM saas_global_settings WHERE id = 1').get();
  const cms = db.prepare('SELECT * FROM saas_cms_pages ORDER BY updated_at DESC').all();
  const flags = db.prepare('SELECT * FROM saas_feature_flags ORDER BY flag_key').all();
  const domains = db.prepare('SELECT * FROM saas_domains ORDER BY id DESC').all();
  res.json({ settings, cms, flags, domains });
});

superadminRouter.put('/global-settings', requirePlatformAccess('sa-security', 'edit'), (req, res) => {
  const b = req.body as Record<string, string | number | boolean>;
  db.prepare(
    `UPDATE saas_global_settings SET
      platform_name = COALESCE(?, platform_name),
      tagline = COALESCE(?, tagline),
      default_language = COALESCE(?, default_language),
      default_currency = COALESCE(?, default_currency),
      timezone = COALESCE(?, timezone),
      country = COALESCE(?, country),
      maintenance_mode = COALESCE(?, maintenance_mode),
      maintenance_message = COALESCE(?, maintenance_message),
      registration_enabled = COALESCE(?, registration_enabled),
      booking_enabled = COALESCE(?, booking_enabled),
      two_factor_required = COALESCE(?, two_factor_required),
      password_min_length = COALESCE(?, password_min_length),
      max_login_attempts = COALESCE(?, max_login_attempts),
      ip_allowlist = COALESCE(?, ip_allowlist),
      gst_rate = COALESCE(?, gst_rate),
      retention_days = COALESCE(?, retention_days),
      updated_at = datetime('now')
     WHERE id = 1`
  ).run(
    (b.platform_name as string) ?? null,
    (b.tagline as string) ?? null,
    (b.default_language as string) ?? null,
    (b.default_currency as string) ?? null,
    (b.timezone as string) ?? null,
    (b.country as string) ?? null,
    b.maintenance_mode === undefined ? null : b.maintenance_mode ? 1 : 0,
    (b.maintenance_message as string) ?? null,
    b.registration_enabled === undefined ? null : b.registration_enabled ? 1 : 0,
    b.booking_enabled === undefined ? null : b.booking_enabled ? 1 : 0,
    b.two_factor_required === undefined ? null : b.two_factor_required ? 1 : 0,
    b.password_min_length !== undefined ? Number(b.password_min_length) : null,
    b.max_login_attempts !== undefined ? Number(b.max_login_attempts) : null,
    (b.ip_allowlist as string) ?? null,
    b.gst_rate !== undefined ? Number(b.gst_rate) : null,
    b.retention_days !== undefined ? Number(b.retention_days) : null
  );
  if (b.maintenance_mode !== undefined) {
    db.prepare('INSERT INTO saas_maintenance_history (maintenance_mode, message, scheduled_window, changed_by) VALUES (?, ?, ?, ?)')
      .run(b.maintenance_mode ? 1 : 0, String(b.maintenance_message || ''), String(b.scheduled_window || 'Immediate'), req.user!.full_name);
  }
  logAudit(null, 'superadmin', 'global_settings', 'Platform Configuration Updated', 'Updated global platform, maintenance or security policies', req.user!.full_name, req.user!.role_label);
  res.json({ settings: db.prepare('SELECT * FROM saas_global_settings WHERE id = 1').get() });
});

superadminRouter.post('/cms', requirePlatformAccess('sa-cms', 'create'), (req, res) => {
  const b = req.body as Record<string, string | boolean>;
  const slug = String(b.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (!slug || !String(b.title || '').trim()) {
    res.status(400).json({ error: 'Slug and title are required.' });
    return;
  }
  db.prepare(
    `INSERT INTO saas_cms_pages (slug, title, category, content, seo_title, seo_desc, published, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(slug) DO UPDATE SET
       title = excluded.title, category = excluded.category, content = excluded.content,
       seo_title = excluded.seo_title, seo_desc = excluded.seo_desc, published = excluded.published, updated_at = datetime('now')`
  ).run(slug, String(b.title).trim(), String(b.category || 'Legal & Policy'), String(b.content || ''), String(b.seo_title || ''), String(b.seo_desc || ''), b.published === false ? 0 : 1);
  res.status(201).json({ page: db.prepare('SELECT * FROM saas_cms_pages WHERE slug = ?').get(slug) });
});

superadminRouter.post('/feature-flags', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number | boolean>;
  const key = String(b.flag_key || '').trim();
  if (!key || !String(b.title || '').trim()) {
    res.status(400).json({ error: 'Flag key and title are required.' });
    return;
  }
  db.prepare(
    `INSERT INTO saas_feature_flags (flag_key, title, module_scope, enabled, rollout_pct, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(flag_key) DO UPDATE SET
       title = excluded.title, module_scope = excluded.module_scope, enabled = excluded.enabled, rollout_pct = excluded.rollout_pct, updated_at = datetime('now')`
  ).run(key, String(b.title).trim(), String(b.module_scope || 'Global'), b.enabled === false ? 0 : 1, Number(b.rollout_pct ?? 100));
  res.status(201).json({ flag: db.prepare('SELECT * FROM saas_feature_flags WHERE flag_key = ?').get(key) });
});

// --- 26-40 EXTRA ENTERPRISE MODULES (LEADS, REFERRALS, INCIDENTS, DOMAINS, ROADMAP, RISK, CHAINS) ---
superadminRouter.get('/extra-overview', requirePlatformAccess('sa-extra', 'view'), (_req, res) => {
  res.json({
    leads: db.prepare('SELECT * FROM saas_leads ORDER BY id DESC').all(),
    referrals: db.prepare('SELECT * FROM saas_referrals ORDER BY id DESC').all(),
    incidents: db.prepare('SELECT * FROM saas_incidents ORDER BY created_at DESC').all(),
    domains: db.prepare('SELECT * FROM saas_domains ORDER BY id DESC').all(),
    roadmap: db.prepare('SELECT * FROM saas_roadmap_items ORDER BY votes DESC, id DESC').all(),
    riskCases: db.prepare('SELECT * FROM saas_risk_cases ORDER BY id DESC').all(),
    chains: db.prepare('SELECT * FROM saas_property_chains ORDER BY id DESC').all(),
  });
});

superadminRouter.post('/leads', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.contact_name || '').trim()) { res.status(400).json({ error: 'Contact name required.' }); return; }
  const ins = db.prepare('INSERT INTO saas_leads (contact_name, email, phone, property_name, stage, assigned_to, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(b.contact_name.trim(), b.email || '', b.phone || '', b.property_name || '', b.stage || 'New Lead', b.assigned_to || '', b.notes || '');
  res.status(201).json({ lead: db.prepare('SELECT * FROM saas_leads WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/referrals', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.code || '').trim() || !String(b.affiliate_name || '').trim()) { res.status(400).json({ error: 'Code and affiliate name required.' }); return; }
  const ins = db.prepare('INSERT INTO saas_referrals (code, affiliate_name, affiliate_email, commission_pct, status) VALUES (?, ?, ?, ?, ?)')
    .run(String(b.code).trim().toUpperCase(), String(b.affiliate_name).trim(), String(b.affiliate_email || ''), Number(b.commission_pct || 10), 'Approved');
  res.status(201).json({ referral: db.prepare('SELECT * FROM saas_referrals WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/incidents', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.title || '').trim()) { res.status(400).json({ error: 'Incident title required.' }); return; }
  const id = `INC-${Date.now().toString(36).toUpperCase()}`;
  db.prepare('INSERT INTO saas_incidents (id, title, severity, service_name, scope, status, summary, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, b.title.trim(), b.severity || 'Medium', b.service_name || 'Platform Core', b.scope || 'Platform', 'Open', b.summary || '', req.user!.full_name);
  res.status(201).json({ incident: db.prepare('SELECT * FROM saas_incidents WHERE id = ?').get(id) });
});

superadminRouter.patch('/incidents/:id', requirePlatformAccess('sa-extra', 'edit'), (req, res) => {
  const { status, rca_notes } = req.body as { status?: string; rca_notes?: string };
  db.prepare("UPDATE saas_incidents SET status = COALESCE(?, status), rca_notes = COALESCE(?, rca_notes), resolved_at = CASE WHEN ? = 'Resolved' THEN datetime('now') ELSE resolved_at END WHERE id = ?")
    .run(status ?? null, rca_notes ?? null, status ?? null, req.params.id);
  res.json({ incident: db.prepare('SELECT * FROM saas_incidents WHERE id = ?').get(req.params.id) });
});

superadminRouter.post('/domains', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.domain_name || '').trim()) { res.status(400).json({ error: 'Domain name required.' }); return; }
  const ins = db.prepare('INSERT INTO saas_domains (hotel_id, domain_name, dns_status, ssl_status, expiry_date) VALUES (?, ?, ?, ?, ?)')
    .run(b.hotel_id || null, b.domain_name.trim(), b.dns_status || 'Verified', b.ssl_status || 'Active TLS', b.expiry_date || '');
  res.status(201).json({ domain: db.prepare('SELECT * FROM saas_domains WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/roadmap', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.title || '').trim()) { res.status(400).json({ error: 'Feature title required.' }); return; }
  const ins = db.prepare('INSERT INTO saas_roadmap_items (title, category, priority, status, notes) VALUES (?, ?, ?, ?, ?)')
    .run(b.title.trim(), b.category || 'Feature Request', b.priority || 'Medium', b.status || 'Planned', b.notes || '');
  res.status(201).json({ item: db.prepare('SELECT * FROM saas_roadmap_items WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/risk-cases', requirePlatformAccess('sa-security', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.user_email || '').trim() || !String(b.description || '').trim()) { res.status(400).json({ error: 'Email and description required.' }); return; }
  const ins = db.prepare('INSERT INTO saas_risk_cases (user_email, risk_type, severity, description, status) VALUES (?, ?, ?, ?, ?)')
    .run(b.user_email.trim(), b.risk_type || 'Suspicious Activity', b.severity || 'Medium', b.description.trim(), 'Open');
  res.status(201).json({ riskCase: db.prepare('SELECT * FROM saas_risk_cases WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/chains', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.chain_name || '').trim()) { res.status(400).json({ error: 'Chain name required.' }); return; }
  const ins = db.prepare('INSERT INTO saas_property_chains (chain_name, headquarters, owner_email) VALUES (?, ?, ?)')
    .run(b.chain_name.trim(), b.headquarters || '', b.owner_email || '');
  res.status(201).json({ chain: db.prepare('SELECT * FROM saas_property_chains WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

// --- 20 & 21. GLOBAL AUDIT, LOGIN HISTORY & CSV REPORTS ---
superadminRouter.get('/audit-logs', requirePlatformAccess('sa-security', 'view'), (_req, res) => {
  const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150').all();
  const loginHistory = db.prepare('SELECT * FROM user_login_history ORDER BY id DESC LIMIT 80').all();
  res.json({ auditLogs, loginHistory });
});

superadminRouter.get('/export/:dataset', requirePlatformAccess('sa-reports', 'view'), (req, res) => {
  const ds = req.params.dataset;
  let rows: Array<Record<string, unknown>> = [];
  if (ds === 'properties') rows = db.prepare('SELECT id, hotel_name, branch_name, property_type, owner_name, owner_email, total_rooms, plan, status, approval_status, created_at FROM hotels').all() as Array<Record<string, unknown>>;
  else if (ds === 'users') rows = db.prepare('SELECT id, email, full_name, role, role_label, department, hotel_id, status, email_verified, created_at FROM users').all() as Array<Record<string, unknown>>;
  else if (ds === 'invoices') rows = db.prepare('SELECT * FROM saas_invoices ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  else if (ds === 'audit') rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  else {
    res.status(400).json({ error: 'Unknown dataset.' });
    return;
  }
  const headers = rows.length ? Object.keys(rows[0]) : ['empty'];
  const csv = [headers.map(csvCell).join(','), ...rows.map(r => headers.map(h => csvCell(r[h])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="platform-${ds}.csv"`);
  res.send(csv);
});

// --- CREDIT NOTES, REFUNDS & REVENUE BREAKDOWN ---
superadminRouter.get('/financial-controls', requirePlatformAccess('sa-billing', 'view'), (_req, res) => {
  const creditNotes = db.prepare('SELECT * FROM saas_credit_notes ORDER BY created_at DESC').all();
  const byPlan = db.prepare('SELECT plan_name, COUNT(*) as count, COALESCE(SUM(total_amount),0) as total FROM saas_invoices GROUP BY plan_name').all();
  const byProperty = db.prepare('SELECT hotel_name, COUNT(*) as count, COALESCE(SUM(total_amount),0) as total FROM saas_invoices GROUP BY hotel_name').all();
  const refundedTotal = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM saas_payments WHERE status = 'Refunded'").get() as { s: number }).s;
  const taxTotal = (db.prepare("SELECT COALESCE(SUM(tax_amount),0) as s FROM saas_invoices WHERE status = 'Paid'").get() as { s: number }).s;
  res.json({ creditNotes, byPlan, byProperty, refundedTotal, taxTotal });
});

superadminRouter.post('/credit-notes', requirePlatformAccess('sa-billing', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.invoice_id || '').trim() || !String(b.owner_email || '').trim()) {
    res.status(400).json({ error: 'Invoice ID and owner email required.' });
    return;
  }
  const id = `CN-${Date.now().toString(36).toUpperCase()}`;
  db.prepare('INSERT INTO saas_credit_notes (id, invoice_id, owner_email, amount, reason, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, String(b.invoice_id).trim(), String(b.owner_email).trim(), Number(b.amount || 0), String(b.reason || 'Billing Adjustment'), 'Issued');
  res.status(201).json({ creditNote: db.prepare('SELECT * FROM saas_credit_notes WHERE id = ?').get(id) });
});

superadminRouter.post('/payments/:id/refund', requirePlatformAccess('sa-billing', 'approve'), (req, res) => {
  const pay = db.prepare('SELECT * FROM saas_payments WHERE id = ?').get(req.params.id) as { id: string; invoice_id: string | null } | undefined;
  if (!pay) { res.status(404).json({ error: 'Payment not found.' }); return; }
  db.prepare("UPDATE saas_payments SET status = 'Refunded' WHERE id = ?").run(pay.id);
  if (pay.invoice_id) db.prepare("UPDATE saas_invoices SET status = 'Refunded' WHERE id = ?").run(pay.invoice_id);
  logAudit(null, 'billing', 'refund', `Payment Refunded: ${pay.id}`, 'Processed SaaS refund', req.user!.full_name, req.user!.role_label);
  res.json({ ok: true });
});

// --- USAGE QUOTAS, CUSTOMER SUCCESS, GLOBAL OFFERS, PRIVACY QUEUE, FORCE LOGOUT ---
superadminRouter.get('/quotas-success', requirePlatformAccess('sa-extra', 'view'), (_req, res) => {
  const hotels = db
    .prepare(
      `SELECT h.id, h.hotel_name, h.owner_email, h.plan, h.status, h.trial_ends_at,
        (SELECT COUNT(*) FROM rooms r WHERE r.hotel_id = h.id) as rooms_used,
        (SELECT COUNT(*) FROM users u WHERE u.hotel_id = h.id) as users_used,
        (SELECT COUNT(*) FROM reservations res WHERE res.hotel_id = h.id) as bookings_count,
        (SELECT COUNT(*) FROM owner_support_tickets t WHERE t.hotel_id = h.id AND t.status != 'Resolved') as open_tickets,
        q.max_users, q.max_rooms, q.max_api_requests_mo, q.max_storage_mb, q.api_requests_used
       FROM hotels h LEFT JOIN saas_tenant_quotas q ON q.hotel_id = h.id ORDER BY h.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const scored = hotels.map(h => {
    const rooms = Number(h.rooms_used || 0);
    const bookings = Number(h.bookings_count || 0);
    const tickets = Number(h.open_tickets || 0);
    let score = 70;
    if (rooms > 0) score += 15;
    if (bookings > 0) score += 15;
    score -= Math.min(35, tickets * 10);
    if (h.status !== 'active') score -= 30;
    return { ...h, health_score: Math.max(0, Math.min(100, score)) };
  });

  const privacyRequests = db.prepare('SELECT * FROM saas_privacy_requests ORDER BY created_at DESC').all();
  const globalOffers = db.prepare('SELECT * FROM saas_global_offers ORDER BY id DESC').all();
  const maintenanceHistory = db.prepare('SELECT * FROM saas_maintenance_history ORDER BY id DESC LIMIT 20').all();
  res.json({ quotas: scored, privacyRequests, globalOffers, maintenanceHistory });
});

superadminRouter.put('/quotas/:hotelId', requirePlatformAccess('sa-extra', 'edit'), (req, res) => {
  const { max_users, max_rooms, max_api_requests_mo, max_storage_mb } = req.body as Record<string, number>;
  db.prepare(
    `INSERT INTO saas_tenant_quotas (hotel_id, max_users, max_rooms, max_api_requests_mo, max_storage_mb, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(hotel_id) DO UPDATE SET
       max_users = excluded.max_users, max_rooms = excluded.max_rooms,
       max_api_requests_mo = excluded.max_api_requests_mo, max_storage_mb = excluded.max_storage_mb, updated_at = datetime('now')`
  ).run(req.params.hotelId, Number(max_users || 25), Number(max_rooms || 100), Number(max_api_requests_mo || 50000), Number(max_storage_mb || 1024));
  res.json({ ok: true });
});

superadminRouter.post('/global-offers', requirePlatformAccess('sa-extra', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.code || '').trim() || !String(b.title || '').trim()) {
    res.status(400).json({ error: 'Code and title required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO saas_global_offers (code, title, discount_type, discount_value, applicable_plan, usage_limit, valid_from, valid_to)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    String(b.code).trim().toUpperCase(),
    String(b.title).trim(),
    String(b.discount_type || 'Percentage'),
    Number(b.discount_value || 0),
    String(b.applicable_plan || 'All Plans'),
    Number(b.usage_limit || 100),
    String(b.valid_from || ''),
    String(b.valid_to || '')
  );
  res.status(201).json({ offer: db.prepare('SELECT * FROM saas_global_offers WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

superadminRouter.post('/privacy-requests', requirePlatformAccess('sa-security', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.user_email || '').trim()) { res.status(400).json({ error: 'User email required.' }); return; }
  const id = `PRV-${Date.now().toString(36).toUpperCase()}`;
  db.prepare('INSERT INTO saas_privacy_requests (id, hotel_id, user_email, request_type, reason, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, b.hotel_id || null, b.user_email.trim(), b.request_type || 'Data Export', b.reason || '', 'Pending');
  res.status(201).json({ request: db.prepare('SELECT * FROM saas_privacy_requests WHERE id = ?').get(id) });
});

superadminRouter.patch('/privacy-requests/:id', requirePlatformAccess('sa-security', 'approve'), (req, res) => {
  const { status } = req.body as { status?: string };
  db.prepare("UPDATE saas_privacy_requests SET status = COALESCE(?, status), reviewed_by = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status ?? null, req.user!.full_name, req.params.id);
  res.json({ request: db.prepare('SELECT * FROM saas_privacy_requests WHERE id = ?').get(req.params.id) });
});

superadminRouter.post('/users/:id/force-logout', requirePlatformAccess('sa-security', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) { res.status(400).json({ error: 'Cannot force-logout your own active session.' }); return; }
  db.prepare("UPDATE users SET session_version = COALESCE(session_version, 1) + 1, updated_at = datetime('now') WHERE id = ?").run(id);
  invalidateAuthUserCache(id);
  logAudit(null, 'security', 'force_logout', `Session Revoked for User #${id}`, 'Incremented session_version', req.user!.full_name, req.user!.role_label);
  res.json({ ok: true });
});

superadminRouter.patch('/risk-cases/:id', requirePlatformAccess('sa-security', 'edit'), (req, res) => {
  const { status, action_taken } = req.body as { status?: string; action_taken?: string };
  db.prepare('UPDATE saas_risk_cases SET status = COALESCE(?, status), action_taken = COALESCE(?, action_taken) WHERE id = ?')
    .run(status ?? null, action_taken ?? null, Number(req.params.id));
  res.json({ ok: true });
});

// --- SUBSCRIPTION EXPIRY, 1-DAY GRACE ENGINE, EXTEND & REACTIVATE WITH DURATION + HISTORY ---
superadminRouter.get('/properties/:id/subscription-history', requirePlatformAccess('sa-properties', 'view'), (req, res) => {
  const hotel = db.prepare('SELECT id, hotel_name, status, subscription_started_at, subscription_expires_at, grace_expires_at, subscription_status FROM hotels WHERE id = ?')
    .get(req.params.id);
  const verdict = evaluateAndEnforceHotelSubscription(req.params.id);
  const history = db.prepare('SELECT * FROM saas_subscription_history WHERE hotel_id = ? ORDER BY id DESC').all(req.params.id);
  res.json({ hotel, verdict, history });
});

superadminRouter.post('/properties/:id/subscription-update', requirePlatformAccess('sa-properties', 'edit'), async (req, res) => {
  const hotel = db
    .prepare('SELECT id, hotel_name, status, subscription_expires_at, subscription_status FROM hotels WHERE id = ?')
    .get(req.params.id) as
    | { id: string; hotel_name: string; status: string; subscription_expires_at: string; subscription_status: string }
    | undefined;
  if (!hotel) {
    res.status(404).json({ error: 'Property not found.' });
    return;
  }

  const { action, duration_days, custom_expires_at, notes } = req.body as {
    action?: 'extend' | 'reactivate';
    duration_days?: number;
    custom_expires_at?: string;
    notes?: string;
  };

  const nowMs = Date.now();
  const prevExpMs = hotel.subscription_expires_at ? Date.parse(hotel.subscription_expires_at) : 0;
  let newExpIso = '';
  let daysAdded = Math.max(1, Number(duration_days || 30));

  if (custom_expires_at && !Number.isNaN(Date.parse(custom_expires_at))) {
    const customMs = Date.parse(custom_expires_at);
    newExpIso = new Date(customMs).toISOString();
    daysAdded = Math.max(1, Math.round((customMs - Math.max(nowMs, prevExpMs)) / 86400_000));
  } else {
    const baseMs = action === 'extend' && prevExpMs > nowMs ? prevExpMs : nowMs;
    newExpIso = new Date(baseMs + daysAdded * 86400_000).toISOString();
  }

  db.prepare(
    `UPDATE hotels SET
      status = 'active',
      subscription_status = 'active',
      grace_expires_at = '',
      subscription_started_at = CASE WHEN subscription_started_at = '' THEN datetime('now') ELSE subscription_started_at END,
      subscription_expires_at = ?,
      updated_at = datetime('now')
     WHERE id = ?`
  ).run(newExpIso, hotel.id);

  // Reactivate suspended tenant accounts & Firebase status
  db.prepare("UPDATE users SET status = 'active' WHERE hotel_id = ?").run(hotel.id);
  invalidateSubscriptionCache(hotel.id);
  invalidateAuthUserCache(undefined, hotel.id);
  const tenantUsers = db.prepare('SELECT firebase_uid, email, role FROM users WHERE hotel_id = ?').all(hotel.id) as Array<{
    firebase_uid: string | null; email: string; role: string;
  }>;
  for (const u of tenantUsers) {
    void syncFirebaseUserStatus({
      uid: u.firebase_uid,
      email: u.email,
      role: u.role,
      hotelId: hotel.id,
      hotelName: hotel.hotel_name,
      status: 'active',
    }).catch(() => {});
  }

  const actName = action === 'reactivate' ? 'reactivated' : 'extended';
  db.prepare(
    `INSERT INTO saas_subscription_history (hotel_id, action, days_added, previous_expiry, new_expiry, performed_by, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hotel.id,
    actName,
    daysAdded,
    hotel.subscription_expires_at || '',
    newExpIso,
    req.user!.email,
    notes || `${actName === 'reactivated' ? 'Reactivated' : 'Extended'} for ${daysAdded} days`
  );

  db.prepare('INSERT INTO notifications (hotel_id, title, description, type) VALUES (?, ?, ?, ?)')
    .run(hotel.id, 'Subscription Updated', `Active until ${newExpIso.slice(0, 10)} (${daysAdded} days)`, 'success');
  logAudit(hotel.id, 'subscription', actName, `Subscription ${actName}: ${hotel.hotel_name}`, `New expiry: ${newExpIso}`, req.user!.full_name, req.user!.role_label);

  res.json({
    ok: true,
    hotel: db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotel.id),
    history: db.prepare('SELECT * FROM saas_subscription_history WHERE hotel_id = ? ORDER BY id DESC').all(hotel.id),
  });
});
