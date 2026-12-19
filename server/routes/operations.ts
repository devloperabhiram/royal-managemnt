import { Router } from 'express';
import { db, getHotelBusinessDate, logAudit, createNotification } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';
import { triggerN8nAutomation } from '../services/integrations.ts';

export const operationsRouter = Router();
operationsRouter.use(requireAuth);

operationsRouter.get('/inventory', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ items: [], logs: [] }); return; }
  const items = db.prepare('SELECT * FROM inventory_items WHERE hotel_id = ? ORDER BY category, name').all(hotelId);
  const logs = db
    .prepare(
      `SELECT l.*, i.name as item_name, i.unit FROM stock_logs l JOIN inventory_items i ON i.id = l.inventory_item_id
       WHERE l.hotel_id = ? ORDER BY l.id DESC LIMIT 30`
    )
    .all(hotelId);
  res.json({ items, logs });
});

operationsRouter.post('/inventory', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { sku, name, category, unit, current_stock, reorder_level, unit_cost } = req.body as Record<string, string | number>;
  if (!name || !category || !unit) { res.status(400).json({ error: 'Name, category, and unit are required' }); return; }
  const stockVal = Number(current_stock ?? 0);
  const reorderVal = Number(reorder_level ?? 10);
  const costVal = Number(unit_cost ?? 0);
  if (!Number.isFinite(stockVal) || stockVal < 0 || !Number.isFinite(reorderVal) || reorderVal < 0 || !Number.isFinite(costVal) || costVal < 0) {
    res.status(400).json({ error: 'Stock, reorder level, and unit cost must be non-negative.' });
    return;
  }
  const code = String(sku || `INV-${Date.now().toString(36).toUpperCase()}`);
  const ins = db
    .prepare(
      `INSERT INTO inventory_items (hotel_id, sku, name, category, unit, current_stock, reorder_level, unit_cost, last_restocked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(hotelId, code, String(name).trim(), String(category), String(unit), stockVal, reorderVal, costVal, getHotelBusinessDate(hotelId));
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(Number(ins.lastInsertRowid));
  logAudit(hotelId, 'inventory', 'create', `Inventory SKU Added: ${name}`, `Initial stock: ${current_stock || 0} ${unit}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ item });
});

operationsRouter.post('/inventory/:id/adjust', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const id = Number(req.params.id);
  const { change_qty, reason } = req.body as { change_qty: number; reason: string };
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND hotel_id = ?').get(id, hotelId) as
    | { id: number; name: string; current_stock: number; reorder_level: number; unit: string }
    | undefined;
  if (!item) { res.status(404).json({ error: 'Inventory item not found' }); return; }
  const delta = Number(change_qty || 0);
  const newStock = Math.max(0, item.current_stock + delta);
  db.prepare('UPDATE inventory_items SET current_stock = ?, last_restocked = CASE WHEN ? > 0 THEN ? ELSE last_restocked END WHERE id = ? AND hotel_id = ?').run(
    newStock, delta, getHotelBusinessDate(hotelId), id, hotelId
  );
  db.prepare('INSERT INTO stock_logs (hotel_id, inventory_item_id, change_qty, reason, logged_by) VALUES (?, ?, ?, ?, ?)').run(
    hotelId, id, delta, reason || 'Manual adjustment', req.user!.full_name
  );
  if (newStock <= item.reorder_level) {
    createNotification(hotelId, `Low Stock Alert: ${item.name}`, `Stock is now ${newStock} ${item.unit}`, 'inventory');
  }
  logAudit(hotelId, 'inventory', 'adjust', `Stock Adjusted: ${item.name}`, `${delta >= 0 ? '+' : ''}${delta} ${item.unit}`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true, newStock });
});

operationsRouter.get('/purchases', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ vendors: [], orders: [] }); return; }
  const vendors = db.prepare('SELECT * FROM vendors WHERE hotel_id = ? ORDER BY name').all(hotelId);
  const orders = db.prepare('SELECT * FROM purchase_orders WHERE hotel_id = ? ORDER BY created_at DESC').all(hotelId);
  res.json({ vendors, orders });
});

