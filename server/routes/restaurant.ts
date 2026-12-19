import { Router } from 'express';
import { db, logAudit, createNotification } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';
import { recordShiftPayment } from '../services/shiftHelper.ts';

export const restaurantRouter = Router();
restaurantRouter.use(requireAuth);

restaurantRouter.get('/', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ tables: [], menu: [], orders: [], inHouseRooms: [] }); return; }

  const tables = db.prepare('SELECT * FROM restaurant_tables WHERE hotel_id = ? ORDER BY table_no').all(hotelId);
  const menu = db.prepare('SELECT * FROM menu_items WHERE hotel_id = ? ORDER BY category, name').all(hotelId);
  const orders = db
    .prepare(
      `SELECT * FROM kitchen_orders WHERE hotel_id = ? ORDER BY CASE status WHEN 'New' THEN 0 WHEN 'Preparing' THEN 1 WHEN 'Ready' THEN 2 WHEN 'Served' THEN 3 ELSE 4 END, created_at DESC`
    )
    .all(hotelId);
  const inHouseRooms = db
    .prepare(
      `SELECT r.number, f.id as folio_id, f.guest_name, f.reservation_id
       FROM rooms r JOIN folios f ON f.room_number = r.number AND f.hotel_id = r.hotel_id AND f.status = 'Open'
       WHERE r.hotel_id = ? AND r.status = 'occupied' ORDER BY r.number`
    )
    .all(hotelId);
  res.json({ tables, menu, orders, inHouseRooms });
});

restaurantRouter.post('/tables', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { table_no, zone, capacity } = req.body as { table_no: string; zone: string; capacity?: number };
  if (!table_no || !zone) { res.status(400).json({ error: 'Table number and zone are required' }); return; }
  db.prepare('INSERT INTO restaurant_tables (hotel_id, table_no, zone, capacity, status) VALUES (?, ?, ?, ?, ?)').run(
    hotelId, table_no.trim(), zone.trim(), Number(capacity || 4), 'Available'
  );
  res.status(201).json({ ok: true });
});

restaurantRouter.post('/menu', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { name, category, price, is_veg } = req.body as { name: string; category: string; price: number; is_veg?: boolean };
  const parsedPrice = Number(price);
  if (!name || !category || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    res.status(400).json({ error: 'Dish name, category, and positive price are required' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO menu_items (hotel_id, name, category, price, is_veg, available) VALUES (?, ?, ?, ?, ?, 1)')
    .run(hotelId, name.trim(), category, parsedPrice, is_veg === false ? 0 : 1);
  const item = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(ins.lastInsertRowid));
  res.status(201).json({ item });
});

restaurantRouter.post('/kot', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }

  const { order_type, table_no, room_number, guest_name, items } = req.body as {
    order_type: 'Dine-In' | 'Room Service';
    table_no?: string;
    room_number?: string;
    guest_name?: string;
    items: Array<{ menu_item_id: number; qty: number }>;
  };

  if (!items || items.length === 0) { res.status(400).json({ error: 'Select at least one menu item' }); return; }

  let subtotal = 0;
  const lineItems: Array<{ name: string; qty: number; price: number }> = [];

  for (const entry of items) {
    const m = db.prepare('SELECT * FROM menu_items WHERE id = ? AND hotel_id = ?').get(entry.menu_item_id, hotelId) as
      | { id: number; name: string; price: number; inventory_item_id: number | null; deduct_qty: number }
      | undefined;
    if (!m) continue;
    const qty = Math.max(1, Math.min(200, Math.floor(Number(entry.qty || 1))));
    subtotal += m.price * qty;
    lineItems.push({ name: m.name, qty, price: m.price });

    if (m.inventory_item_id && m.deduct_qty > 0) {
      const deductTotal = m.deduct_qty * qty;
      db.prepare('UPDATE inventory_items SET current_stock = MAX(0, current_stock - ?) WHERE id = ? AND hotel_id = ?').run(
        deductTotal, m.inventory_item_id, hotelId
      );
      const inv = db.prepare('SELECT name, current_stock, reorder_level, unit FROM inventory_items WHERE id = ?').get(m.inventory_item_id) as
        | { name: string; current_stock: number; reorder_level: number; unit: string }
        | undefined;
      if (inv) {
        db.prepare('INSERT INTO stock_logs (hotel_id, inventory_item_id, change_qty, reason, logged_by) VALUES (?, ?, ?, ?, ?)').run(
          hotelId, m.inventory_item_id, -deductTotal, `KOT Consumption (${m.name})`, req.user!.full_name
        );
        if (inv.current_stock <= inv.reorder_level) {
          createNotification(hotelId, `Low Stock Alert: ${inv.name}`, `Stock fell to ${inv.current_stock.toFixed(1)} ${inv.unit}.`, 'inventory');
        }
      }
    }
  }

  const gstAmount = Math.round(subtotal * 0.05);
  const totalAmount = subtotal + gstAmount;
  const kotId = `KOT-${Date.now().toString(36).toUpperCase()}`;

  let resolvedGuest = guest_name?.trim() || 'Walk-in Dining Guest';
  let reservationId: string | null = null;
  if (order_type === 'Room Service' && room_number) {
    const folio = db
      .prepare("SELECT reservation_id, guest_name FROM folios WHERE hotel_id = ? AND room_number = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
      .get(hotelId, room_number) as { reservation_id: string; guest_name: string } | undefined;
    if (folio) { reservationId = folio.reservation_id; resolvedGuest = folio.guest_name; }
  }

  db.prepare(
    `INSERT INTO kitchen_orders (id, hotel_id, order_type, table_no, room_number, reservation_id, guest_name, items_json, subtotal, gst_amount, total_amount, status, payment_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New', 'Open')`
  ).run(kotId, hotelId, order_type, table_no || null, room_number || null, reservationId, resolvedGuest, JSON.stringify(lineItems), subtotal, gstAmount, totalAmount);

  if (order_type === 'Dine-In' && table_no) {
    db.prepare("UPDATE restaurant_tables SET status = 'Occupied', current_kot_id = ? WHERE hotel_id = ? AND table_no = ?").run(kotId, hotelId, table_no);
  }

  logAudit(hotelId, 'restaurant', 'kot_create', `Kitchen Order ${kotId}`, `${order_type} • ₹${totalAmount}`, req.user!.full_name, req.user!.role_label);
  const created = db.prepare('SELECT * FROM kitchen_orders WHERE id = ?').get(kotId);
  res.status(201).json({ order: created });
});

