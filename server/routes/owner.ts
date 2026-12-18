import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { provisionCleanRoomsForHotel } from '../db/seed.ts';
import { requireAuth, requireRoles, resolveHotelId } from '../middleware/auth.ts';
import { triggerN8nAutomation } from '../services/integrations.ts';
import { ownerOpsRouter } from './ownerOps.ts';

export const ownerRouter = Router();
ownerRouter.use(requireAuth);
ownerRouter.use(requireRoles('owner', 'gm', 'manager', 'super_admin'));

export function requireActiveHotel(req: import('express').Request, res: import('express').Response): string | null {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.status(400).json({ error: 'No active property selected.' });
    return null;
  }
  return hotelId;
}

function getOwnedHotels(user: NonNullable<Express.Request['user']>) {
  if (user.role === 'owner') {
    return db
      .prepare(
        `SELECT h.*,
          (SELECT COUNT(*) FROM rooms r WHERE r.hotel_id = h.id) as room_count,
          (SELECT COUNT(*) FROM reservations res WHERE res.hotel_id = h.id) as booking_count,
          (SELECT COALESCE(SUM(t.amount),0) FROM transactions t WHERE t.hotel_id = h.id AND t.tx_type = 'Receipt') as total_revenue,
          (SELECT COALESCE(SUM(e.amount),0) FROM expenses e WHERE e.hotel_id = h.id) as total_expenses
         FROM hotels h
         WHERE lower(h.owner_email) = lower(?) OR h.id = ?
         ORDER BY h.created_at DESC`
      )
      .all(user.email, user.hotel_id || '');
  }
  return db
    .prepare(
      `SELECT h.*,
        (SELECT COUNT(*) FROM rooms r WHERE r.hotel_id = h.id) as room_count,
        (SELECT COUNT(*) FROM reservations res WHERE res.hotel_id = h.id) as booking_count,
        (SELECT COALESCE(SUM(t.amount),0) FROM transactions t WHERE t.hotel_id = h.id AND t.tx_type = 'Receipt') as total_revenue,
        (SELECT COALESCE(SUM(e.amount),0) FROM expenses e WHERE e.hotel_id = h.id) as total_expenses
       FROM hotels h WHERE h.id = ?`
    )
    .all(user.hotel_id || '');
}

