import { Router } from 'express';
import { db, getHotelBusinessDate, addDays } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/summary', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.json({
      businessDate: new Date().toISOString().slice(0, 10),
      hotelName: null,
      kpis: {
        totalRooms: 0, occupiedCount: 0, availableCount: 0, dirtyCount: 0, cleaningCount: 0,
        maintenanceCount: 0, reservedCount: 0, occupancyRate: 0, adr: 0, revpar: 0, todayRevenue: 0, openMaintenance: 0,
      },
      deptBreakdown: {},
      sourceMix: [],
      rooms: [],
      arrivals: [],
      departures: [],
      transactions: [],
      hkTasks: [],
      hkStaff: [],
      activities: [],
      notifications: [],
      chartSeries: [],
    });
    return;
  }

  const hotel = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId) as { hotel_name: string } | undefined;
  const windowParam = (req.query.range as string) || '7d';
  const today = getHotelBusinessDate(hotelId);

  const rooms = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? ORDER BY number').all(hotelId) as Array<{
    number: string; floor: string; type: string; tariff: number; status: string; hk_status: string; notes: string | null;
  }>;

  const totalRooms = rooms.length;
  const occupiedCount = rooms.filter(r => r.status === 'occupied').length;
  const availableCount = rooms.filter(r => r.status === 'available').length;
  const dirtyCount = rooms.filter(r => r.status === 'dirty').length;
  const cleaningCount = rooms.filter(r => r.status === 'cleaning').length;
  const maintenanceCount = rooms.filter(r => r.status === 'maintenance').length;
  const reservedCount = rooms.filter(r => r.status === 'reserved').length;

  const occupancyRate = totalRooms > 0 ? Number(((occupiedCount / totalRooms) * 100).toFixed(1)) : 0;

  const activeReservations = db
    .prepare(
      `SELECT id, guest_name, room_number, checkin_date, checkout_date, status, payment_status
       FROM reservations WHERE hotel_id = ? AND status IN ('Checked In', 'Confirmed')`
    )
    .all(hotelId) as Array<{
      id: string; guest_name: string; room_number: string; checkin_date: string; checkout_date: string; status: string; payment_status: string;
    }>;

  const resByRoom = new Map<string, (typeof activeReservations)[0]>();
  for (const r of activeReservations) {
    if (!resByRoom.has(r.room_number) || r.status === 'Checked In') resByRoom.set(r.room_number, r);
  }

  const enrichedRooms = rooms.map(r => {
    const resMatch = resByRoom.get(r.number);
    return {
      ...r,
      guest: resMatch ? resMatch.guest_name : r.status === 'dirty' ? 'Turnover pending' : r.notes || null,
      reservation_id: resMatch?.id || null,
      checkout: resMatch?.checkout_date || null,
    };
  });

  const arrivals = db
    .prepare(
      `SELECT r.*, COALESCE(f.id, 0) as folio_id
       FROM reservations r LEFT JOIN folios f ON f.reservation_id = r.id
       WHERE r.hotel_id = ? AND r.checkin_date = ? AND r.status != 'Cancelled'
       ORDER BY CASE r.status WHEN 'Confirmed' THEN 0 WHEN 'Checked In' THEN 1 ELSE 2 END, r.id DESC`
    )
    .all(hotelId, today);

  const departures = db
    .prepare(
      `SELECT r.*, f.id as folio_id,
         COALESCE((SELECT SUM(fi.amount + fi.gst_amount) FROM folio_items fi WHERE fi.folio_id = f.id), r.nightly_rate * r.nights) as bill_total
       FROM reservations r LEFT JOIN folios f ON f.reservation_id = r.id
       WHERE r.hotel_id = ? AND r.checkout_date = ? AND r.status IN ('Checked In', 'Checked Out')
       ORDER BY CASE r.status WHEN 'Checked In' THEN 0 ELSE 1 END, r.id DESC`
    )
    .all(hotelId, today);

  const txRows = db.prepare('SELECT * FROM transactions WHERE hotel_id = ? ORDER BY created_at DESC, id DESC LIMIT 12').all(hotelId);

  const todayReceiptsRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt' AND date(created_at) = date('now')`
    )
    .get(hotelId) as { total: number };

  const deptRows = db
    .prepare(
      `SELECT fi.category, COALESCE(SUM(fi.amount), 0) as total
       FROM folio_items fi JOIN folios f ON f.id = fi.folio_id
       WHERE f.hotel_id = ? GROUP BY fi.category`
    )
    .all(hotelId) as Array<{ category: string; total: number }>;

  const deptMap: Record<string, number> = { room: 0, fb: 0, laundry: 0, spa: 0, minibar: 0, misc: 0 };
  for (const d of deptRows) {
    if (d.category in deptMap) deptMap[d.category] += d.total;
  }

  const occupiedTariffSum = rooms.filter(r => r.status === 'occupied').reduce((sum, r) => sum + r.tariff, 0);
  const adr = occupiedCount > 0 ? Math.round(occupiedTariffSum / occupiedCount) : 0;
  const revpar = totalRooms > 0 ? Math.round(occupiedTariffSum / totalRooms) : 0;
  const todayRevenue = todayReceiptsRow.total;

  const sourceRows = db
    .prepare(`SELECT source, COUNT(*) as cnt FROM reservations WHERE hotel_id = ? AND status != 'Cancelled' GROUP BY source`)
    .all(hotelId);

  const hkTasks = db
    .prepare(`SELECT * FROM housekeeping_tasks WHERE hotel_id = ? ORDER BY CASE priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 ELSE 2 END, created_at DESC`)
    .all(hotelId);
  const hkStaff = db.prepare(`SELECT * FROM staff WHERE hotel_id = ? AND department = 'Housekeeping' ORDER BY id`).all(hotelId);

  const activities = db.prepare(`SELECT * FROM audit_logs WHERE hotel_id = ? ORDER BY id DESC LIMIT 12`).all(hotelId);
  const notifications = db.prepare(`SELECT * FROM notifications WHERE hotel_id = ? ORDER BY id DESC LIMIT 15`).all(hotelId);
  const openMaintenance = (
    db.prepare(`SELECT COUNT(*) as c FROM maintenance_tickets WHERE hotel_id = ? AND status != 'Resolved'`).get(hotelId) as { c: number }
  ).c;

  // Real historical daily receipts chart series (no fabricated synthetic revenue)
  const daysCount = windowParam === '30d' ? 30 : 7;
  const chartSeries = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const dStr = addDays(today, -i);
    const revRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) as total FROM transactions WHERE hotel_id = ? AND tx_type = 'Receipt' AND date(created_at) = ?")
      .get(hotelId, dStr) as { total: number };
    const occCountDay = (
      db
        .prepare("SELECT COUNT(DISTINCT room_number) as c FROM reservations WHERE hotel_id = ? AND status IN ('Confirmed', 'Checked In', 'Checked Out') AND checkin_date <= ? AND checkout_date > ?")
        .get(hotelId, dStr, dStr) as { c: number }
    ).c;
    const occPct = totalRooms > 0 ? Math.round((occCountDay / totalRooms) * 100) : 0;
    chartSeries.push({ date: dStr, label: i === 0 ? 'Today' : dStr.slice(5), revenue: revRow.total, occupancy: i === 0 ? occupancyRate : occPct });
  }

  res.json({
    businessDate: today,
    hotelName: hotel?.hotel_name || null,
    kpis: {
      totalRooms, occupiedCount, availableCount, dirtyCount, cleaningCount,
      maintenanceCount, reservedCount, occupancyRate, adr, revpar, todayRevenue, openMaintenance,
    },
    deptBreakdown: deptMap,
    sourceMix: sourceRows,
    rooms: enrichedRooms,
    arrivals,
    departures,
    transactions: txRows,
    hkTasks,
    hkStaff,
    activities,
    notifications,
    chartSeries,
  });
});

