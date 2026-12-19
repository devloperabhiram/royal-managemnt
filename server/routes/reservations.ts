import { Router } from 'express';
import { db, getHotelBusinessDate, logAudit, createNotification } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';
import { recordShiftPayment } from '../services/shiftHelper.ts';
import { escapeHtml, sendEmailViaResend, triggerN8nAutomation } from '../services/integrations.ts';

export const reservationsRouter = Router();
reservationsRouter.use(requireAuth);

function calcNights(checkin: string, checkout: string): number {
  const d1 = new Date(checkin + 'T00:00:00Z').getTime();
  const d2 = new Date(checkout + 'T00:00:00Z').getTime();
  return Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
}

function hasOverlap(hotelId: string, roomNumber: string, checkin: string, checkout: string, excludeResId?: string): boolean {
  const row = db
    .prepare(
      `SELECT id FROM reservations
       WHERE hotel_id = ? AND room_number = ?
         AND status IN ('Confirmed', 'Checked In')
         AND id != COALESCE(?, '')
         AND checkin_date < ?
         AND checkout_date > ?
       LIMIT 1`
    )
    .get(hotelId, roomNumber, excludeResId ?? null, checkout, checkin);
  return Boolean(row);
}

reservationsRouter.get('/', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ reservations: [], total: 0 }); return; }

  const status = (req.query.status as string) || '';
  const q = ((req.query.q as string) || '').trim();
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)));
  const offset = Math.max(0, Number(req.query.offset || 0));

  let where = 'WHERE r.hotel_id = ?';
  const params: (string | number)[] = [hotelId];
  if (status && status !== 'All') { where += ' AND r.status = ?'; params.push(status); }
  if (q) {
    where += ' AND (r.id LIKE ? OR r.guest_name LIKE ? OR r.room_number LIKE ? OR r.guest_phone LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const countSql = 'SELECT COUNT(*) as c FROM reservations r ' + where;
  const rowsSql =
    'WITH paged AS (SELECT r.* FROM reservations r ' +
    where +
    ' ORDER BY r.checkin_date DESC, r.created_at DESC LIMIT ? OFFSET ?) ' +
    'SELECT p.*, f.id as folio_id, f.folio_no, f.status as folio_status, ' +
    'COALESCE((SELECT SUM(fi.amount + fi.gst_amount) FROM folio_items fi WHERE fi.folio_id = f.id), p.nightly_rate * p.nights) as gross_total ' +
    'FROM paged p LEFT JOIN folios f ON f.reservation_id = p.id ORDER BY p.checkin_date DESC, p.created_at DESC';

  const totalRow = db.prepare(countSql).get(...params) as { c: number };
  const reservations = db.prepare(rowsSql).all(...params, limit, offset);
  res.json({ reservations, total: totalRow.c, limit, offset });
});

reservationsRouter.get('/availability', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ availableRooms: [] }); return; }
  const checkin = (req.query.checkin as string) || getHotelBusinessDate(hotelId);
  const checkout = (req.query.checkout as string) || checkin;
  const category = (req.query.category as string) || '';

  const allRooms = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? ORDER BY number').all(hotelId) as Array<{
    number: string; floor: string; type: string; tariff: number; status: string;
  }>;

  const available = allRooms.filter(r => {
    if (r.status === 'maintenance') return false;
    if (category && category !== 'All' && r.type !== category) return false;
    return !hasOverlap(hotelId, r.number, checkin, checkout);
  });

  res.json({ availableRooms: available });
});