operationsRouter.post('/vendors', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { name, category, contact_person, phone, email, gstin, payment_terms } = req.body as Record<string, string>;
  if (!name || !contact_person || !phone) { res.status(400).json({ error: 'Vendor name, contact person, and phone are required' }); return; }
  const ins = db
    .prepare('INSERT INTO vendors (hotel_id, name, category, contact_person, phone, email, gstin, payment_terms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(hotelId, name, category || 'General', contact_person, phone, email || '', gstin || '', payment_terms || 'Net 15');
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(Number(ins.lastInsertRowid));
  res.status(201).json({ vendor });
});

operationsRouter.post('/purchases/orders', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { vendor_id, items, expected_date } = req.body as {
    vendor_id: number;
    items: Array<{ inventory_item_id: number; qty: number; unit_cost?: number }>;
    expected_date?: string;
  };
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ? AND hotel_id = ?').get(Number(vendor_id), hotelId) as { id: number; name: string } | undefined;
  if (!vendor || !items || items.length === 0) { res.status(400).json({ error: 'Valid vendor and items are required' }); return; }

  let totalAmount = 0;
  const enrichedItems = items.map(it => {
    const inv = db.prepare('SELECT id, name, unit_cost FROM inventory_items WHERE id = ? AND hotel_id = ?').get(it.inventory_item_id, hotelId) as
      | { id: number; name: string; unit_cost: number }
      | undefined;
    const rawCost = Number(it.unit_cost ?? inv?.unit_cost ?? 100);
    const cost = Number.isFinite(rawCost) && rawCost >= 0 ? rawCost : 0;
    const qty = Math.max(1, Math.min(10000, Math.floor(Number(it.qty || 1))));
    totalAmount += cost * qty;
    return { inventory_item_id: it.inventory_item_id, name: inv?.name || 'Item', qty, unit_cost: cost };
  });

  const poId = `PO-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO purchase_orders (id, hotel_id, vendor_id, vendor_name, items_json, total_amount, status, expected_date, created_by)
     VALUES (?, ?, ?, ?, ?, ?, 'Ordered', ?, ?)`
  ).run(poId, hotelId, vendor.id, vendor.name, JSON.stringify(enrichedItems), totalAmount, expected_date || getHotelBusinessDate(hotelId), req.user!.full_name);

  logAudit(hotelId, 'purchases', 'create', `Purchase Order Issued: ${poId}`, `${vendor.name} • ₹${totalAmount}`, req.user!.full_name, req.user!.role_label);
  const order = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
  res.status(201).json({ order });
});