restaurantRouter.patch('/kot/:id/status', (req, res) => {
  const hotelId = resolveHotelId(req);
  const { status } = req.body as { status: string };
  db.prepare('UPDATE kitchen_orders SET status = ? WHERE id = ? AND hotel_id = ?').run(status, req.params.id, hotelId);
  const order = db.prepare('SELECT * FROM kitchen_orders WHERE id = ?').get(req.params.id);
  res.json({ order });
});

restaurantRouter.post('/kot/:id/post-to-folio', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { room_number } = req.body as { room_number?: string };
  const kot = db.prepare('SELECT * FROM kitchen_orders WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; room_number: string | null; table_no: string | null; subtotal: number; gst_amount: number; total_amount: number; payment_status: string }
    | undefined;

  if (!kot) { res.status(404).json({ error: 'KOT not found' }); return; }
  if (kot.payment_status !== 'Open') { res.status(409).json({ error: 'KOT already settled or posted' }); return; }

  const targetRoom = room_number || kot.room_number;
  if (!targetRoom) { res.status(400).json({ error: 'Room number is required' }); return; }

  const folio = db
    .prepare("SELECT id, reservation_id, guest_name FROM folios WHERE hotel_id = ? AND room_number = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
    .get(hotelId, targetRoom) as { id: number; reservation_id: string; guest_name: string } | undefined;

  if (!folio) { res.status(404).json({ error: `No active Checked-In folio for Room ${targetRoom}` }); return; }

  db.prepare(`INSERT INTO folio_items (folio_id, category, description, amount, gst_rate, gst_amount, posted_by) VALUES (?, 'fb', ?, ?, 5, ?, 'Restaurant POS')`).run(
    folio.id, `Restaurant Dining (${kot.id})`, kot.subtotal, kot.gst_amount
  );

  db.prepare("UPDATE kitchen_orders SET status = 'Billed', payment_status = 'Posted to Folio', room_number = ?, reservation_id = ? WHERE id = ?").run(
    targetRoom, folio.reservation_id, kot.id
  );
  if (kot.table_no) {
    db.prepare("UPDATE restaurant_tables SET status = 'Available', current_kot_id = NULL WHERE hotel_id = ? AND table_no = ?").run(hotelId, kot.table_no);
  }

  const txnId = `TXN-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO transactions (id, hotel_id, folio_id, reservation_id, guest_name, ref_code, method, amount, tx_type, status, note)
     VALUES (?, ?, ?, ?, ?, ?, 'Room Charge', ?, 'Posted', 'Posted', 'Restaurant POS posted to folio')`
  ).run(txnId, hotelId, folio.id, folio.reservation_id, `${folio.guest_name} (Rm ${targetRoom})`, kot.id, kot.total_amount);

  logAudit(hotelId, 'restaurant', 'post_folio', `${kot.id} Posted to Room ${targetRoom}`, `₹${kot.total_amount} added to folio`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true });
});

restaurantRouter.post('/kot/:id/settle', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { payment_method } = req.body as { payment_method?: string };
  const kot = db.prepare('SELECT * FROM kitchen_orders WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; guest_name: string; table_no: string | null; total_amount: number; payment_status: string }
    | undefined;

  if (!kot) { res.status(404).json({ error: 'KOT not found' }); return; }
  if (kot.payment_status !== 'Open') { res.status(409).json({ error: 'KOT already settled' }); return; }

  const method = payment_method || 'UPI';
  const shiftId = recordShiftPayment(hotelId, method, kot.total_amount);
  const txnId = `TXN-${Date.now().toString(36).toUpperCase()}`;

  db.prepare(
    `INSERT INTO transactions (id, hotel_id, shift_id, guest_name, ref_code, method, amount, tx_type, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Receipt', 'Settled', 'Restaurant direct settlement')`
  ).run(txnId, hotelId, shiftId, kot.guest_name, kot.id, method, kot.total_amount);

  db.prepare("UPDATE kitchen_orders SET status = 'Billed', payment_status = 'Settled' WHERE id = ?").run(kot.id);
  if (kot.table_no) {
    db.prepare("UPDATE restaurant_tables SET status = 'Available', current_kot_id = NULL WHERE hotel_id = ? AND table_no = ?").run(hotelId, kot.table_no);
  }

  logAudit(hotelId, 'restaurant', 'settle', `KOT Settled: ${kot.id}`, `₹${kot.total_amount} via ${method}`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true, txnId });
});