reservationsRouter.post('/', async (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }

  const {
    guest_name, guest_phone, guest_email, room_number, room_type,
    checkin_date, checkout_date, source, advance_paid, payment_method, arrival_time, notes,
  } = req.body as Record<string, string | number>;

  if (!guest_name || !guest_phone || !checkin_date || !checkout_date) {
    res.status(400).json({ error: 'Guest name, phone, check-in, and check-out dates are required' });
    return;
  }

  let selectedRoomNum = String(room_number || '').trim();
  if (!selectedRoomNum) {
    const candidates = db
      .prepare("SELECT number, type, tariff, status FROM rooms WHERE hotel_id = ? AND status != 'maintenance' AND (? = '' OR type = ?) ORDER BY number")
      .all(hotelId, String(room_type || ''), String(room_type || '')) as Array<{ number: string; type: string; tariff: number; status: string }>;
    const found = candidates.find(c => !hasOverlap(hotelId, c.number, String(checkin_date), String(checkout_date)));
    if (!found) { res.status(409).json({ error: 'No available room matches these dates and category' }); return; }
    selectedRoomNum = found.number;
  } else {
    const roomCheck = db.prepare('SELECT status FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, selectedRoomNum) as { status: string } | undefined;
    if (!roomCheck) { res.status(404).json({ error: `Room ${selectedRoomNum} does not exist` }); return; }
    if (roomCheck.status === 'maintenance') { res.status(409).json({ error: `Room ${selectedRoomNum} is Out-of-Order` }); return; }
    if (hasOverlap(hotelId, selectedRoomNum, String(checkin_date), String(checkout_date))) {
      res.status(409).json({ error: `Room ${selectedRoomNum} already has an overlapping booking` });
      return;
    }
  }

  const roomRow = db.prepare('SELECT type, tariff FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, selectedRoomNum) as { type: string; tariff: number };
  const nights = calcNights(String(checkin_date), String(checkout_date));
  const rawAdvance = Number(advance_paid ?? 0);
  if (!Number.isFinite(rawAdvance) || rawAdvance < 0) {
    res.status(400).json({ error: 'Advance payment cannot be negative or invalid.' });
    return;
  }
  const advance = rawAdvance;

  let guest = db.prepare('SELECT id FROM guests WHERE hotel_id = ? AND phone = ?').get(hotelId, String(guest_phone).trim()) as { id: number } | undefined;
  if (!guest) {
    const gIns = db
      .prepare('INSERT INTO guests (hotel_id, full_name, phone, email, loyalty_tier, total_stays, total_spend) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(hotelId, String(guest_name).trim(), String(guest_phone).trim(), String(guest_email || ''), 'Regular', advance);
    guest = { id: Number(gIns.lastInsertRowid) };
  }

  const resId = `BK-${Date.now().toString(36).toUpperCase()}`;
  const totalEst = roomRow.tariff * nights;
  const payStatus = advance >= totalEst ? 'Paid' : advance > 0 ? 'Partial' : 'Unpaid';

  db.prepare(
    `INSERT INTO reservations (id, hotel_id, guest_id, guest_name, guest_phone, guest_email, room_number, room_type, checkin_date, checkout_date, nights, nightly_rate, source, status, advance_paid, payment_status, arrival_time, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', ?, ?, ?, ?)`
  ).run(
    resId, hotelId, guest.id, String(guest_name).trim(), String(guest_phone).trim(), String(guest_email || ''),
    selectedRoomNum, roomRow.type, String(checkin_date), String(checkout_date), nights, roomRow.tariff,
    String(source || 'Direct Web'), advance, payStatus, String(arrival_time || '14:00'), String(notes || '')
  );

  if (String(checkin_date) === getHotelBusinessDate(hotelId)) {
    db.prepare("UPDATE rooms SET status = 'reserved' WHERE hotel_id = ? AND number = ? AND status = 'available'").run(hotelId, selectedRoomNum);
  }

  if (advance > 0) {
    const method = String(payment_method || 'UPI');
    const shiftId = recordShiftPayment(hotelId, method, advance);
    const txnId = `TXN-${Date.now().toString(36).toUpperCase()}`;
    db.prepare(
      `INSERT INTO transactions (id, hotel_id, reservation_id, shift_id, guest_name, ref_code, method, amount, tx_type, status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Receipt', 'Settled', 'Reservation advance deposit')`
    ).run(txnId, hotelId, resId, shiftId, String(guest_name).trim(), resId, method, advance);
  }

  if (guest_email) {
    await sendEmailViaResend({
      to: String(guest_email),
      subject: `Booking Confirmed (${resId})`,
      html: `<p>Dear ${escapeHtml(guest_name)}, your reservation <strong>${escapeHtml(resId)}</strong> for Room ${escapeHtml(selectedRoomNum)} (${escapeHtml(checkin_date)} to ${escapeHtml(checkout_date)}) is confirmed.</p>`,
    });
  }
  await triggerN8nAutomation('booking.created', { hotelId, resId, guestName: guest_name, roomNumber: selectedRoomNum });

  logAudit(hotelId, 'reservations', 'create', `New Reservation ${resId}`, `${guest_name} • Room ${selectedRoomNum} (${nights} nights)`, req.user!.full_name, req.user!.role_label);
  const created = db.prepare('SELECT * FROM reservations WHERE id = ?').get(resId);
  res.status(201).json({ reservation: created });
});

reservationsRouter.post('/walkin', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }

  const { guest_name, guest_phone, id_type, id_number, room_number, nights, payment_method, amount_paid } = req.body as Record<string, string | number>;
  if (!guest_name || !guest_phone || !room_number) {
    res.status(400).json({ error: 'Guest name, phone, and room number are required' });
    return;
  }

  const room = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, String(room_number)) as
    | { number: string; type: string; tariff: number; status: string }
    | undefined;
  if (!room) { res.status(404).json({ error: 'Room not found' }); return; }
  if (room.status !== 'available' && room.status !== 'reserved') {
    res.status(409).json({ error: `Room ${room.number} is ${room.status} and cannot be checked in` });
    return;
  }

  const today = getHotelBusinessDate(hotelId);
  const numNights = Math.max(1, Math.min(365, Math.floor(Number(nights || 1))));
  const d = new Date(today + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + numNights);
  const checkoutDate = d.toISOString().slice(0, 10);
  const rawPaid = Number(amount_paid ?? 0);
  if (!Number.isFinite(rawPaid) || rawPaid < 0) {
    res.status(400).json({ error: 'Payment amount cannot be negative or invalid.' });
    return;
  }
  const paid = rawPaid;

  let guest = db.prepare('SELECT id FROM guests WHERE hotel_id = ? AND phone = ?').get(hotelId, String(guest_phone).trim()) as { id: number } | undefined;
  if (!guest) {
    const gIns = db
      .prepare('INSERT INTO guests (hotel_id, full_name, phone, id_type, id_number, loyalty_tier, total_stays, total_spend) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run(hotelId, String(guest_name).trim(), String(guest_phone).trim(), String(id_type || 'Aadhaar Card'), String(id_number || ''), 'Regular', paid);
    guest = { id: Number(gIns.lastInsertRowid) };
  } else {
    db.prepare('UPDATE guests SET total_stays = total_stays + 1, total_spend = total_spend + ? WHERE id = ?').run(paid, guest.id);
  }

  const resId = `WLK-${Date.now().toString(36).toUpperCase()}`;
  const totalRoom = room.tariff * numNights;
  const gstRate = room.tariff >= 7500 ? 18 : 12;
  const payStatus = paid >= totalRoom ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid';

  db.prepare(
    `INSERT INTO reservations (id, hotel_id, guest_id, guest_name, guest_phone, room_number, room_type, checkin_date, checkout_date, nights, nightly_rate, source, status, advance_paid, payment_status, arrival_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Walk-in', 'Checked In', ?, ?, 'Now')`
  ).run(resId, hotelId, guest.id, String(guest_name).trim(), String(guest_phone).trim(), room.number, room.type, today, checkoutDate, numNights, room.tariff, paid, payStatus);

  db.prepare("UPDATE rooms SET status = 'occupied', hk_status = 'Clean', notes = NULL WHERE hotel_id = ? AND number = ?").run(hotelId, room.number);

  const folioNo = `FOL-${Date.now().toString(36).toUpperCase()}`;
  const fIns = db
    .prepare('INSERT INTO folios (hotel_id, folio_no, reservation_id, guest_id, guest_name, room_number, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(hotelId, folioNo, resId, guest.id, String(guest_name).trim(), room.number, 'Open');
  const folioId = Number(fIns.lastInsertRowid);

  db.prepare('INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    folioId, 'room', `${room.type} (${numNights} Night${numNights > 1 ? 's' : ''})`, totalRoom, gstRate, Math.round((totalRoom * gstRate) / 100), req.user!.full_name
  );

  if (paid > 0) {
    const method = String(payment_method || 'UPI');
    const shiftId = recordShiftPayment(hotelId, method, paid);
    const txnId = `TXN-${Date.now().toString(36).toUpperCase()}`;
    db.prepare(
      `INSERT INTO transactions (id, hotel_id, folio_id, reservation_id, shift_id, guest_name, ref_code, method, amount, tx_type, status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Receipt', 'Settled', 'Walk-in check-in settlement')`
    ).run(txnId, hotelId, folioId, resId, shiftId, String(guest_name).trim(), resId, method, paid);
  }

  logAudit(hotelId, 'frontdesk', 'checkin', `Walk-in Check-In: Room ${room.number}`, `${guest_name} checked in for ${numNights} night(s)`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ reservationId: resId, folioId, roomNumber: room.number });
});