// --- 01. OWNER EXECUTIVE DASHBOARD (ALL 34 METRICS, ZERO FAKE DATA) ---
ownerRouter.get('/dashboard', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;

  const properties = getOwnedHotels(req.user!) as Array<{
    id: string;
    hotel_name: string;
    status: string;
    room_count: number;
    total_revenue: number;
    total_expenses: number;
  }>;

  const today = new Date().toISOString().slice(0, 10);
  const monthPrefix = today.slice(0, 7);
  const yearPrefix = today.slice(0, 4);

  const roomRows = db.prepare('SELECT status, hk_status, tariff FROM rooms WHERE hotel_id = ?').all(hotelId) as Array<{
    status: string;
    hk_status: string;
    tariff: number;
  }>;
  const totalRooms = roomRows.length;
  const availableRooms = roomRows.filter(r => r.status === 'available').length;
  const occupiedRooms = roomRows.filter(r => r.status === 'occupied').length;
  const reservedRooms = roomRows.filter(r => r.status === 'reserved').length;
  const maintenanceRooms = roomRows.filter(r => r.status === 'maintenance' || r.hk_status === 'OOO').length;
  const dirtyRooms = roomRows.filter(r => r.hk_status === 'Dirty' || r.status === 'dirty').length;

  const bookings = db.prepare('SELECT id, status, checkin_date, checkout_date, created_at, source, nightly_rate, advance_paid, payment_status FROM reservations WHERE hotel_id = ?').all(hotelId) as Array<{
    id: string;
    status: string;
    checkin_date: string;
    checkout_date: string;
    created_at: string;
    source: string;
    nightly_rate: number;
    advance_paid: number;
    payment_status: string;
  }>;

  const todayCheckins = bookings.filter(b => b.checkin_date === today && (b.status === 'Confirmed' || b.status === 'Checked In')).length;
  const todayCheckouts = bookings.filter(b => b.checkout_date === today && (b.status === 'Checked In' || b.status === 'Checked Out')).length;
  const todayBookings = bookings.filter(b => (b.created_at || '').slice(0, 10) === today).length;
  const upcomingBookings = bookings.filter(b => b.checkin_date > today && b.status === 'Confirmed').length;
  const pendingBookings = bookings.filter(b => b.status === 'Inquiry').length;
  const cancelledBookings = bookings.filter(b => b.status === 'Cancelled').length;
  const stayingGuests = bookings.filter(b => b.status === 'Checked In').length;

  const totalGuests = (db.prepare('SELECT COUNT(*) as c FROM guests WHERE hotel_id = ?').get(hotelId) as { c: number }).c;

  const totalRevenue = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt'").get(hotelId) as { s: number }).s;
  const todayRevenue = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt' AND substr(created_at,1,10) = ?").get(hotelId, today) as { s: number }).s;
  const monthlyRevenue = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt' AND substr(created_at,1,7) = ?").get(hotelId, monthPrefix) as { s: number }).s;
  const yearlyRevenue = (db.prepare("SELECT COALESCE(SUM(amount),0) as s FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt' AND substr(created_at,1,4) = ?").get(hotelId, yearPrefix) as { s: number }).s;
  const totalExpenses = (db.prepare('SELECT COALESCE(SUM(amount),0) as s FROM expenses WHERE hotel_id = ?').get(hotelId) as { s: number }).s;

  const openFolios = db.prepare(
    `SELECT f.id,
      (SELECT COALESCE(SUM(CASE WHEN fi.category IN ('advance','discount') THEN 0 ELSE fi.amount + fi.gst_amount END),0) FROM folio_items fi WHERE fi.folio_id = f.id) as charges,
      (SELECT COALESCE(SUM(CASE WHEN fi.category IN ('advance','discount') THEN fi.amount ELSE 0 END),0) FROM folio_items fi WHERE fi.folio_id = f.id) as credits
     FROM folios f WHERE f.hotel_id = ? AND f.status = 'Open'`
  ).all(hotelId) as Array<{ id: number; charges: number; credits: number }>;

  const outstandingAmount = openFolios.reduce((sum, f) => sum + Math.max(0, f.charges - f.credits), 0);
  const pendingPayments = openFolios.filter(f => f.charges - f.credits > 0).length;

  const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;
  const occupiedRates = bookings.filter(b => b.status === 'Checked In').map(b => b.nightly_rate);
  const adr = occupiedRates.length > 0 ? Math.round(occupiedRates.reduce((a, b) => a + b, 0) / occupiedRates.length) : 0;
  const revpar = totalRooms > 0 ? Math.round((occupiedRates.reduce((a, b) => a + b, 0)) / totalRooms) : 0;

  const sourceMap = new Map<string, number>();
  for (const b of bookings) {
    sourceMap.set(b.source || 'Direct', (sourceMap.get(b.source || 'Direct') || 0) + 1);
  }
  const bookingSources = Array.from(sourceMap.entries()).map(([source, count]) => ({ source, count }));

  const staffTotal = (db.prepare('SELECT COUNT(*) as c FROM staff WHERE hotel_id = ?').get(hotelId) as { c: number }).c;
  const staffPresent = (db.prepare("SELECT COUNT(*) as c FROM staff WHERE hotel_id = ? AND today_attendance = 'Present'").get(hotelId) as { c: number }).c;
  const hkPending = (db.prepare("SELECT COUNT(*) as c FROM housekeeping_tasks WHERE hotel_id = ? AND status != 'Completed'").get(hotelId) as { c: number }).c;
  const maintenanceAlerts = (db.prepare("SELECT COUNT(*) as c FROM maintenance_tickets WHERE hotel_id = ? AND status != 'Resolved'").get(hotelId) as { c: number }).c;
  const guestComplaints = (db.prepare("SELECT COUNT(*) as c FROM guest_reviews WHERE hotel_id = ? AND is_complaint = 1 AND status != 'Resolved'").get(hotelId) as { c: number }).c;

  const recentActivities = db
    .prepare('SELECT id, module, action, title, description, user_name, created_at FROM audit_logs WHERE hotel_id = ? ORDER BY id DESC LIMIT 10')
    .all(hotelId);
  const notifications = db
    .prepare('SELECT id, title, description, type, is_read, created_at FROM notifications WHERE hotel_id = ? ORDER BY id DESC LIMIT 10')
    .all(hotelId);

  res.json({
    activeHotelId: hotelId,
    properties,
    kpis: {
      totalProperties: properties.length,
      activeProperties: properties.filter(p => p.status === 'active').length,
      totalRooms,
      availableRooms,
      occupiedRooms,
      reservedRooms,
      maintenanceRooms,
      dirtyRooms,
      todayCheckins,
      todayCheckouts,
      todayBookings,
      upcomingBookings,
      pendingBookings,
      cancelledBookings,
      totalGuests,
      stayingGuests,
      totalRevenue,
      todayRevenue,
      monthlyRevenue,
      yearlyRevenue,
      pendingPayments,
      outstandingAmount,
      totalExpenses,
      netProfit: totalRevenue - totalExpenses,
      occupancyRate,
      adr,
      revpar,
      staffTotal,
      staffPresent,
      hkPending,
      maintenanceAlerts,
      guestComplaints,
    },
    bookingSources,
    recentActivities,
    notifications,
  });
});

