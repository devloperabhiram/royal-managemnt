import { db } from '../db/client.ts';

export function getActiveShiftId(hotelId: string): number | null {
  const row = db
    .prepare("SELECT id FROM shifts WHERE hotel_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
    .get(hotelId) as { id: number } | undefined;
  return row ? row.id : null;
}

export function recordShiftPayment(hotelId: string, method: string, amount: number, isRefund = false) {
  const shiftId = getActiveShiftId(hotelId);
  if (!shiftId || !amount) return null;
  const delta = isRefund ? -Math.abs(amount) : Math.abs(amount);
  const m = method.toLowerCase();
  if (m.includes('cash')) {
    db.prepare('UPDATE shifts SET cash_collected = cash_collected + ? WHERE id = ?').run(delta, shiftId);
  } else if (m.includes('upi')) {
    db.prepare('UPDATE shifts SET upi_collected = upi_collected + ? WHERE id = ?').run(delta, shiftId);
  } else if (m.includes('card')) {
    db.prepare('UPDATE shifts SET card_collected = card_collected + ? WHERE id = ?').run(delta, shiftId);
  } else if (m.includes('neft') || m.includes('bank')) {
    db.prepare('UPDATE shifts SET bank_collected = bank_collected + ? WHERE id = ?').run(delta, shiftId);
  }
  return shiftId;
}

export function recordShiftPettyCash(hotelId: string, amount: number) {
  const shiftId = getActiveShiftId(hotelId);
  if (!shiftId || !amount) return null;
  db.prepare('UPDATE shifts SET petty_cash_out = petty_cash_out + ? WHERE id = ?').run(Math.abs(amount), shiftId);
  return shiftId;
}
