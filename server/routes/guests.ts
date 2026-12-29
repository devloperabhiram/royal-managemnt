import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';
import { parseDobAndCalculateAge } from '../services/verificationEngine.ts';

export const guestsRouter = Router();
guestsRouter.use(requireAuth);

guestsRouter.get('/', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ guests: [], total: 0 }); return; }

  const q = ((req.query.q as string) || '').trim();
  const tier = ((req.query.tier as string) || '').trim();
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)));
  const offset = Math.max(0, Number(req.query.offset || 0));

  let where = 'WHERE hotel_id = ?';
  const params: (string | number)[] = [hotelId];
  if (q) {
    where += ' AND (full_name LIKE ? OR phone LIKE ? OR email LIKE ? OR city LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (tier && tier !== 'All') {
    where += ' AND loyalty_tier = ?';
    params.push(tier);
  }

  const countSql = 'SELECT COUNT(*) as c FROM guests ' + where;
  const rowsSql = 'SELECT * FROM guests ' + where + ' ORDER BY total_spend DESC, id DESC LIMIT ? OFFSET ?';
  const totalRow = db.prepare(countSql).get(...params) as { c: number };
  const guests = db.prepare(rowsSql).all(...params, limit, offset);
  res.json({ guests, total: totalRow.c, limit, offset });
});

guestsRouter.get('/:id', (req, res) => {
  const hotelId = resolveHotelId(req);
  const guestId = Number(req.params.id);
  const guest = db.prepare('SELECT * FROM guests WHERE id = ? AND hotel_id = ?').get(guestId, hotelId);
  if (!guest) { res.status(404).json({ error: 'Guest not found' }); return; }
  const stays = db.prepare('SELECT * FROM reservations WHERE guest_id = ? AND hotel_id = ? ORDER BY checkin_date DESC').all(guestId, hotelId);
  const folios = db
    .prepare(
      `SELECT f.*, COALESCE((SELECT SUM(amount + gst_amount) FROM folio_items WHERE folio_id = f.id), 0) as total_billed
       FROM folios f WHERE f.guest_id = ? AND f.hotel_id = ? ORDER BY f.created_at DESC`
    )
    .all(guestId, hotelId);
  res.json({ guest, stays, folios });
});

guestsRouter.post('/', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.status(400).json({ error: 'Hotel context required' }); return; }
  const {
    full_name, phone, email, city, id_type, id_number, loyalty_tier, preferences, company_name, gstin,
    dob, gender, address, pincode, post_office, district, state,
  } = req.body as Record<string, string>;
  if (!full_name || !phone) { res.status(400).json({ error: 'Guest name and phone are required' }); return; }

  let normalizedDob = '';
  if (dob && dob.trim()) {
    const ageCheck = parseDobAndCalculateAge(dob);
    if (!ageCheck.valid || ageCheck.age === undefined) {
      res.status(400).json({ error: ageCheck.error });
      return;
    }
    if (ageCheck.age < 18) {
      res.status(403).json({
        ageRevoked: true,
        error: `Age not enough to check-in (Guest is ${ageCheck.age} years old — minimum 18 required). Check-in revoked.`,
      });
      return;
    }
    normalizedDob = ageCheck.isoDob!;
  }

  const ins = db
    .prepare(
      `INSERT INTO guests (hotel_id, full_name, phone, email, city, id_type, id_number, dob, gender, address, pincode, post_office, district, state, loyalty_tier, preferences, company_name, gstin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      hotelId, full_name.trim(), phone.trim(), email || '', city || district || '', id_type || 'Aadhaar Card', id_number || '',
      normalizedDob, gender || '', address || '', pincode || '', post_office || '', district || '', state || '',
      loyalty_tier || 'Regular', preferences || '', company_name || '', gstin || ''
    );

  const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(Number(ins.lastInsertRowid));
  logAudit(hotelId, 'guests', 'create', `Guest Profile Added: ${full_name}`, `${loyalty_tier || 'Regular'} Tier • ${phone}`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ guest });
});

guestsRouter.patch('/:id', (req, res) => {
  const hotelId = resolveHotelId(req);
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM guests WHERE id = ? AND hotel_id = ?').get(id, hotelId) as
    | { full_name: string; id_type: string; id_number: string; dob?: string; id_locked?: number }
    | undefined;
  if (!existing) { res.status(404).json({ error: 'Guest not found' }); return; }

  const {
    full_name, phone, email, city, id_type, id_number, loyalty_tier,
    preferences, company_name, gstin, is_blacklisted, blacklist_reason, notes,
    dob, gender, address, pincode, post_office, district, state,
  } = req.body as Record<string, string | number | boolean>;

  if (existing.id_locked) {
    const changingName = full_name !== undefined && String(full_name).trim() !== '' && String(full_name).trim() !== existing.full_name;
    const changingType = id_type !== undefined && String(id_type).trim() !== '' && String(id_type).trim() !== existing.id_type;
    const changingNum = id_number !== undefined && String(id_number).trim() !== '' && String(id_number).trim() !== existing.id_number;
    const changingDob = dob !== undefined && String(dob).trim() !== '' && String(dob).trim() !== (existing.dob || '');
    if (changingName || changingType || changingNum || changingDob) {
      res.status(403).json({
        error: 'Verified identity fields (Name, ID Type, ID Number, DOB) are locked and non-editable after verification.',
      });
      return;
    }
  }

  db.prepare(
    `UPDATE guests SET
      full_name = COALESCE(?, full_name), phone = COALESCE(?, phone), email = COALESCE(?, email),
      city = COALESCE(?, city), id_type = COALESCE(?, id_type), id_number = COALESCE(?, id_number),
      dob = COALESCE(?, dob), gender = COALESCE(?, gender), address = COALESCE(?, address),
      pincode = COALESCE(?, pincode), post_office = COALESCE(?, post_office),
      district = COALESCE(?, district), state = COALESCE(?, state),
      loyalty_tier = COALESCE(?, loyalty_tier), preferences = COALESCE(?, preferences),
      company_name = COALESCE(?, company_name), gstin = COALESCE(?, gstin),
      is_blacklisted = COALESCE(?, is_blacklisted),
      blacklist_reason = COALESCE(?, blacklist_reason),
      notes = COALESCE(?, notes)
     WHERE id = ? AND hotel_id = ?`
  ).run(
    (full_name as string) ?? null,
    (phone as string) ?? null,
    (email as string) ?? null,
    (city as string) ?? null,
    (id_type as string) ?? null,
    (id_number as string) ?? null,
    (dob as string) ?? null,
    (gender as string) ?? null,
    (address as string) ?? null,
    (pincode as string) ?? null,
    (post_office as string) ?? null,
    (district as string) ?? null,
    (state as string) ?? null,
    (loyalty_tier as string) ?? null,
    (preferences as string) ?? null,
    (company_name as string) ?? null,
    (gstin as string) ?? null,
    is_blacklisted === undefined ? null : is_blacklisted ? 1 : 0,
    (blacklist_reason as string) ?? null,
    (notes as string) ?? null,
    id,
    hotelId
  );

  const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(id);
  logAudit(hotelId, 'guests', 'update', `Guest Profile Updated`, `Updated CRM record #${id}`, req.user!.full_name, req.user!.role_label);
  res.json({ guest });
});