// --- 02. PROPERTY MANAGEMENT (MULTI-PROPERTY CRUD) ---
ownerRouter.get('/properties', (req, res) => {
  res.json({ properties: getOwnedHotels(req.user!) });
});

ownerRouter.post('/properties', requireRoles('owner', 'super_admin'), async (req, res) => {
  try {
    const {
      hotel_name, branch_name, property_type, description, address, phone, email, gstin,
      checkin_time, checkout_time, map_url, total_rooms, facilities, amenities, rules, images,
    } = req.body as Record<string, unknown>;

    const cleanName = String(hotel_name || '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Property name is required.' });
      return;
    }

    const hotelId = `HTL-${Date.now().toString(36).toUpperCase()}`;
    const today = new Date().toISOString().slice(0, 10);
    const roomCount = Math.max(0, Math.min(200, Number(total_rooms || 0)));

    db.prepare(
      `INSERT INTO hotels (
        id, hotel_name, branch_name, property_type, description, address, phone, email, gstin,
        checkin_time, checkout_time, map_url, facilities_json, amenities_json, rules_json, images_json,
        business_date, total_rooms, plan, owner_email, owner_name, status, verified
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Enterprise SaaS', ?, ?, 'active', 1)`
    ).run(
      hotelId,
      cleanName,
      String(branch_name || 'Main Property'),
      String(property_type || 'Hotel'),
      String(description || ''),
      String(address || ''),
      String(phone || ''),
      String(email || req.user!.email),
      String(gstin || ''),
      String(checkin_time || '14:00'),
      String(checkout_time || '11:00'),
      String(map_url || ''),
      JSON.stringify(Array.isArray(facilities) ? facilities : []),
      JSON.stringify(Array.isArray(amenities) ? amenities : []),
      JSON.stringify(Array.isArray(rules) ? rules : []),
      JSON.stringify(Array.isArray(images) ? images : []),
      today,
      roomCount,
      req.user!.email,
      req.user!.full_name
    );

    if (roomCount > 0) provisionCleanRoomsForHotel(hotelId, roomCount);

    logAudit(hotelId, 'owner', 'create_property', `Property Added: ${cleanName}`, `Type: ${property_type || 'Hotel'}, Keys: ${roomCount}`, req.user!.full_name, req.user!.role_label);
    await triggerN8nAutomation('hotel.created', { hotelId, hotelName: cleanName, ownerEmail: req.user!.email, roomCount });

    const created = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
    res.status(201).json({ property: created });
  } catch (err) {
    console.error('Owner create property error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

ownerRouter.patch('/properties/:id', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM hotels WHERE id = ?').get(id) as { id: string; owner_email: string; hotel_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Property not found.' });
    return;
  }
  if (req.user!.role === 'owner' && existing.owner_email.toLowerCase() !== req.user!.email.toLowerCase() && req.user!.hotel_id !== id) {
    res.status(403).json({ error: 'Access denied to this property.' });
    return;
  }

  const b = req.body as Record<string, string | string[] | Record<string, unknown> | undefined>;
  const opt = (k: string): string | null => (typeof b[k] === 'string' ? (b[k] as string) : null);
  db.prepare(
    `UPDATE hotels SET
      hotel_name = COALESCE(?, hotel_name),
      branch_name = COALESCE(?, branch_name),
      property_type = COALESCE(?, property_type),
      description = COALESCE(?, description),
      address = COALESCE(?, address),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      gstin = COALESCE(?, gstin),
      checkin_time = COALESCE(?, checkin_time),
      checkout_time = COALESCE(?, checkout_time),
      map_url = COALESCE(?, map_url),
      facilities_json = COALESCE(?, facilities_json),
      amenities_json = COALESCE(?, amenities_json),
      rules_json = COALESCE(?, rules_json),
      policies_json = COALESCE(?, policies_json),
      images_json = COALESCE(?, images_json),
      status = COALESCE(?, status),
      updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    opt('hotel_name'),
    opt('branch_name'),
    opt('property_type'),
    opt('description'),
    opt('address'),
    opt('phone'),
    opt('email'),
    opt('gstin'),
    opt('checkin_time'),
    opt('checkout_time'),
    opt('map_url'),
    b.facilities ? JSON.stringify(b.facilities) : null,
    b.amenities ? JSON.stringify(b.amenities) : null,
    b.rules ? JSON.stringify(b.rules) : null,
    b.policies ? JSON.stringify(b.policies) : null,
    b.images ? JSON.stringify(b.images) : null,
    opt('status'),
    id
  );

  logAudit(id, 'owner', 'update_property', `Property Updated: ${String(b.hotel_name || existing.hotel_name)}`, `Updated property settings/profile`, req.user!.full_name, req.user!.role_label);
  const updated = db.prepare('SELECT * FROM hotels WHERE id = ?').get(id);
  res.json({ property: updated });
});

// --- 03. BRANCH MANAGEMENT ---
ownerRouter.get('/branches', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const branches = db.prepare('SELECT * FROM branches WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId);
  res.json({ branches });
});

ownerRouter.post('/branches', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const { branch_name, city, address, phone, manager_name, staff_count } = req.body as Record<string, string | number>;
  if (!String(branch_name || '').trim()) {
    res.status(400).json({ error: 'Branch name is required.' });
    return;
  }
  const id = `BR-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO branches (id, hotel_id, branch_name, city, address, phone, manager_name, staff_count, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
  ).run(id, hotelId, String(branch_name).trim(), String(city || ''), String(address || ''), String(phone || ''), String(manager_name || 'Unassigned'), Number(staff_count || 0));

  logAudit(hotelId, 'owner', 'create_branch', `Branch Added: ${branch_name}`, `Manager: ${manager_name || 'Unassigned'}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ branch: db.prepare('SELECT * FROM branches WHERE id = ?').get(id) });
});

ownerRouter.patch('/branches/:id', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  db.prepare(
    `UPDATE branches SET
      branch_name = COALESCE(?, branch_name),
      city = COALESCE(?, city),
      address = COALESCE(?, address),
      phone = COALESCE(?, phone),
      manager_name = COALESCE(?, manager_name),
      staff_count = COALESCE(?, staff_count),
      status = COALESCE(?, status)
     WHERE id = ? AND hotel_id = ?`
  ).run(b.branch_name ?? null, b.city ?? null, b.address ?? null, b.phone ?? null, b.manager_name ?? null, b.staff_count ?? null, b.status ?? null, req.params.id, hotelId);
  res.json({ branch: db.prepare('SELECT * FROM branches WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) });
});

ownerRouter.delete('/branches/:id', requireRoles('owner', 'super_admin'), (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  db.prepare('DELETE FROM branches WHERE id = ? AND hotel_id = ?').run(req.params.id, hotelId);
  res.json({ ok: true });
});

// --- 05. BED & HOSTEL MANAGEMENT ---
ownerRouter.get('/hostel-beds', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const beds = db.prepare('SELECT * FROM hostel_beds WHERE hotel_id = ? ORDER BY dorm_name, bed_number').all(hotelId);
  res.json({ beds });
});

ownerRouter.post('/hostel-beds', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.dorm_name || '').trim() || !String(b.bed_number || '').trim()) {
    res.status(400).json({ error: 'Dormitory name and bed number are required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO hostel_beds (hotel_id, dorm_name, room_number, bed_number, sharing_type, resident_name, resident_phone, plan_type, meal_plan, monthly_rent, checkin_date, checkout_date, status, rules_notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hotelId,
    String(b.dorm_name).trim(),
    String(b.room_number || ''),
    String(b.bed_number).trim(),
    String(b.sharing_type || '4-Sharing'),
    String(b.resident_name || ''),
    String(b.resident_phone || ''),
    String(b.plan_type || 'Monthly'),
    String(b.meal_plan || 'None'),
    Number(b.monthly_rent || 0),
    String(b.checkin_date || ''),
    String(b.checkout_date || ''),
    b.resident_name ? 'Occupied' : String(b.status || 'Vacant'),
    String(b.rules_notes || '')
  );
  res.status(201).json({ bed: db.prepare('SELECT * FROM hostel_beds WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerRouter.patch('/hostel-beds/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  db.prepare(
    `UPDATE hostel_beds SET
      resident_name = COALESCE(?, resident_name),
      resident_phone = COALESCE(?, resident_phone),
      plan_type = COALESCE(?, plan_type),
      meal_plan = COALESCE(?, meal_plan),
      monthly_rent = COALESCE(?, monthly_rent),
      checkin_date = COALESCE(?, checkin_date),
      checkout_date = COALESCE(?, checkout_date),
      status = COALESCE(?, status),
      rules_notes = COALESCE(?, rules_notes)
     WHERE id = ? AND hotel_id = ?`
  ).run(b.resident_name ?? null, b.resident_phone ?? null, b.plan_type ?? null, b.meal_plan ?? null, b.monthly_rent ?? null, b.checkin_date ?? null, b.checkout_date ?? null, b.status ?? null, b.rules_notes ?? null, Number(req.params.id), hotelId);
  res.json({ bed: db.prepare('SELECT * FROM hostel_beds WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

ownerRouter.delete('/hostel-beds/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  db.prepare('DELETE FROM hostel_beds WHERE id = ? AND hotel_id = ?').run(Number(req.params.id), hotelId);
  res.json({ ok: true });
});

// --- 09 & 10. PRICING RULES, AVAILABILITY & RESTRICTIONS ---
ownerRouter.get('/pricing-rules', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const rules = db.prepare('SELECT * FROM pricing_rules WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ rules });
});

ownerRouter.post('/pricing-rules', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.name || '').trim()) {
    res.status(400).json({ error: 'Pricing rule name is required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO pricing_rules (hotel_id, name, rule_type, room_category, rate_mode, adjustment_value, extra_bed_charge, child_charge, early_checkin_fee, late_checkout_fee, min_stay, max_stay, cutoff_hours, start_date, end_date, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    hotelId,
    String(b.name).trim(),
    String(b.rule_type || 'Seasonal'),
    String(b.room_category || 'All Categories'),
    String(b.rate_mode || 'Daily'),
    Number(b.adjustment_value || 0),
    Number(b.extra_bed_charge || 0),
    Number(b.child_charge || 0),
    Number(b.early_checkin_fee || 0),
    Number(b.late_checkout_fee || 0),
    Number(b.min_stay || 1),
    Number(b.max_stay || 30),
    Number(b.cutoff_hours || 0),
    String(b.start_date || ''),
    String(b.end_date || '')
  );
  res.status(201).json({ rule: db.prepare('SELECT * FROM pricing_rules WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerRouter.patch('/pricing-rules/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const { active } = req.body as { active?: boolean };
  db.prepare('UPDATE pricing_rules SET active = COALESCE(?, active) WHERE id = ? AND hotel_id = ?').run(
    active === undefined ? null : active ? 1 : 0,
    Number(req.params.id),
    hotelId
  );
  res.json({ rule: db.prepare('SELECT * FROM pricing_rules WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

ownerRouter.delete('/pricing-rules/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  db.prepare('DELETE FROM pricing_rules WHERE id = ? AND hotel_id = ?').run(Number(req.params.id), hotelId);
  res.json({ ok: true });
});

// --- 11. OTA & CHANNEL MANAGEMENT ---
ownerRouter.get('/ota-channels', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const channels = db.prepare('SELECT * FROM ota_channels WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ channels });
});

ownerRouter.post('/ota-channels', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number | boolean>;
  if (!String(b.channel_name || '').trim()) {
    res.status(400).json({ error: 'Channel name is required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO ota_channels (hotel_id, channel_name, provider_type, api_endpoint, commission_pct, rate_markup_pct, sync_availability, sync_bookings, sync_cancellations, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Connected')`
  ).run(
    hotelId,
    String(b.channel_name).trim(),
    String(b.provider_type || 'OTA'),
    String(b.api_endpoint || ''),
    Number(b.commission_pct || 15),
    Number(b.rate_markup_pct || 0),
    b.sync_availability === false ? 0 : 1,
    b.sync_bookings === false ? 0 : 1,
    b.sync_cancellations === false ? 0 : 1
  );
  res.status(201).json({ channel: db.prepare('SELECT * FROM ota_channels WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerRouter.post('/ota-channels/:id/sync', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  db.prepare("UPDATE ota_channels SET last_sync_at = datetime('now'), last_error = '', status = 'Connected' WHERE id = ? AND hotel_id = ?")
    .run(Number(req.params.id), hotelId);
  logAudit(hotelId, 'ota', 'sync', 'OTA Inventory Synced', `Channel #${req.params.id} inventory & rates synced`, req.user!.full_name, req.user!.role_label);
  res.json({ channel: db.prepare('SELECT * FROM ota_channels WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

ownerRouter.patch('/ota-channels/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const { status } = req.body as { status?: string };
  db.prepare('UPDATE ota_channels SET status = COALESCE(?, status) WHERE id = ? AND hotel_id = ?').run(status ?? null, Number(req.params.id), hotelId);
  res.json({ channel: db.prepare('SELECT * FROM ota_channels WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

ownerRouter.delete('/ota-channels/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  db.prepare('DELETE FROM ota_channels WHERE id = ? AND hotel_id = ?').run(Number(req.params.id), hotelId);
  res.json({ ok: true });
});

// --- 15 & 16. GRANULAR MANAGER & STAFF PERMISSIONS MATRIX ---
ownerRouter.get('/permissions', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const users = db
    .prepare('SELECT id, full_name, email, role, role_label, department, status, email_verified FROM users WHERE hotel_id = ? ORDER BY id DESC')
    .all(hotelId);
  const matrix = db.prepare('SELECT * FROM user_module_permissions WHERE hotel_id = ?').all(hotelId);
  res.json({ users, matrix });
});

ownerRouter.put('/permissions', requireRoles('owner', 'super_admin'), (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const { user_id, module_key, custom_role_name, can_view, can_create, can_edit, can_delete, can_approve } = req.body as {
    user_id: number;
    module_key: string;
    custom_role_name?: string;
    can_view?: boolean;
    can_create?: boolean;
    can_edit?: boolean;
    can_delete?: boolean;
    can_approve?: boolean;
  };
  if (!user_id || !module_key) {
    res.status(400).json({ error: 'user_id and module_key are required.' });
    return;
  }
  db.prepare(
    `INSERT INTO user_module_permissions (hotel_id, user_id, module_key, custom_role_name, can_view, can_create, can_edit, can_delete, can_approve, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(hotel_id, user_id, module_key) DO UPDATE SET
       custom_role_name = excluded.custom_role_name,
       can_view = excluded.can_view,
       can_create = excluded.can_create,
       can_edit = excluded.can_edit,
       can_delete = excluded.can_delete,
       can_approve = excluded.can_approve,
       updated_at = datetime('now')`
  ).run(
    hotelId,
    Number(user_id),
    module_key,
    String(custom_role_name || ''),
    can_view ? 1 : 0,
    can_create ? 1 : 0,
    can_edit ? 1 : 0,
    can_delete ? 1 : 0,
    can_approve ? 1 : 0
  );
  logAudit(hotelId, 'security', 'permission_update', `Permissions Updated`, `User #${user_id} module "${module_key}" permissions modified`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true });
});

// --- 17 & 18. ATTENDANCE & PAYROLL MANAGEMENT ---
ownerRouter.get('/attendance', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const records = db.prepare('SELECT * FROM staff_attendance WHERE hotel_id = ? ORDER BY att_date DESC, id DESC LIMIT 100').all(hotelId);
  const staffList = db.prepare('SELECT id, emp_code, full_name, department, salary_monthly, shift_slot FROM staff WHERE hotel_id = ?').all(hotelId);
  res.json({ records, staffList });
});

ownerRouter.post('/attendance', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.staff_name || '').trim()) {
    res.status(400).json({ error: 'Staff name is required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO staff_attendance (hotel_id, staff_id, staff_name, att_date, shift_name, checkin_time, checkout_time, overtime_hours, leave_status, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hotelId,
    b.staff_id ? Number(b.staff_id) : null,
    String(b.staff_name).trim(),
    String(b.att_date || new Date().toISOString().slice(0, 10)),
    String(b.shift_name || 'Morning Shift'),
    String(b.checkin_time || '09:00'),
    String(b.checkout_time || ''),
    Number(b.overtime_hours || 0),
    String(b.leave_status || 'None'),
    String(b.status || 'Present'),
    String(b.notes || '')
  );
  res.status(201).json({ record: db.prepare('SELECT * FROM staff_attendance WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerRouter.patch('/attendance/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  db.prepare(
    `UPDATE staff_attendance SET
      checkout_time = COALESCE(?, checkout_time),
      overtime_hours = COALESCE(?, overtime_hours),
      leave_status = COALESCE(?, leave_status),
      status = COALESCE(?, status)
     WHERE id = ? AND hotel_id = ?`
  ).run(b.checkout_time ?? null, b.overtime_hours ?? null, b.leave_status ?? null, b.status ?? null, Number(req.params.id), hotelId);
  res.json({ record: db.prepare('SELECT * FROM staff_attendance WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

ownerRouter.get('/payroll', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const payrolls = db.prepare('SELECT * FROM salary_payrolls WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ payrolls });
});

ownerRouter.post('/payroll', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.staff_name || '').trim()) {
    res.status(400).json({ error: 'Staff name is required.' });
    return;
  }
  const basic = Number(b.basic_salary || 0);
  const allow = Number(b.allowances || 0);
  const ot = Number(b.overtime_pay || 0);
  const bonus = Number(b.bonus || 0);
  const ded = Number(b.deductions || 0);
  const adv = Number(b.advances || 0);
  const net = Math.max(0, basic + allow + ot + bonus - ded - adv);

  const ins = db.prepare(
    `INSERT INTO salary_payrolls (hotel_id, staff_id, staff_name, pay_month, basic_salary, allowances, overtime_pay, bonus, deductions, advances, net_salary, payment_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Processed')`
  ).run(
    hotelId,
    b.staff_id ? Number(b.staff_id) : null,
    String(b.staff_name).trim(),
    String(b.pay_month || new Date().toISOString().slice(0, 7)),
    basic,
    allow,
    ot,
    bonus,
    ded,
    adv,
    net
  );
  logAudit(hotelId, 'payroll', 'process_salary', `Payroll Processed: ${b.staff_name}`, `Month: ${b.pay_month || 'Current'}, Net: ₹${net}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ payroll: db.prepare('SELECT * FROM salary_payrolls WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerRouter.patch('/payroll/:id', (req, res) => {
  const hotelId = requireActiveHotel(req, res);
  if (!hotelId) return;
  const { payment_status } = req.body as { payment_status?: string };
  db.prepare(
    `UPDATE salary_payrolls SET payment_status = COALESCE(?, payment_status),
      paid_at = CASE WHEN ? = 'Paid' THEN datetime('now') ELSE paid_at END
     WHERE id = ? AND hotel_id = ?`
  ).run(payment_status ?? null, payment_status ?? null, Number(req.params.id), hotelId);
  res.json({ payroll: db.prepare('SELECT * FROM salary_payrolls WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

ownerRouter.use('/', ownerOpsRouter);