operationsRouter.post('/purchases/orders/:id/receive', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; vendor_name: string; items_json: string; total_amount: number; status: string }
    | undefined;
  if (!po) { res.status(404).json({ error: 'Purchase order not found' }); return; }
  if (po.status === 'Received') { res.status(409).json({ error: 'GRN already processed' }); return; }

  const items = JSON.parse(po.items_json) as Array<{ inventory_item_id: number; name: string; qty: number; unit_cost: number }>;
  const today = getHotelBusinessDate(hotelId);

  for (const it of items) {
    db.prepare('UPDATE inventory_items SET current_stock = current_stock + ?, unit_cost = ?, last_restocked = ? WHERE id = ? AND hotel_id = ?').run(
      it.qty, it.unit_cost, today, it.inventory_item_id, hotelId
    );
    db.prepare('INSERT INTO stock_logs (hotel_id, inventory_item_id, change_qty, reason, reference_id, logged_by) VALUES (?, ?, ?, ?, ?, ?)').run(
      hotelId, it.inventory_item_id, it.qty, `GRN Receipt (${po.vendor_name})`, po.id, req.user!.full_name
    );
  }

  db.prepare("UPDATE purchase_orders SET status = 'Received', received_date = ? WHERE id = ? AND hotel_id = ?").run(today, po.id, hotelId);

  const expId = `EXP-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    `INSERT INTO expenses (id, hotel_id, category, vendor, amount, payment_mode, reference_no, notes, recorded_by, expense_date)
     VALUES (?, ?, 'Purchase GRN', ?, ?, 'Hotel Current A/C (NEFT)', ?, ?, ?, ?)`
  ).run(expId, hotelId, po.vendor_name, po.total_amount, po.id, `Auto-logged from GRN ${po.id}`, req.user!.full_name, today);

  logAudit(hotelId, 'purchases', 'grn', `GRN Received: ${po.id}`, `${po.vendor_name} • Inventory restocked`, req.user!.full_name, req.user!.role_label);
  res.json({ ok: true });
});

operationsRouter.get('/maintenance', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ tickets: [] }); return; }
  const tickets = db
    .prepare(
      `SELECT * FROM maintenance_tickets WHERE hotel_id = ? ORDER BY CASE status WHEN 'Open' THEN 0 WHEN 'In Progress' THEN 1 ELSE 2 END,
       CASE priority WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 ELSE 2 END, created_at DESC`
    )
    .all(hotelId);
  res.json({ tickets });
});

operationsRouter.post('/maintenance', async (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { room_number, location, category, title, description, priority, block_room_ooo, assigned_to } = req.body as {
    room_number?: string; location?: string; category: string; title: string; description?: string;
    priority?: string; block_room_ooo?: boolean; assigned_to?: string;
  };
  if (!title || !category) { res.status(400).json({ error: 'Ticket title and category are required' }); return; }

  const id = `MT-${Date.now().toString(36).toUpperCase()}`;
  const loc = location || (room_number ? `Room ${room_number}` : 'Common Area');
  const ooo = block_room_ooo && room_number ? 1 : 0;

  db.prepare(
    `INSERT INTO maintenance_tickets (id, hotel_id, room_number, location, category, title, description, priority, block_room_ooo, assigned_to, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open')`
  ).run(id, hotelId, room_number || null, loc, category, title, description || '', priority || 'Normal', ooo, assigned_to || 'Engineering');

  if (ooo && room_number) {
    db.prepare("UPDATE rooms SET status = 'maintenance', hk_status = 'OOO', notes = ? WHERE hotel_id = ? AND number = ? AND status != 'occupied'").run(
      title, hotelId, room_number
    );
  }

  logAudit(hotelId, 'maintenance', 'create', `Maintenance Ticket ${id}`, `${loc}: ${title}`, req.user!.full_name, req.user!.role_label);
  await triggerN8nAutomation('maintenance.created', { hotelId, ticketId: id, location: loc, title, priority: priority || 'Normal' });
  const ticket = db.prepare('SELECT * FROM maintenance_tickets WHERE id = ?').get(id);
  res.status(201).json({ ticket });
});

operationsRouter.patch('/maintenance/:id', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const { status } = req.body as { status: string };
  const ticket = db.prepare('SELECT * FROM maintenance_tickets WHERE id = ? AND hotel_id = ?').get(req.params.id, hotelId) as
    | { id: string; room_number: string | null; title: string; block_room_ooo: number }
    | undefined;
  if (!ticket) { res.status(404).json({ error: 'Ticket not found' }); return; }
  const resolvedAt = status === 'Resolved' ? new Date().toISOString() : null;
  db.prepare('UPDATE maintenance_tickets SET status = ?, resolved_at = COALESCE(?, resolved_at) WHERE id = ? AND hotel_id = ?').run(
    status, resolvedAt, ticket.id, hotelId
  );

  if (status === 'Resolved' && ticket.room_number && ticket.block_room_ooo) {
    db.prepare("UPDATE rooms SET status = 'dirty', hk_status = 'Dirty', notes = 'Post-maintenance clean required' WHERE hotel_id = ? AND number = ? AND status = 'maintenance'").run(
      hotelId, ticket.room_number
    );
    db.prepare(
      `INSERT INTO housekeeping_tasks (id, hotel_id, room_number, task_type, assigned_staff, priority, status, notes)
       VALUES (?, ?, ?, 'Post Maintenance Sanitization', 'Housekeeping Desk', 'High', 'Pending', 'Released from OOO')`
    ).run(`HK-${Date.now().toString(36).toUpperCase()}`, hotelId, ticket.room_number);
  }

  logAudit(hotelId, 'maintenance', 'update', `Ticket ${ticket.id} → ${status}`, ticket.title, req.user!.full_name, req.user!.role_label);
  const updated = db.prepare('SELECT * FROM maintenance_tickets WHERE id = ?').get(ticket.id);
  res.json({ ticket: updated });
});
