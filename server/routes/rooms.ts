import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { requireAuth, requireRoles, resolveHotelId } from '../middleware/auth.ts';

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

roomsRouter.get('/', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ rooms: [], ratePlans: [] }); return; }

  const rooms = db
    .prepare(
      `SELECT r.*,
        (SELECT res.id FROM reservations res WHERE res.hotel_id = r.hotel_id AND res.room_number = r.number AND res.status = 'Checked In' LIMIT 1) as active_res_id,
        (SELECT res.guest_name FROM reservations res WHERE res.hotel_id = r.hotel_id AND res.room_number = r.number AND res.status = 'Checked In' LIMIT 1) as current_guest,
        (SELECT res.checkout_date FROM reservations res WHERE res.hotel_id = r.hotel_id AND res.room_number = r.number AND res.status = 'Checked In' LIMIT 1) as checkout_date
       FROM rooms r WHERE r.hotel_id = ? ORDER BY r.number`
    )
    .all(hotelId);

  const ratePlans = db.prepare('SELECT * FROM rate_plans WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ rooms, ratePlans });
});

roomsRouter.post('/', requireRoles('owner', 'gm', 'manager'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }

  const { number, floor, type, tariff, max_occupancy } = req.body as Record<string, string | number>;
  if (!number || !floor || !type || !tariff) {
    res.status(400).json({ error: 'Room number, floor, category, and tariff are required' });
    return;
  }
  const numStr = String(number).trim();
  if (db.prepare('SELECT id FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, numStr)) {
    res.status(409).json({ error: `Room ${numStr} already exists` });
    return;
  }
  db.prepare(
    `INSERT INTO rooms (hotel_id, number, floor, type, tariff, status, hk_status, max_occupancy)
     VALUES (?, ?, ?, ?, ?, 'available', 'Clean', ?)`
  ).run(hotelId, numStr, String(floor), String(type), Number(tariff), Number(max_occupancy || 2));

  db.prepare('UPDATE hotels SET total_rooms = (SELECT COUNT(*) FROM rooms WHERE hotel_id = ?) WHERE id = ?').run(hotelId, hotelId);
  logAudit(hotelId, 'rooms', 'create', `Room ${numStr} Added`, `${type} • ₹${tariff}/night`, req.user!.full_name, req.user!.role_label);
  const room = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, numStr);
  res.status(201).json({ room });
});

roomsRouter.get('/:number', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(404).json({ error: 'Room not found' }); return; }
  const room = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, req.params.number);
  if (!room) { res.status(404).json({ error: 'Room not found' }); return; }

  const activeReservation = db
    .prepare(
      `SELECT r.*, f.id as folio_id, f.folio_no FROM reservations r LEFT JOIN folios f ON f.reservation_id = r.id
       WHERE r.hotel_id = ? AND r.room_number = ? AND r.status IN ('Checked In', 'Confirmed')
       ORDER BY CASE r.status WHEN 'Checked In' THEN 0 ELSE 1 END LIMIT 1`
    )
    .get(hotelId, req.params.number);

  const hkTasks = db
    .prepare("SELECT * FROM housekeeping_tasks WHERE hotel_id = ? AND room_number = ? AND status != 'Completed' ORDER BY created_at DESC")
    .all(hotelId, req.params.number);

  const maintenance = db
    .prepare("SELECT * FROM maintenance_tickets WHERE hotel_id = ? AND room_number = ? AND status != 'Resolved' ORDER BY created_at DESC")
    .all(hotelId, req.params.number);

  res.json({ room, activeReservation: activeReservation || null, hkTasks, maintenance });
});

roomsRouter.patch('/:number', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const num = req.params.number;
  const existing = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, num) as
    | { number: string; status: string; hk_status: string; tariff: number; type: string; notes: string }
    | undefined;
  if (!existing) { res.status(404).json({ error: 'Room not found' }); return; }

  const { status, hk_status, tariff, type, notes, max_occupancy } = req.body as {
    status?: string; hk_status?: string; tariff?: number; type?: string; notes?: string; max_occupancy?: number;
  };

  const nextStatus = status ?? existing.status;
  let nextHk = hk_status ?? existing.hk_status;
  if (status === 'available') nextHk = 'Clean';
  if (status === 'dirty') nextHk = 'Dirty';
  if (status === 'cleaning') nextHk = 'Cleaning';
  if (status === 'maintenance') nextHk = 'OOO';

  db.prepare(
    `UPDATE rooms SET status = ?, hk_status = ?, tariff = COALESCE(?, tariff), type = COALESCE(?, type),
     notes = COALESCE(?, notes), max_occupancy = COALESCE(?, max_occupancy) WHERE hotel_id = ? AND number = ?`
  ).run(nextStatus, nextHk, tariff ?? null, type ?? null, notes ?? null, max_occupancy ?? null, hotelId, num);

  logAudit(hotelId, 'rooms', 'update', `Room ${num} Updated`, `Status: ${nextStatus} (${nextHk})`, req.user!.full_name, req.user!.role_label);
  const updated = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? AND number = ?').get(hotelId, num);
  res.json({ room: updated });
});

roomsRouter.post('/rate-plans', requireRoles('owner', 'gm', 'manager', 'accounts'), (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { name, room_type, multiplier, start_date, end_date } = req.body as {
    name: string; room_type: string; multiplier: number; start_date: string; end_date: string;
  };
  if (!name || !room_type || !multiplier || !start_date || !end_date) {
    res.status(400).json({ error: 'All rate plan fields are required' });
    return;
  }
  const ins = db
    .prepare(`INSERT INTO rate_plans (hotel_id, name, room_type, multiplier, start_date, end_date, active) VALUES (?, ?, ?, ?, ?, ?, 1)`)
    .run(hotelId, name.trim(), room_type, Number(multiplier), start_date, end_date);
  logAudit(hotelId, 'rooms', 'rate_plan', 'Rate Plan Added', `${name} (${room_type} × ${multiplier})`, req.user!.full_name, req.user!.role_label);
  const plan = db.prepare('SELECT * FROM rate_plans WHERE id = ?').get(Number(ins.lastInsertRowid));
  res.status(201).json({ ratePlan: plan });
});

roomsRouter.patch('/rate-plans/:id/toggle', requireRoles('owner', 'gm', 'manager', 'accounts'), (req, res) => {
  const hotelId = resolveHotelId(req);
  db.prepare('UPDATE rate_plans SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ? AND hotel_id = ?').run(Number(req.params.id), hotelId);
  const plan = db.prepare('SELECT * FROM rate_plans WHERE id = ? AND hotel_id = ?').get(Number(req.params.id), hotelId);
  res.json({ ratePlan: plan });
});
