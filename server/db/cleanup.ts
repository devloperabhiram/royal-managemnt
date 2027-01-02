import { db } from './client.ts';

/**
 * Deletes a single user and all dependent rows inside an atomic IMMEDIATE transaction.
 */
export function deleteUserSafely(userId: number) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE branches SET manager_user_id = NULL WHERE manager_user_id = ?').run(userId);
    db.prepare('UPDATE transactions SET shift_id = NULL WHERE shift_id IN (SELECT id FROM shifts WHERE user_id = ?)').run(userId);
    db.prepare('DELETE FROM shifts WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_login_history WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_module_permissions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM platform_user_permissions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM pending_email_changes WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Deletes any user row matching the given email safely from SQLite.
 */
export function deleteUserByEmailSafely(email: string): number[] {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  const rows = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').all(cleanEmail) as Array<{ id: number }>;
  const deletedIds: number[] = [];
  for (const row of rows) {
    deleteUserSafely(row.id);
    deletedIds.push(row.id);
  }
  return deletedIds;
}

/**
 * Deletes a hotel tenant and all child operational, financial, and user records atomically.
 */
export function deleteHotelSafely(hotelId: string) {
  if (!hotelId) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM folio_items WHERE folio_id IN (SELECT id FROM folios WHERE hotel_id = ?)').run(hotelId);
    db.prepare('DELETE FROM transactions WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM folios WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM reservations WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM stock_logs WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM menu_items WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM kitchen_orders WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM inventory_items WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM purchase_orders WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM vendors WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM shifts WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM rooms WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM guests WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM branches WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM user_login_history WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM user_module_permissions WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM platform_user_permissions WHERE user_id IN (SELECT id FROM users WHERE hotel_id = ?)').run(hotelId);
    db.prepare('DELETE FROM pending_email_changes WHERE user_id IN (SELECT id FROM users WHERE hotel_id = ?)').run(hotelId);
    db.prepare('DELETE FROM users WHERE hotel_id = ?').run(hotelId);
    db.prepare('DELETE FROM hotels WHERE id = ?').run(hotelId);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}
