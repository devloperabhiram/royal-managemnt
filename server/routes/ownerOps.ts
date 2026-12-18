import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { hashPassword, makeInitials } from '../db/seed.ts';
import { requireRoles, resolveHotelId } from '../middleware/auth.ts';
import { isResendConfigured, isSupabaseConfigured, sendEmailViaResend, triggerN8nAutomation } from '../services/integrations.ts';
import { isFirebaseAdminConfigured } from '../services/firebaseAdmin.ts';

export const ownerOpsRouter = Router();

function getHotelOr400(req: import('express').Request, res: import('express').Response): string | null {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.status(400).json({ error: 'No active property selected.' });
    return null;
  }
  return hotelId;
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '').replace(/"/g, '""');
  return /[",\n\r]/.test(s) ? `"${s}"` : s;
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return 'No records\n';
  const headers = Object.keys(rows[0]);
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(headers.map(h => csvEscape(r[h])).join(','));
  }
  return lines.join('\n');
}

// --- 21. GUEST SERVICES & CONCIERGE REQUESTS ---
ownerOpsRouter.get('/guest-services', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const requests = db.prepare('SELECT * FROM guest_service_requests WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId);
  res.json({ requests });
});

ownerOpsRouter.post('/guest-services', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string>;
  if (!String(b.guest_name || '').trim() || !String(b.service_type || '').trim()) {
    res.status(400).json({ error: 'Guest name and service type are required.' });
    return;
  }
  const id = `SVC-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO guest_service_requests (id, hotel_id, room_number, guest_name, service_type, assigned_staff, priority, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Open', ?)`
  ).run(
    id,
    hotelId,
    String(b.room_number || ''),
    String(b.guest_name).trim(),
    String(b.service_type).trim(),
    String(b.assigned_staff || 'Service Desk'),
    String(b.priority || 'Normal'),
    String(b.notes || '')
  );
  res.status(201).json({ request: db.prepare('SELECT * FROM guest_service_requests WHERE id = ?').get(id) });
});