dashboardRouter.post('/notifications/read-all', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (hotelId) db.prepare('UPDATE notifications SET is_read = 1 WHERE hotel_id = ?').run(hotelId);
  res.json({ ok: true });
});

dashboardRouter.patch('/notifications/:id/read', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (hotelId) db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND hotel_id = ?').run(Number(req.params.id), hotelId);
  res.json({ ok: true });
});

dashboardRouter.get('/search', (req, res) => {
  const hotelId = resolveHotelId(req);
  const q = ((req.query.q as string) || '').trim();
  if (!q || !hotelId) {
    res.json({ rooms: [], reservations: [], guests: [], transactions: [] });
    return;
  }
  const like = `%${q}%`;
  const rooms = db.prepare(`SELECT number, floor, type, status, tariff FROM rooms WHERE hotel_id = ? AND (number LIKE ? OR type LIKE ?) LIMIT 5`).all(hotelId, like, like);
  const reservations = db.prepare(`SELECT id, guest_name, room_number, status, checkin_date, checkout_date FROM reservations WHERE hotel_id = ? AND (id LIKE ? OR guest_name LIKE ? OR room_number LIKE ?) LIMIT 5`).all(hotelId, like, like, like);
  const guests = db.prepare(`SELECT id, full_name, phone, city, loyalty_tier FROM guests WHERE hotel_id = ? AND (full_name LIKE ? OR phone LIKE ? OR city LIKE ?) LIMIT 5`).all(hotelId, like, like, like);
  const transactions = db.prepare(`SELECT id, guest_name, method, amount, ref_code FROM transactions WHERE hotel_id = ? AND (id LIKE ? OR guest_name LIKE ? OR ref_code LIKE ?) LIMIT 5`).all(hotelId, like, like, like);
  res.json({ rooms, reservations, guests, transactions });
});