reservationsRouter.post('/:id/checkin', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const resRow = db.prepare('SELECT * FROM reservations WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; guest_id: number; guest_name: string; room_number: string; room_type: string; nights: number; nightly_rate: number; status: string }
    | undefined;

  if (!resRow) { res.status(404).json({ error: 'Reservation not found' }); return; }
  if (resRow.status !== 'Confirmed') { res.status(409).json({ error: `Cannot check in a reservation with status "${resRow.status}"` }); return; }

  const room = db.prepare('SELECT status FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, resRow.room_number) as { status: string } | undefined;
  if (room && room.status === 'maintenance') { res.status(409).json({ error: `Room ${resRow.room_number} is under maintenance.` }); return; }

  const { id_type, id_number } = req.body as { id_type?: string; id_number?: string };
  if (id_type || id_number) {
    db.prepare('UPDATE guests SET id_type = COALESCE(?, id_type), id_number = COALESCE(?, id_number) WHERE id = ? AND hotel_id = ?').run(
      id_type ?? null, id_number ?? null, resRow.guest_id, hotelId
    );
  }

  db.prepare("UPDATE reservations SET status = 'Checked In' WHERE id = ? AND hotel_id = ?").run(resRow.id, hotelId);
  db.prepare("UPDATE rooms SET status = 'occupied', hk_status = 'Clean', notes = NULL WHERE hotel_id = ? AND number = ?").run(hotelId, resRow.room_number);

  let folio = db.prepare('SELECT id FROM folios WHERE reservation_id = ? AND hotel_id = ?').get(resRow.id, hotelId) as { id: number } | undefined;
  if (!folio) {
    const fIns = db
      .prepare('INSERT INTO folios (hotel_id, folio_no, reservation_id, guest_id, guest_name, room_number, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(hotelId, `FOL-${Date.now().toString(36).toUpperCase()}`, resRow.id, resRow.guest_id, resRow.guest_name, resRow.room_number, 'Open');
    folio = { id: Number(fIns.lastInsertRowid) };
    const subtotal = resRow.nightly_rate * resRow.nights;
    const gstRate = resRow.nightly_rate >= 7500 ? 18 : 12;
    db.prepare('INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      folio.id, 'room', `${resRow.room_type} (${resRow.nights} Night${resRow.nights > 1 ? 's' : ''})`, subtotal, gstRate, Math.round((subtotal * gstRate) / 100), req.user!.full_name
    );
  }

  logAudit(hotelId, 'frontdesk', 'checkin', `Arrival Checked In: ${resRow.guest_name}`, `Room ${resRow.room_number} occupied (${resRow.id})`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true, folioId: folio.id });
});

reservationsRouter.post('/:id/room-move', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { new_room_number, reason } = req.body as { new_room_number?: string; reason?: string };
  const resRow = db.prepare('SELECT * FROM reservations WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; room_number: string; status: string; checkin_date: string; checkout_date: string; guest_name: string }
    | undefined;

  if (!resRow) { res.status(404).json({ error: 'Reservation not found' }); return; }
  if (!new_room_number) { res.status(400).json({ error: 'Target room number is required' }); return; }

  const targetRoom = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, new_room_number) as
    | { number: string; type: string; tariff: number; status: string }
    | undefined;
  if (!targetRoom) { res.status(404).json({ error: 'Target room not found' }); return; }
  if (targetRoom.status === 'maintenance' || targetRoom.status === 'occupied') {
    res.status(409).json({ error: `Room ${new_room_number} is currently ${targetRoom.status}` });
    return;
  }
  if (hasOverlap(hotelId, new_room_number, resRow.checkin_date, resRow.checkout_date, resRow.id)) {
    res.status(409).json({ error: `Room ${new_room_number} has an overlapping reservation` });
    return;
  }

  const oldRoom = resRow.room_number;
  db.prepare('UPDATE reservations SET room_number = ?, room_type = ? WHERE id = ? AND hotel_id = ?').run(targetRoom.number, targetRoom.type, resRow.id, hotelId);
  db.prepare('UPDATE folios SET room_number = ? WHERE reservation_id = ? AND hotel_id = ?').run(targetRoom.number, resRow.id, hotelId);

  if (resRow.status === 'Checked In') {
    db.prepare("UPDATE rooms SET status = 'dirty', hk_status = 'Dirty', notes = 'Guest moved rooms' WHERE hotel_id = ? AND number = ?").run(hotelId, oldRoom);
    db.prepare("UPDATE rooms SET status = 'occupied', hk_status = 'Clean' WHERE hotel_id = ? AND number = ?").run(hotelId, targetRoom.number);
  } else {
    db.prepare("UPDATE rooms SET status = 'available' WHERE hotel_id = ? AND number = ? AND status = 'reserved'").run(hotelId, oldRoom);
  }

  logAudit(hotelId, 'frontdesk', 'room_move', `Room Move: ${oldRoom} → ${targetRoom.number}`, `${resRow.guest_name} (${reason || 'Guest request'})`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true, newRoom: targetRoom.number });
});

