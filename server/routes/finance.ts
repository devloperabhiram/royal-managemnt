import { Router } from 'express';
import { db, getHotelBusinessDate, addDays, logAudit } from '../db/client.ts';
import { requireAuth, requireRoles, resolveHotelId } from '../middleware/auth.ts';
import { recordShiftPayment, recordShiftPettyCash } from '../services/shiftHelper.ts';

export const financeRouter = Router();
financeRouter.use(requireAuth);

financeRouter.get('/overview', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.json({ transactions: [], expenses: [], folios: [], settings: null, activeShift: null, totals: { totalReceipts: 0, totalExpenses: 0, netCashflow: 0 } });
    return;
  }

  const transactions = db.prepare('SELECT * FROM transactions WHERE hotel_id = ? ORDER BY created_at DESC, id DESC LIMIT 100').all(hotelId);
  const expenses = db.prepare('SELECT * FROM expenses WHERE hotel_id = ? ORDER BY created_at DESC, id DESC LIMIT 100').all(hotelId);
  const openFolios = db
    .prepare(
      `SELECT f.*, r.nights, r.advance_paid, r.checkin_date, r.checkout_date,
         COALESCE((SELECT SUM(fi.amount) FROM folio_items fi WHERE fi.folio_id = f.id), 0) as subtotal,
         COALESCE((SELECT SUM(fi.gst_amount) FROM folio_items fi WHERE fi.folio_id = f.id), 0) as gst_total
       FROM folios f JOIN reservations r ON r.id = f.reservation_id
       WHERE f.hotel_id = ?
       ORDER BY CASE f.status WHEN 'Open' THEN 0 ELSE 1 END, f.id DESC`
    )
    .all(hotelId);

  const settings = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
  const activeShift = db.prepare("SELECT * FROM shifts WHERE hotel_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(hotelId) || null;

  const totalReceipts = (
    db.prepare("SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt'").get(hotelId) as { s: number }
  ).s;
  const totalExpenses = (db.prepare('SELECT COALESCE(SUM(amount), 0) as s FROM expenses WHERE hotel_id = ?').get(hotelId) as { s: number }).s;

  res.json({
    transactions,
    expenses,
    folios: openFolios,
    settings,
    activeShift,
    totals: { totalReceipts, totalExpenses, netCashflow: totalReceipts - totalExpenses },
  });
});

