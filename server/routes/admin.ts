import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { requireAuth, requireRoles, resolveHotelId } from '../middleware/auth.ts';
import { syncHotelDocToFirebase } from '../services/firebaseAdmin.ts';

export const adminRouter = Router();
adminRouter.use(requireAuth);

adminRouter.get('/staff', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ staff: [] }); return; }
  const staff = db.prepare('SELECT * FROM staff WHERE hotel_id = ? ORDER BY department, id').all(hotelId);
  res.json({ staff });
});

adminRouter.post('/staff', requireRoles('owner', 'gm', 'manager', 'accounts'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { full_name, department, role_title, phone, zone, shift_slot, salary_monthly } = req.body as Record<string, string | number>;
  if (!full_name || !department || !role_title || !phone) {
    res.status(400).json({ error: 'Name, department, role title, and phone are required' });
    return;
  }
  const empCode = `EMP-${Date.now().toString(36).toUpperCase().slice(-4)}`;
  const ins = db
    .prepare(
      `INSERT INTO staff (hotel_id, emp_code, full_name, department, role_title, phone, zone, shift_slot, salary_monthly, status, today_attendance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', 'Present')`
    )
    .run(hotelId, empCode, String(full_name).trim(), String(department), String(role_title), String(phone), String(zone || 'Property'), String(shift_slot || 'Morning (07:00-15:30)'), Number(salary_monthly || 0));
  const member = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(ins.lastInsertRowid));
  logAudit(hotelId, 'staff', 'create', `Staff Added: ${full_name}`, `${role_title} (${department})`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ member });
});

adminRouter.patch('/staff/:id/attendance', requireRoles('owner', 'gm', 'manager', 'accounts'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { today_attendance, shift_slot } = req.body as { today_attendance?: string; shift_slot?: string };
  const result = db.prepare(
    'UPDATE staff SET today_attendance = COALESCE(?, today_attendance), shift_slot = COALESCE(?, shift_slot) WHERE id = ? AND hotel_id = ?'
  ).run(today_attendance ?? null, shift_slot ?? null, Number(req.params.id), hotelId);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Staff record not found in your property' });
    return;
  }
  const member = db.prepare('SELECT * FROM staff WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId);
  res.json({ member });
});

adminRouter.get('/reports/summary', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.json({ categoryStats: {}, revenueByMethod: [], expensesByCategory: [], gstSummary: [], bookingSources: [] });
    return;
  }

  const rooms = db.prepare('SELECT type, status, tariff FROM rooms WHERE hotel_id = ?').all(hotelId) as Array<{ type: string; status: string; tariff: number }>;
  const categoryStats: Record<string, { total: number; occupied: number; revenuePotential: number }> = {};
  for (const r of rooms) {
    if (!categoryStats[r.type]) categoryStats[r.type] = { total: 0, occupied: 0, revenuePotential: 0 };
    categoryStats[r.type].total++;
    if (r.status === 'occupied') {
      categoryStats[r.type].occupied++;
      categoryStats[r.type].revenuePotential += r.tariff;
    }
  }

  const revenueByMethod = db
    .prepare("SELECT method, SUM(amount) as total, COUNT(*) as count FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt' GROUP BY method")
    .all(hotelId);
  const expensesByCategory = db.prepare('SELECT category, SUM(amount) as total, COUNT(*) as count FROM expenses WHERE hotel_id = ? GROUP BY category').all(hotelId);
  const gstSummary = db
    .prepare('SELECT fi.gst_rate, SUM(fi.amount) as taxable_value, SUM(fi.gst_amount) as tax_collected FROM folio_items fi JOIN folios f ON f.id = fi.folio_id WHERE f.hotel_id = ? GROUP BY fi.gst_rate')
    .all(hotelId);
  const bookingSources = db
    .prepare("SELECT source, COUNT(*) as bookings, SUM(nightly_rate * nights) as gross_value FROM reservations WHERE hotel_id = ? AND status != 'Cancelled' GROUP BY source")
    .all(hotelId);

  res.json({ categoryStats, revenueByMethod, expensesByCategory, gstSummary, bookingSources });
});

adminRouter.get('/reports/export/transactions.csv', (req, res) => {
  const hotelId = resolveHotelId(req);
  const rows = hotelId
    ? (db.prepare('SELECT id, guest_name, ref_code, method, amount, tx_type, status, note, created_at FROM transactions WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId) as Array<Record<string, string | number>>)
    : [];
  const header = 'Transaction ID,Guest,Reference,Method,Amount (INR),Type,Status,Note,Timestamp';
  const lines = rows.map(r =>
    [r.id, r.guest_name, r.ref_code, r.method, r.amount, r.tx_type, r.status, r.note, r.created_at]
      .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`)
      .join(',')
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="hotel-transactions.csv"');
  res.send([header, ...lines].join('\n'));
});

adminRouter.get('/settings', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ settings: null, auditLogs: [] }); return; }
  const settings = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
  const auditLogs = db.prepare('SELECT * FROM audit_logs WHERE hotel_id = ? ORDER BY id DESC LIMIT 50').all(hotelId);
  res.json({ settings, auditLogs });
});

adminRouter.patch('/settings', requireRoles('owner', 'gm', 'accounts'), async (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { hotel_name, branch_name, tagline, address, phone, email, gstin, checkin_time, checkout_time, gst_low_rate, gst_high_rate, gst_threshold } =
    req.body as Record<string, string | number>;
  db.prepare(
    `UPDATE hotels SET
      hotel_name = COALESCE(?, hotel_name), branch_name = COALESCE(?, branch_name), tagline = COALESCE(?, tagline),
      address = COALESCE(?, address), phone = COALESCE(?, phone), email = COALESCE(?, email), gstin = COALESCE(?, gstin),
      checkin_time = COALESCE(?, checkin_time), checkout_time = COALESCE(?, checkout_time),
      gst_low_rate = COALESCE(?, gst_low_rate), gst_high_rate = COALESCE(?, gst_high_rate), gst_threshold = COALESCE(?, gst_threshold),
      updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    hotel_name ?? null, branch_name ?? null, tagline ?? null, address ?? null, phone ?? null, email ?? null,
    gstin ?? null, checkin_time ?? null, checkout_time ?? null,
    gst_low_rate !== undefined ? Number(gst_low_rate) : null,
    gst_high_rate !== undefined ? Number(gst_high_rate) : null,
    gst_threshold !== undefined ? Number(gst_threshold) : null,
    hotelId
  );

  const settings = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId) as {
    id: string; hotel_name: string; branch_name: string; owner_email: string; owner_name: string; status: string; verified: number; total_rooms: number;
  };
  await syncHotelDocToFirebase(settings);
  logAudit(hotelId, 'settings', 'update', 'Property Settings Updated', 'Updated property metadata / GST slabs', req.user!.full_name, req.user!.role_label);
  res.json({ settings });
});