reservationsRouter.post('/:id/checkout', async (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { payment_method, settle_amount } = req.body as { payment_method?: string; settle_amount?: number };
  const resRow = db.prepare('SELECT * FROM reservations WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; guest_id: number; guest_name: string; guest_email: string; room_number: string; status: string; advance_paid: number }
    | undefined;

  if (!resRow) { res.status(404).json({ error: 'Reservation not found' }); return; }
  if (resRow.status !== 'Checked In') { res.status(409).json({ error: 'Only Checked In guests can be checked out' }); return; }

  const folio = db.prepare('SELECT * FROM folios WHERE reservation_id = ? AND hotel_id = ?').get(resRow.id, hotelId) as { id: number; folio_no: string } | undefined;
  const items = folio ? (db.prepare('SELECT * FROM folio_items WHERE folio_id = ?').all(folio.id) as Array<{ amount: number; gst_amount: number }>) : [];
  const grossTotal = items.reduce((s, i) => s + i.amount + i.gst_amount, 0);
  const balanceDue = Math.max(0, grossTotal - resRow.advance_paid);
  const rawSettle = settle_amount !== undefined ? Number(settle_amount) : balanceDue;
  if (!Number.isFinite(rawSettle) || rawSettle < 0) {
    res.status(400).json({ error: 'Settlement amount cannot be negative or invalid.' });
    return;
  }
  const finalPay = rawSettle;
  const invNo = `INV-${Date.now().toString(36).toUpperCase()}`;

  if (finalPay > 0) {
    const method = payment_method || 'UPI';
    const shiftId = recordShiftPayment(hotelId, method, finalPay);
    const txnId = `TXN-${Date.now().toString(36).toUpperCase()}`;
    db.prepare(
      `INSERT INTO transactions (id, hotel_id, folio_id, reservation_id, shift_id, guest_name, ref_code, method, amount, tx_type, status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Receipt', 'Settled', 'Checkout folio settlement')`
    ).run(txnId, hotelId, folio?.id ?? null, resRow.id, shiftId, resRow.guest_name, invNo, method, finalPay);
  }

  if (folio) {
    db.prepare("UPDATE folios SET status = 'Settled', invoice_no = ?, settled_at = datetime('now') WHERE id = ?").run(invNo, folio.id);
  }
  db.prepare("UPDATE reservations SET status = 'Checked Out', payment_status = 'Paid', advance_paid = advance_paid + ? WHERE id = ?").run(finalPay, resRow.id);
  db.prepare("UPDATE guests SET total_spend = total_spend + ? WHERE id = ?").run(finalPay, resRow.guest_id);
  db.prepare("UPDATE rooms SET status = 'dirty', hk_status = 'Dirty', notes = 'Checkout turnover pending' WHERE hotel_id = ? AND number = ?").run(hotelId, resRow.room_number);

  const hkId = `HK-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO housekeeping_tasks (id, hotel_id, room_number, task_type, assigned_staff, priority, status, notes)
     VALUES (?, ?, ?, 'Post Checkout Full Clean', 'Housekeeping Desk', 'High', 'Pending', 'Auto-created on checkout')`
  ).run(hkId, hotelId, resRow.room_number);

  if (resRow.guest_email) {
    await sendEmailViaResend({
      to: resRow.guest_email,
      subject: `Checkout Invoice ${invNo}`,
      html: `<p>Thank you for staying with us, ${resRow.guest_name}. Your Tax Invoice <strong>${invNo}</strong> (Total ₹${grossTotal}) has been settled.</p>`,
    });
  }
  await triggerN8nAutomation('guest.checkout', { hotelId, resId: resRow.id, invoiceNo: invNo, grossTotal });

  logAudit(hotelId, 'frontdesk', 'checkout', `Guest Checkout: ${resRow.guest_name}`, `Room ${resRow.room_number} vacated • Invoice ${invNo}`, req.user!.full_name, req.user!.role_label);
  createNotification(hotelId, `Turnover Required: Room ${resRow.room_number}`, `${resRow.guest_name} checked out. Task ${hkId} assigned.`, 'hk');

  res.json({ ok: true, invoiceNo: invNo, folioId: folio?.id ?? null, grossTotal, paidNow: finalPay });
});