financeRouter.post('/invoice', requireRoles('owner', 'gm', 'manager', 'accounts', 'front_desk', 'pos'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }

  const { room_number, room_charges, fb_charges, other_charges, gst_rate, payment_mode } = req.body as {
    room_number: string; room_charges: number; fb_charges: number; other_charges: number; gst_rate: number; payment_mode: string;
  };

  const rCharge = Number(room_charges ?? 0);
  const fCharge = Number(fb_charges ?? 0);
  const oCharge = Number(other_charges ?? 0);
  const rate = Number(gst_rate ?? 12);
  if (
    !Number.isFinite(rCharge) || rCharge < 0 ||
    !Number.isFinite(fCharge) || fCharge < 0 ||
    !Number.isFinite(oCharge) || oCharge < 0 ||
    !Number.isFinite(rate) || rate < 0 || rate > 28
  ) {
    res.status(400).json({ error: 'Charges must be non-negative finite amounts and GST rate between 0% and 28%.' });
    return;
  }
  const subtotal = rCharge + fCharge + oCharge;
  if (subtotal <= 0) {
    res.status(400).json({ error: 'Total invoice subtotal must be greater than zero.' });
    return;
  }
  const gstAmt = Math.round((subtotal * rate) / 100);
  const grandTotal = subtotal + gstAmt;

  const folio = db
    .prepare("SELECT * FROM folios WHERE hotel_id = ? AND room_number = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
    .get(hotelId, room_number) as { id: number; reservation_id: string; guest_name: string } | undefined;

  const guestName = folio?.guest_name || `Room ${room_number} Guest`;
  const invNo = `INV-${Date.now().toString(36).toUpperCase()}`;
  const txnId = `TXN-${Date.now().toString(36).toUpperCase()}`;
  const shiftId = recordShiftPayment(hotelId, payment_mode || 'UPI', grandTotal);

  if (folio) {
    if (Number(fb_charges) > 0) {
      db.prepare("INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, 'fb', 'Manual F&B Billing', ?, ?, ?, ?)").run(
        folio.id, Number(fb_charges), rate, Math.round((Number(fb_charges) * rate) / 100), req.user!.full_name
      );
    }
    if (Number(other_charges) > 0) {
      db.prepare("INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, 'misc', 'Laundry & Misc Services', ?, ?, ?, ?)").run(
        folio.id, Number(other_charges), rate, Math.round((Number(other_charges) * rate) / 100), req.user!.full_name
      );
    }
    db.prepare('UPDATE reservations SET advance_paid = advance_paid + ? WHERE id = ?').run(grandTotal, folio.reservation_id);
  }

  db.prepare(
    `INSERT INTO transactions (id, hotel_id, folio_id, reservation_id, shift_id, guest_name, ref_code, method, amount, tx_type, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Receipt', 'Settled', ?)`
  ).run(txnId, hotelId, folio?.id ?? null, folio?.reservation_id ?? null, shiftId, guestName, invNo, payment_mode || 'UPI', grandTotal, `GST Tax Invoice ${invNo}`);

  logAudit(hotelId, 'finance', 'invoice', `GST Tax Invoice Issued: ${invNo}`, `Room ${room_number} (${guestName}) • ₹${grandTotal}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ ok: true, invoiceNo: invNo, txnId, grandTotal, subtotal, gstAmt });
});

financeRouter.post('/expenses', requireRoles('owner', 'gm', 'manager', 'accounts'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }

  const { category, vendor, amount, payment_mode, reference_no, notes } = req.body as {
    category: string; vendor: string; amount: number; payment_mode: string; reference_no?: string; notes?: string;
  };
  const amt = Number(amount);
  if (!category || !vendor || !Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: 'Category, vendor, and a positive finite amount are required' });
    return;
  }
  const shiftId = payment_mode === 'Petty Cash' ? recordShiftPettyCash(hotelId, amt) : null;
  const id = `EXP-${Date.now().toString(36).toUpperCase()}`;
  const today = getHotelBusinessDate(hotelId);
  db.prepare(
    `INSERT INTO expenses (id, hotel_id, category, vendor, amount, payment_mode, shift_id, reference_no, notes, recorded_by, expense_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, hotelId, category, vendor.trim(), amt, payment_mode || 'Petty Cash', shiftId, reference_no || id, notes || '', req.user!.full_name, today);

  logAudit(hotelId, 'finance', 'expense', `Expense Recorded: ₹${amt}`, `${category} • ${vendor}`, req.user!.full_name, req.user!.role_label);
  const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  res.status(201).json({ expense });
});

financeRouter.post('/night-audit/run', requireRoles('owner', 'gm', 'manager', 'accounts', 'front_desk'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const currentBizDate = getHotelBusinessDate(hotelId);
  const nextBizDate = addDays(currentBizDate, 1);

  const pendingDepartures = db
    .prepare("SELECT COUNT(*) as c FROM reservations WHERE hotel_id = ? AND checkout_date <= ? AND status = 'Checked In'")
    .get(hotelId, currentBizDate) as { c: number };

  const inHouseFolios = db
    .prepare(
      `SELECT f.id as folio_id, r.room_number, r.room_type, r.nightly_rate
       FROM folios f JOIN reservations r ON r.id = f.reservation_id
       WHERE f.hotel_id = ? AND f.status = 'Open' AND r.status = 'Checked In'`
    )
    .all(hotelId) as Array<{ folio_id: number; room_number: string; room_type: string; nightly_rate: number }>;

  let postedCount = 0;
  let totalNightlyPosted = 0;
  for (const f of inHouseFolios) {
    const rate = f.nightly_rate >= 7500 ? 18 : 12;
    const gst = Math.round((f.nightly_rate * rate) / 100);
    db.prepare(`INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, 'room', ?, ?, ?, ?, 'Night Audit')`).run(
      f.folio_id, `Nightly Room Charge (${currentBizDate}) - Rm ${f.room_number}`, f.nightly_rate, rate, gst
    );
    postedCount++;
    totalNightlyPosted += f.nightly_rate + gst;
  }

  db.prepare('UPDATE hotels SET business_date = ? WHERE id = ?').run(nextBizDate, hotelId);

  logAudit(hotelId, 'finance', 'night_audit', `Night Audit Completed (${currentBizDate})`, `Posted ${postedCount} room entries (₹${totalNightlyPosted}).`, req.user!.full_name, req.user!.role_label);

  res.json({
    ok: true,
    auditedDate: currentBizDate,
    nextBusinessDate: nextBizDate,
    postedCount,
    totalNightlyPosted,
    pendingDeparturesWarning: pendingDepartures.c,
  });
});
