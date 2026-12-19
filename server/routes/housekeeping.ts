import { Router } from 'express';
import { db, getHotelBusinessDate, logAudit } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';

export const housekeepingRouter = Router();
housekeepingRouter.use(requireAuth);

housekeepingRouter.get('/', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ tasks: [], staff: [], rooms: [], lostAndFound: [] }); return; }

  const tasks = db
    .prepare(
      `SELECT * FROM housekeeping_tasks WHERE hotel_id = ?
       ORDER BY CASE status WHEN 'Pending' THEN 0 WHEN 'In Progress' THEN 1 WHEN 'Inspection' THEN 2 ELSE 3 END,
       CASE priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 ELSE 2 END, created_at DESC`
    )
    .all(hotelId);
  const staff = db.prepare("SELECT * FROM staff WHERE hotel_id = ? AND department = 'Housekeeping' ORDER BY id").all(hotelId);
  const rooms = db.prepare('SELECT number, floor, type, status, hk_status, notes FROM rooms WHERE hotel_id = ? ORDER BY number').all(hotelId);
  const lostAndFound = db.prepare('SELECT * FROM lost_and_found WHERE hotel_id = ? ORDER BY id DESC').all(hotelId);
  res.json({ tasks, staff, rooms, lostAndFound });
});

housekeepingRouter.post('/tasks', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { room_number, task_type, assigned_staff, priority, notes } = req.body as Record<string, string>;
  if (!room_number || !task_type || !assigned_staff) {
    res.status(400).json({ error: 'Room number, task type, and staff assignment are required' });
    return;
  }
  const cleanPriority = priority?.includes('Urgent') ? 'Urgent' : priority || 'Normal';
  const id = `HK-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO housekeeping_tasks (id, hotel_id, room_number, task_type, assigned_staff, priority, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`
  ).run(id, hotelId, room_number, task_type, assigned_staff, cleanPriority, notes || '');

  db.prepare("UPDATE rooms SET status = 'cleaning', hk_status = 'Cleaning' WHERE hotel_id = ? AND number = ? AND status IN ('available', 'dirty')").run(hotelId, room_number);
  logAudit(hotelId, 'housekeeping', 'create', `HK Task Created: Room ${room_number}`, `${task_type} → ${assigned_staff}`, req.user!.full_name, req.user!.role_label);

  const task = db.prepare('SELECT * FROM housekeeping_tasks WHERE id = ?').get(id);
  res.status(201).json({ task });
});

housekeepingRouter.patch('/tasks/:id', (req, res) => {
  const hotelId = resolveHotelId(req);
  const { status } = req.body as { status: string };
  const task = db.prepare('SELECT * FROM housekeeping_tasks WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; room_number: string; task_type: string; assigned_staff: string }
    | undefined;
  if (!task) { res.status(404).json({ error: 'Task not found' }); return; }

  const completedAt = status === 'Completed' ? new Date().toISOString() : null;
  db.prepare('UPDATE housekeeping_tasks SET status = ?, completed_at = COALESCE(?, completed_at) WHERE id = ?').run(status, completedAt, task.id);

  if (status === 'In Progress') {
    db.prepare("UPDATE rooms SET hk_status = 'Cleaning', status = CASE WHEN status IN ('dirty','available') THEN 'cleaning' ELSE status END WHERE hotel_id = ? AND number = ?").run(hotelId, task.room_number);
  } else if (status === 'Inspection') {
    db.prepare("UPDATE rooms SET hk_status = 'Inspection' WHERE hotel_id = ? AND number = ?").run(hotelId, task.room_number);
  } else if (status === 'Completed') {
    db.prepare("UPDATE rooms SET hk_status = 'Clean', status = CASE WHEN status IN ('dirty','cleaning') THEN 'available' ELSE status END, notes = NULL WHERE hotel_id = ? AND number = ?").run(hotelId, task.room_number);
  }

  logAudit(hotelId, 'housekeeping', 'update', `Room ${task.room_number} HK → ${status}`, `${task.task_type} (${task.assigned_staff})`, req.user!.full_name, req.user!.role_label);
  const updated = db.prepare('SELECT * FROM housekeeping_tasks WHERE id = ?').get(task.id);
  res.json({ task: updated });
});

housekeepingRouter.post('/minibar', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { room_number, item_name, amount } = req.body as { room_number: string; item_name: string; amount: number };
  const amt = Number(amount);
  if (!room_number || !item_name || !Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: 'Room number, item, and a positive amount are required' });
    return;
  }
  const folio = db
    .prepare("SELECT id, guest_name FROM folios WHERE hotel_id = ? AND room_number = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
    .get(hotelId, room_number) as { id: number; guest_name: string } | undefined;

  if (!folio) { res.status(404).json({ error: `No active guest folio for Room ${room_number}` }); return; }
  db.prepare(`INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, 'minibar', ?, ?, 18, ?, ?)`).run(
    folio.id, `Minibar: ${item_name}`, amt, Math.round(amt * 0.18), req.user!.full_name
  );
  logAudit(hotelId, 'housekeeping', 'minibar', `Minibar Posted: Room ${room_number}`, `${item_name} (₹${amt})`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ ok: true });
});

housekeepingRouter.post('/lost-found', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { room_number, item_name, found_by, notes } = req.body as Record<string, string>;
  if (!item_name || !found_by) { res.status(400).json({ error: 'Item name and finder are required' }); return; }
  const ins = db
    .prepare('INSERT INTO lost_and_found (hotel_id, room_number, item_name, found_by, found_date, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(hotelId, room_number || 'Lobby', item_name, found_by, getHotelBusinessDate(hotelId), 'Stored', notes || '');
  const record = db.prepare('SELECT * FROM lost_and_found WHERE id = ?').get(Number(ins.lastInsertRowid));
  res.status(201).json({ record });
});

housekeepingRouter.patch('/lost-found/:id', (req, res) => {
  const hotelId = resolveHotelId(req);
  const { status, claimed_by } = req.body as { status: string; claimed_by?: string };
  db.prepare('UPDATE lost_and_found SET status = ?, claimed_by = COALESCE(?, claimed_by) WHERE id = ? AND hotel_id = ?').run(
    status, claimed_by ?? null, Number(req.params.id), hotelId
  );
  const record = db.prepare('SELECT * FROM lost_and_found WHERE id = ?').get(Number(req.params.id));
  res.json({ record });
});