ownerOpsRouter.patch('/guest-services/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string>;
  db.prepare(
    `UPDATE guest_service_requests SET
      status = COALESCE(?, status),
      assigned_staff = COALESCE(?, assigned_staff),
      feedback = COALESCE(?, feedback),
      completed_at = CASE WHEN ? = 'Completed' THEN datetime('now') ELSE completed_at END
     WHERE id = ? AND hotel_id = ?`
  ).run(b.status ?? null, b.assigned_staff ?? null, b.feedback ?? null, b.status ?? null, req.params.id, hotelId);
  res.json({ request: db.prepare('SELECT * FROM guest_service_requests WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) });
});

// --- 22. AMENITIES, FACILITIES & ACTIVITIES ---
ownerOpsRouter.get('/facilities', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const bookings = db.prepare('SELECT * FROM facility_bookings WHERE hotel_id = ? ORDER BY booking_date DESC, id DESC').all(hotelId);
  res.json({ bookings });
});

ownerOpsRouter.post('/facilities', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.facility_name || '').trim() || !String(b.guest_name || '').trim()) {
    res.status(400).json({ error: 'Facility and guest name are required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO facility_bookings (hotel_id, facility_type, facility_name, guest_name, booking_date, slot_time, price, instructor_staff, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', ?)`
  ).run(
    hotelId,
    String(b.facility_type || 'Swimming Pool'),
    String(b.facility_name).trim(),
    String(b.guest_name).trim(),
    String(b.booking_date || new Date().toISOString().slice(0, 10)),
    String(b.slot_time || '10:00 AM'),
    Number(b.price || 0),
    String(b.instructor_staff || ''),
    String(b.notes || '')
  );
  res.status(201).json({ booking: db.prepare('SELECT * FROM facility_bookings WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerOpsRouter.patch('/facilities/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const { status } = req.body as { status?: string };
  db.prepare('UPDATE facility_bookings SET status = COALESCE(?, status) WHERE id = ? AND hotel_id = ?').run(status ?? null, Number(req.params.id), hotelId);
  res.json({ booking: db.prepare('SELECT * FROM facility_bookings WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

// --- 23. BANQUET & EVENT MANAGEMENT ---
ownerOpsRouter.get('/banquets', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const events = db.prepare('SELECT * FROM banquet_events WHERE hotel_id = ? ORDER BY event_date DESC').all(hotelId);
  res.json({ events });
});

ownerOpsRouter.post('/banquets', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.hall_name || '').trim() || !String(b.event_title || '').trim() || !String(b.client_name || '').trim()) {
    res.status(400).json({ error: 'Hall name, event title, and client name are required.' });
    return;
  }
  const id = `EVT-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO banquet_events (id, hotel_id, hall_name, event_type, event_title, client_name, client_phone, event_date, guest_count, package_name, package_price, catering_notes, decor_notes, assigned_staff, advance_paid, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Booked')`
  ).run(
    id,
    hotelId,
    String(b.hall_name).trim(),
    String(b.event_type || 'Wedding'),
    String(b.event_title).trim(),
    String(b.client_name).trim(),
    String(b.client_phone || ''),
    String(b.event_date || new Date().toISOString().slice(0, 10)),
    Number(b.guest_count || 50),
    String(b.package_name || 'Custom Event Package'),
    Number(b.package_price || 0),
    String(b.catering_notes || ''),
    String(b.decor_notes || ''),
    String(b.assigned_staff || ''),
    Number(b.advance_paid || 0)
  );
  logAudit(hotelId, 'events', 'create_banquet', `Event Booked: ${b.event_title}`, `${b.hall_name} on ${b.event_date}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ event: db.prepare('SELECT * FROM banquet_events WHERE id = ?').get(id) });
});

ownerOpsRouter.patch('/banquets/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const { status, advance_paid } = req.body as { status?: string; advance_paid?: number };
  db.prepare('UPDATE banquet_events SET status = COALESCE(?, status), advance_paid = COALESCE(?, advance_paid) WHERE id = ? AND hotel_id = ?')
    .run(status ?? null, advance_paid ?? null, req.params.id, hotelId);
  res.json({ event: db.prepare('SELECT * FROM banquet_events WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) });
});

// --- 29 & 38. TAX, COMPLIANCE & DIGITAL DOCUMENTS ---
ownerOpsRouter.get('/documents', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const documents = db.prepare('SELECT * FROM compliance_documents WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ documents });
});

ownerOpsRouter.post('/documents', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string>;
  if (!String(b.title || '').trim()) {
    res.status(400).json({ error: 'Document title is required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO compliance_documents (hotel_id, category, title, reference_no, entity_name, file_url, expiry_date, access_scope, status, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hotelId,
    String(b.category || 'License & Compliance'),
    String(b.title).trim(),
    String(b.reference_no || ''),
    String(b.entity_name || ''),
    String(b.file_url || ''),
    String(b.expiry_date || ''),
    String(b.access_scope || 'Owner & Manager'),
    String(b.status || 'Valid'),
    req.user!.full_name
  );
  res.status(201).json({ document: db.prepare('SELECT * FROM compliance_documents WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerOpsRouter.delete('/documents/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  db.prepare('DELETE FROM compliance_documents WHERE id = ? AND hotel_id = ?').run(Number(req.params.id), hotelId);
  res.json({ ok: true });
});

// --- 30 & 31. OFFERS, COUPONS & STAY PACKAGES ---
ownerOpsRouter.get('/offers', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const offers = db.prepare('SELECT * FROM offers_coupons WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  const packages = db.prepare('SELECT * FROM stay_packages WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ offers, packages });
});

ownerOpsRouter.post('/offers', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.code || '').trim() || !String(b.title || '').trim()) {
    res.status(400).json({ error: 'Coupon code and title are required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO offers_coupons (hotel_id, code, title, discount_type, discount_value, category, min_nights, usage_limit, valid_from, valid_to, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    hotelId,
    String(b.code).trim().toUpperCase(),
    String(b.title).trim(),
    String(b.discount_type || 'Percentage'),
    Number(b.discount_value || 0),
    String(b.category || 'Seasonal Offer'),
    Number(b.min_nights || 1),
    Number(b.usage_limit || 100),
    String(b.valid_from || ''),
    String(b.valid_to || '')
  );
  res.status(201).json({ offer: db.prepare('SELECT * FROM offers_coupons WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerOpsRouter.patch('/offers/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const { active } = req.body as { active?: boolean };
  db.prepare('UPDATE offers_coupons SET active = COALESCE(?, active) WHERE id = ? AND hotel_id = ?')
    .run(active === undefined ? null : active ? 1 : 0, Number(req.params.id), hotelId);
  res.json({ ok: true });
});

ownerOpsRouter.post('/packages', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number>;
  if (!String(b.name || '').trim()) {
    res.status(400).json({ error: 'Package name is required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO stay_packages (hotel_id, name, package_type, room_category, nights, price, inclusions, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    hotelId,
    String(b.name).trim(),
    String(b.package_type || 'Holiday Package'),
    String(b.room_category || 'Deluxe Room'),
    Number(b.nights || 2),
    Number(b.price || 0),
    String(b.inclusions || '')
  );
  res.status(201).json({ pkg: db.prepare('SELECT * FROM stay_packages WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerOpsRouter.patch('/packages/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const { active } = req.body as { active?: boolean };
  db.prepare('UPDATE stay_packages SET active = COALESCE(?, active) WHERE id = ? AND hotel_id = ?')
    .run(active === undefined ? null : active ? 1 : 0, Number(req.params.id), hotelId);
  res.json({ ok: true });
});

// --- 32. REVIEWS, RATINGS & REPUTATION ---
ownerOpsRouter.get('/reviews', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const reviews = db.prepare('SELECT * FROM guest_reviews WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ reviews });
});

ownerOpsRouter.post('/reviews', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | number | boolean>;
  if (!String(b.guest_name || '').trim() || !String(b.comment || '').trim()) {
    res.status(400).json({ error: 'Guest name and comment/feedback are required.' });
    return;
  }
  const ins = db.prepare(
    `INSERT INTO guest_reviews (hotel_id, guest_name, room_number, category, rating, comment, is_complaint, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Open')`
  ).run(
    hotelId,
    String(b.guest_name).trim(),
    String(b.room_number || ''),
    String(b.category || 'Room & Stay'),
    Math.min(5, Math.max(1, Number(b.rating || 5))),
    String(b.comment).trim(),
    b.is_complaint ? 1 : 0
  );
  res.status(201).json({ review: db.prepare('SELECT * FROM guest_reviews WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

ownerOpsRouter.patch('/reviews/:id', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const { owner_reply, status } = req.body as { owner_reply?: string; status?: string };
  db.prepare(
    `UPDATE guest_reviews SET
      owner_reply = COALESCE(?, owner_reply),
      status = COALESCE(?, status)
     WHERE id = ? AND hotel_id = ?`
  ).run(owner_reply ?? null, status ?? (owner_reply ? 'Replied' : null), Number(req.params.id), hotelId);
  res.json({ review: db.prepare('SELECT * FROM guest_reviews WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId) });
});

// --- 33. MARKETING CAMPAIGNS ---
ownerOpsRouter.get('/campaigns', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const campaigns = db.prepare('SELECT * FROM marketing_campaigns WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ campaigns });
});

ownerOpsRouter.post('/campaigns', async (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string | boolean>;
  if (!String(b.title || '').trim() || !String(b.message_body || '').trim()) {
    res.status(400).json({ error: 'Campaign title and message body are required.' });
    return;
  }

  let status = String(b.status || 'Draft');
  let sentCount = 0;

  if (b.dispatchNow) {
    if (String(b.channel) === 'Email' && isResendConfigured()) {
      const guestEmails = db
        .prepare("SELECT email FROM guests WHERE hotel_id = ? AND email IS NOT NULL AND email != ''")
        .all(hotelId) as Array<{ email: string }>;
      for (const g of guestEmails.slice(0, 25)) {
        const mailOut = await sendEmailViaResend({
          to: g.email,
          subject: String(b.subject || b.title),
          html: `<p>${String(b.message_body).replace(/\n/g, '<br/>')}</p>`,
        });
        if (mailOut.sent) sentCount += 1;
      }
    }
    await triggerN8nAutomation('campaign.dispatched', {
      hotelId,
      title: b.title,
      channel: b.channel || 'Email',
      audience: b.audience || 'All Guests',
    });
    status = 'Sent';
  }

  const ins = db.prepare(
    `INSERT INTO marketing_campaigns (hotel_id, title, channel, audience, subject, message_body, scheduled_at, status, sent_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hotelId,
    String(b.title).trim(),
    String(b.channel || 'Email'),
    String(b.audience || 'All Guests'),
    String(b.subject || ''),
    String(b.message_body).trim(),
    String(b.scheduled_at || ''),
    status,
    sentCount
  );
  res.status(201).json({ campaign: db.prepare('SELECT * FROM marketing_campaigns WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

// --- 34 & 37. PROPERTY WEBSITE & BOOKING ENGINE SETTINGS ---
ownerOpsRouter.get('/website-settings', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const hotel = db.prepare('SELECT id, hotel_name, branch_name, tagline, address, phone, email, map_url, policies_json FROM hotels WHERE id = ?').get(hotelId);
  const site = db.prepare('SELECT * FROM property_website_settings WHERE hotel_id = ?').get(hotelId) || null;
  res.json({ hotel, site });
});

ownerOpsRouter.put('/website-settings', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, unknown>;
  db.prepare(
    `INSERT INTO property_website_settings (hotel_id, public_slug, hero_title, hero_subtitle, custom_domain, seo_title, seo_description, booking_enabled, gallery_json, whatsapp_number, google_maps_url, policies_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(hotel_id) DO UPDATE SET
       public_slug = excluded.public_slug,
       hero_title = excluded.hero_title,
       hero_subtitle = excluded.hero_subtitle,
       custom_domain = excluded.custom_domain,
       seo_title = excluded.seo_title,
       seo_description = excluded.seo_description,
       booking_enabled = excluded.booking_enabled,
       gallery_json = excluded.gallery_json,
       whatsapp_number = excluded.whatsapp_number,
       google_maps_url = excluded.google_maps_url,
       policies_json = excluded.policies_json,
       updated_at = datetime('now')`
  ).run(
    hotelId,
    String(b.public_slug || ''),
    String(b.hero_title || ''),
    String(b.hero_subtitle || ''),
    String(b.custom_domain || ''),
    String(b.seo_title || ''),
    String(b.seo_description || ''),
    b.booking_enabled === false ? 0 : 1,
    JSON.stringify(Array.isArray(b.gallery) ? b.gallery : []),
    String(b.whatsapp_number || ''),
    String(b.google_maps_url || ''),
    JSON.stringify(b.policies || {})
  );
  logAudit(hotelId, 'website', 'update_site', 'Booking Engine & Policies Updated', 'Updated property website & policy rules', req.user!.full_name, req.user!.role_label);
  res.json({ site: db.prepare('SELECT * FROM property_website_settings WHERE hotel_id = ?').get(hotelId) });
});

// --- 40 & 39. SUBSCRIPTION, INTEGRATIONS & OWNER PROFILE ---
ownerOpsRouter.get('/subscription', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const hotel = db.prepare('SELECT id, hotel_name, plan, status, total_rooms, created_at FROM hotels WHERE id = ?').get(hotelId) as Record<string, unknown> | undefined;
  const propCount = req.user!.role === 'owner'
    ? (db.prepare('SELECT COUNT(*) as c FROM hotels WHERE lower(owner_email) = lower(?)').get(req.user!.email) as { c: number }).c
    : 1;
  const staffCount = (db.prepare('SELECT COUNT(*) as c FROM users WHERE hotel_id = ?').get(hotelId) as { c: number }).c;
  const roomCount = (db.prepare('SELECT COUNT(*) as c FROM rooms WHERE hotel_id = ?').get(hotelId) as { c: number }).c;
  const docCount = (db.prepare('SELECT COUNT(*) as c FROM compliance_documents WHERE hotel_id = ?').get(hotelId) as { c: number }).c;

  res.json({
    hotel,
    usage: { properties: propCount, staff: staffCount, rooms: roomCount, documents: docCount },
    integrations: {
      firebaseAuth: isFirebaseAdminConfigured(),
      supabaseStorage: isSupabaseConfigured(),
      resendEmail: isResendConfigured(),
      n8nAutomation: Boolean(process.env.N8N_WEBHOOK_URL),
    },
  });
});

ownerOpsRouter.post('/subscription/request', requireRoles('owner', 'super_admin'), (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const { target_plan, notes } = req.body as { target_plan?: string; notes?: string };
  const id = `SUP-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO owner_support_tickets (id, hotel_id, owner_email, category, priority, subject, description, status)
     VALUES (?, ?, ?, 'Billing Support', 'High', ?, ?, 'Open')`
  ).run(id, hotelId, req.user!.email, `Plan Change Request: ${target_plan || 'Upgrade'}`, String(notes || 'Owner requested plan modification.'));
  res.status(201).json({ ticketId: id });
});

ownerOpsRouter.get('/profile', (req, res) => {
  const u = db.prepare('SELECT id, email, full_name, initials, role, role_label, department, phone, two_factor_enabled, preferred_language, timezone, email_verified, created_at FROM users WHERE id = ?').get(req.user!.id);
  const logins = db.prepare('SELECT * FROM user_login_history WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user!.id);
  res.json({ profile: u, logins });
});

ownerOpsRouter.patch('/profile', (req, res) => {
  const b = req.body as {
    full_name?: string;
    phone?: string;
    two_factor_enabled?: boolean;
    preferred_language?: string;
    timezone?: string;
    new_password?: string;
  };
  const nextName = b.full_name?.trim();
  if (b.new_password && b.new_password.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }
  db.prepare(
    `UPDATE users SET
      full_name = COALESCE(?, full_name),
      initials = COALESCE(?, initials),
      phone = COALESCE(?, phone),
      two_factor_enabled = COALESCE(?, two_factor_enabled),
      preferred_language = COALESCE(?, preferred_language),
      timezone = COALESCE(?, timezone),
      password_hash = COALESCE(?, password_hash),
      updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    nextName || null,
    nextName ? makeInitials(nextName) : null,
    b.phone ?? null,
    b.two_factor_enabled === undefined ? null : b.two_factor_enabled ? 1 : 0,
    b.preferred_language ?? null,
    b.timezone ?? null,
    b.new_password ? hashPassword(b.new_password) : null,
    req.user!.id
  );
  res.json({ profile: db.prepare('SELECT id, email, full_name, initials, phone, two_factor_enabled, preferred_language, timezone FROM users WHERE id = ?').get(req.user!.id) });
});

// --- 42 & 43. SECURITY & AUDIT LOGS ---
ownerOpsRouter.get('/security-audit', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const loginHistory = db
    .prepare('SELECT * FROM user_login_history WHERE hotel_id = ? OR user_id = ? ORDER BY id DESC LIMIT 50')
    .all(hotelId, req.user!.id);
  const auditLogs = db
    .prepare('SELECT * FROM audit_logs WHERE hotel_id = ? ORDER BY id DESC LIMIT 100')
    .all(hotelId);
  res.json({ loginHistory, auditLogs });
});

// --- 44. REAL DATA EXPORTS (CSV & JSON) ---
ownerOpsRouter.get('/export/:dataset', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const dataset = req.params.dataset;
  const format = (req.query.format as string) || 'csv';

  let rows: Array<Record<string, unknown>> = [];
  if (dataset === 'properties') {
    rows = db.prepare('SELECT * FROM hotels WHERE lower(owner_email) = lower(?) OR id = ?').all(req.user!.email, hotelId) as Array<Record<string, unknown>>;
  } else if (dataset === 'guests') {
    rows = db.prepare('SELECT * FROM guests WHERE hotel_id = ? ORDER BY id DESC').all(hotelId) as Array<Record<string, unknown>>;
  } else if (dataset === 'bookings') {
    rows = db.prepare('SELECT * FROM reservations WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId) as Array<Record<string, unknown>>;
  } else if (dataset === 'finance') {
    rows = db.prepare('SELECT * FROM transactions WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId) as Array<Record<string, unknown>>;
  } else if (dataset === 'staff') {
    rows = db.prepare('SELECT * FROM staff WHERE hotel_id = ? ORDER BY id DESC').all(hotelId) as Array<Record<string, unknown>>;
  } else if (dataset === 'inventory') {
    rows = db.prepare('SELECT * FROM inventory_items WHERE hotel_id = ? ORDER BY name').all(hotelId) as Array<Record<string, unknown>>;
  } else if (dataset === 'audit') {
    rows = db.prepare('SELECT * FROM audit_logs WHERE hotel_id = ? ORDER BY id DESC').all(hotelId) as Array<Record<string, unknown>>;
  } else {
    res.status(400).json({ error: `Unsupported dataset: ${dataset}` });
    return;
  }

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${dataset}-${hotelId}.json"`);
    res.send(JSON.stringify({ exportedAt: new Date().toISOString(), hotelId, dataset, rows }, null, 2));
    return;
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${dataset}-${hotelId}.csv"`);
  res.send(toCsv(rows));
});

// --- 45. HELPDESK & SUPPORT TICKETS ---
ownerOpsRouter.get('/support-tickets', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const tickets = db.prepare('SELECT * FROM owner_support_tickets WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId);
  res.json({ tickets });
});

ownerOpsRouter.post('/support-tickets', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const b = req.body as Record<string, string>;
  if (!String(b.subject || '').trim() || !String(b.description || '').trim()) {
    res.status(400).json({ error: 'Ticket subject and description are required.' });
    return;
  }
  const id = `TKT-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO owner_support_tickets (id, hotel_id, owner_email, category, priority, subject, description, attachment_url, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Open')`
  ).run(
    id,
    hotelId,
    req.user!.email,
    String(b.category || 'Technical Support'),
    String(b.priority || 'Normal'),
    String(b.subject).trim(),
    String(b.description).trim(),
    String(b.attachment_url || '')
  );
  res.status(201).json({ ticket: db.prepare('SELECT * FROM owner_support_tickets WHERE id = ?').get(id) });
});

ownerOpsRouter.post('/support-tickets/:id/reply', (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const existing = db.prepare('SELECT * FROM owner_support_tickets WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; replies_json: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }
  const { message, status } = req.body as { message?: string; status?: string };
  const replies = JSON.parse(existing.replies_json || '[]') as Array<{ sender: string; message: string; at: string }>;
  if (message?.trim()) {
    replies.push({ sender: req.user!.full_name, message: message.trim(), at: new Date().toISOString() });
  }
  db.prepare('UPDATE owner_support_tickets SET replies_json = ?, status = COALESCE(?, status) WHERE id = ?')
    .run(JSON.stringify(replies), status ?? null, req.params.id);
  res.json({ ticket: db.prepare('SELECT * FROM owner_support_tickets WHERE id = ?').get(req.params.id) });
});

// --- 46. BACKUPS & BUSINESS CONTINUITY ---
ownerOpsRouter.get('/backups', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const backups = db.prepare('SELECT * FROM owner_backups WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId);
  res.json({ backups });
});

ownerOpsRouter.post('/backups', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const snapshot = buildPropertyBackupSnapshot(hotelId);
  const raw = JSON.stringify(snapshot);
  const sizeKb = Math.round((Buffer.byteLength(raw, 'utf8') / 1024) * 100) / 100;
  const recordCount = Object.values(snapshot.collections).reduce((sum, arr) => sum + arr.length, 0);
  const id = `BKP-${Date.now().toString(36).toUpperCase()}`;

  db.prepare(
    `INSERT INTO owner_backups (id, hotel_id, owner_email, backup_type, record_count, file_size_kb, status, notes)
     VALUES (?, ?, ?, 'Full JSON Snapshot', ?, ?, 'Completed', ?)`
  ).run(id, hotelId, req.user!.email, recordCount, sizeKb, String((req.body as { notes?: string })?.notes || 'Manual property snapshot'));

  logAudit(hotelId, 'backup', 'create_backup', `Backup Created: ${id}`, `${recordCount} records (${sizeKb} KB)`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ backup: db.prepare('SELECT * FROM owner_backups WHERE id = ?').get(id) });
});

ownerOpsRouter.get('/backups/:id/download', requireRoles('owner', 'gm', 'super_admin'), (req, res) => {
  const hotelId = getHotelOr400(req, res);
  if (!hotelId) return;
  const snapshot = buildPropertyBackupSnapshot(hotelId);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="property-backup-${hotelId}-${req.params.id}.json"`);
  res.send(JSON.stringify(snapshot, null, 2));
});

function buildPropertyBackupSnapshot(hotelId: string) {
  const hotel = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
  const collections = {
    branches: db.prepare('SELECT * FROM branches WHERE hotel_id = ?').all(hotelId),
    rooms: db.prepare('SELECT * FROM rooms WHERE hotel_id = ?').all(hotelId),
    hostel_beds: db.prepare('SELECT * FROM hostel_beds WHERE hotel_id = ?').all(hotelId),
    guests: db.prepare('SELECT * FROM guests WHERE hotel_id = ?').all(hotelId),
    reservations: db.prepare('SELECT * FROM reservations WHERE hotel_id = ?').all(hotelId),
    transactions: db.prepare('SELECT * FROM transactions WHERE hotel_id = ?').all(hotelId),
    expenses: db.prepare('SELECT * FROM expenses WHERE hotel_id = ?').all(hotelId),
    staff: db.prepare('SELECT * FROM staff WHERE hotel_id = ?').all(hotelId),
    inventory_items: db.prepare('SELECT * FROM inventory_items WHERE hotel_id = ?').all(hotelId),
    vendors: db.prepare('SELECT * FROM vendors WHERE hotel_id = ?').all(hotelId),
    pricing_rules: db.prepare('SELECT * FROM pricing_rules WHERE hotel_id = ?').all(hotelId),
    ota_channels: db.prepare('SELECT * FROM ota_channels WHERE hotel_id = ?').all(hotelId),
    banquet_events: db.prepare('SELECT * FROM banquet_events WHERE hotel_id = ?').all(hotelId),
    offers_coupons: db.prepare('SELECT * FROM offers_coupons WHERE hotel_id = ?').all(hotelId),
    compliance_documents: db.prepare('SELECT * FROM compliance_documents WHERE hotel_id = ?').all(hotelId),
  };
  return { generatedAt: new Date().toISOString(), hotelId, hotel, collections };
}