reservationsRouter.patch('/:id/cancel', (req, res) => {
  const hotelId = resolveHotelId(req);
  const resRow = db.prepare('SELECT * FROM reservations WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; room_number: string; status: string; guest_name: string }
    | undefined;
  if (!resRow) { res.status(404).json({ error: 'Reservation not found' }); return; }
  const nextStatus = req.body?.no_show ? 'No-Show' : 'Cancelled';
  db.prepare('UPDATE reservations SET status = ? WHERE id = ? AND hotel_id = ?').run(nextStatus, resRow.id, hotelId);
  db.prepare("UPDATE rooms SET status = 'available' WHERE hotel_id = ? AND number = ? AND status = 'reserved'").run(hotelId, resRow.room_number);
  logAudit(hotelId, 'reservations', 'cancel', `Booking ${nextStatus}: ${resRow.id}`, `${resRow.guest_name} (Room ${resRow.room_number})`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true, status: nextStatus });
});

reservationsRouter.get('/:id/folio', (req, res) => {
  const hotelId = resolveHotelId(req);
  const resRow = db.prepare('SELECT * FROM reservations WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId);
  if (!resRow) { res.status(404).json({ error: 'Reservation not found' }); return; }
  const folio = db.prepare('SELECT * FROM folios WHERE reservation_id = ? AND hotel_id = ?').get(req.params.id, hotelId) as { id: number } | undefined;
  const items = folio ? db.prepare('SELECT * FROM folio_items WHERE folio_id = ? ORDER BY id').all(folio.id) : [];
  const payments = db.prepare('SELECT * FROM transactions WHERE reservation_id = ? AND hotel_id = ? ORDER BY created_at DESC').all(req.params.id, hotelId);
  const property = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
  const guest = db.prepare('SELECT * FROM guests WHERE id = (SELECT guest_id FROM reservations WHERE id = ?)').get(req.params.id);
  res.json({ reservation: resRow, folio: folio || null, items, payments, property, guest });
});

reservationsRouter.post('/:id/folio/items', (req, res) => {
  const hotelId = resolveHotelId(req);
  const { category, description, amount, gst_rate } = req.body as { category: string; description: string; amount: number; gst_rate?: number };
  const folio = db.prepare('SELECT id FROM folios WHERE reservation_id = ? AND hotel_id = ?').get(req.params.id, hotelId) as { id: number } | undefined;
  if (!folio) { res.status(404).json({ error: 'No open folio found for this reservation' }); return; }
  const amt = Number(amount || 0);
  const rate = Number(gst_rate ?? 12);
  const gstAmt = Math.round((amt * rate) / 100);
  db.prepare('INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    folio.id, category || 'misc', description, amt, rate, gstAmt, req.user!.full_name
  );
  logAudit(hotelId, 'finance', 'folio_post', 'Charge Posted to Folio', `${description} (₹${amt}) on ${req.params.id}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ ok: true });
});
