import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Room } from '../types/pms.ts';
import { GuestVerificationPanel, CheckInAadhaarGate, createEmptyVerificationState, type CheckInStep, type GuestVerificationState } from './GuestVerificationPanel.tsx';

export type QuickModalType =
  | null
  | 'new-reservation'
  | 'walkin-checkin'
  | 'add-guest'
  | 'generate-invoice'
  | 'record-expense'
  | 'create-task';

interface QuickModalsProps {
  activeModal: QuickModalType;
  rooms: Room[];
  businessDate: string;
  onClose: () => void;
  onSuccess: () => void;
}

function addOneDay(d: string): string {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

export function QuickModals({ activeModal, rooms, businessDate, onClose, onSuccess }: QuickModalsProps) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);

  // Reservation state
  const roomCategories = Array.from(
    new Map(rooms.map(r => [r.type, r.tariff])).entries()
  ).map(([type, tariff]) => ({ type, tariff }));
  const [resName, setResName] = useState('');
  const [resPhone, setResPhone] = useState('');
  const [resEmail, setResEmail] = useState('');
  const [resCat, setResCat] = useState('');
  const [resIn, setResIn] = useState(businessDate);
  const [resOut, setResOut] = useState(addOneDay(businessDate));
  const [resSource, setResSource] = useState('Direct Web');
  const [resAdvance, setResAdvance] = useState('0');
  const [resNotes, setResNotes] = useState('');

  // Walk-in state
  const availRooms = rooms.filter(r => r.status === 'available');
  const occupiedRooms = rooms.filter(r => r.status === 'occupied');
  const [wkVerify, setWkVerify] = useState<GuestVerificationState>(() => createEmptyVerificationState());
  const [wkStep, setWkStep] = useState<CheckInStep>('ask');
  const [wkPhone, setWkPhone] = useState('');
  const [wkRoom, setWkRoom] = useState('');
  const [wkNights, setWkNights] = useState('1');
  const [wkMode, setWkMode] = useState('UPI');
  const [wkPaid, setWkPaid] = useState('');

  // Guest state
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');
  const [gCity, setGCity] = useState('');
  const [gTier, setGTier] = useState('Regular');

  // Invoice state
  const [invRoom, setInvRoom] = useState('');
  const [invRoomAmt, setInvRoomAmt] = useState('');
  const [invFbAmt, setInvFbAmt] = useState('0');
  const [invOtherAmt, setInvOtherAmt] = useState('0');
  const [invGstRate, setInvGstRate] = useState('12');
  const [invMode, setInvMode] = useState('UPI');

  // Expense state
  const [expCat, setExpCat] = useState('F&B Kitchen Provisions');
  const [expAmt, setExpAmt] = useState('');
  const [expVendor, setExpVendor] = useState('');
  const [expMode, setExpMode] = useState('Petty Cash');

  // HK task state
  const [hkRoom, setHkRoom] = useState('');
  const [hkType, setHkType] = useState('Post Checkout Full Clean');
  const [hkStaff, setHkStaff] = useState('');
  const [hkPriority, setHkPriority] = useState('Normal');

  useEffect(() => {
    setResIn(businessDate);
    setResOut(addOneDay(businessDate));
  }, [businessDate]);

  useEffect(() => {
    if (activeModal === 'walkin-checkin') {
      setWkStep('ask');
      setWkVerify(createEmptyVerificationState());
    }
  }, [activeModal]);

  useEffect(() => {
    if (activeModal === 'new-reservation' && roomCategories.length > 0 && !resCat) {
      setResCat(roomCategories[0].type);
    }
    if (activeModal === 'walkin-checkin' && availRooms.length > 0 && !wkRoom) {
      setWkRoom(availRooms[0].number);
      setWkPaid(String(availRooms[0].tariff));
    }
    if (activeModal === 'generate-invoice' && occupiedRooms.length > 0 && !invRoom) {
      setInvRoom(occupiedRooms[0].number);
      setInvRoomAmt(String(occupiedRooms[0].tariff));
      setInvGstRate(occupiedRooms[0].tariff >= 7500 ? '18' : '12');
    }
    if (activeModal === 'create-task' && rooms.length > 0 && !hkRoom) {
      const dirty = rooms.find(r => r.status === 'dirty') || rooms[0];
      setHkRoom(dirty.number);
    }
  }, [activeModal, availRooms, occupiedRooms, rooms, roomCategories, resCat, wkRoom, invRoom, hkRoom]);

  if (!activeModal) return null;

  const submitReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({
          guest_name: resName,
          guest_phone: resPhone,
          guest_email: resEmail,
          room_type: resCat,
          checkin_date: resIn,
          checkout_date: resOut,
          source: resSource,
          advance_paid: Number(resAdvance || 0),
          notes: resNotes,
        }),
      });
      showToast(`Reservation confirmed for ${resName}`, 'success');
      setResName(''); setResPhone(''); setResEmail(''); setResNotes(''); setResAdvance('0');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Booking failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const submitWalkin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wkVerify.ageRevoked) {
      showToast(wkVerify.ageRevokeReason || 'Age not enough to check-in. Check-in revoked.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/api/reservations/walkin', {
        method: 'POST',
        body: JSON.stringify({
          guest_name: wkVerify.fullName,
          guest_phone: wkPhone,
          id_type: wkVerify.idType,
          id_number: wkVerify.idNumber,
          dob: wkVerify.dob,
          gender: wkVerify.gender,
          address: wkVerify.address,
          pincode: wkVerify.pincode,
          post_office: wkVerify.postOffice,
          district: wkVerify.district,
          state: wkVerify.state,
          id_verified: wkVerify.verified,
          id_verification_method: wkVerify.verificationLabel,
          room_number: wkRoom,
          nights: Number(wkNights || 1),
          payment_method: wkMode,
          amount_paid: Number(wkPaid || 0),
        }),
      });
      showToast(`Walk-in checked into Room ${wkRoom}`, 'success');
      setWkVerify(createEmptyVerificationState());
      setWkPhone('');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Walk-in failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const submitGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/guests', {
        method: 'POST',
        body: JSON.stringify({ full_name: gName, phone: gPhone, city: gCity, loyalty_tier: gTier }),
      });
      showToast(`Guest ${gName} added to CRM`, 'success');
      setGName(''); setGPhone(''); setGCity('');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save guest', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const invSub = Number(invRoomAmt || 0) + Number(invFbAmt || 0) + Number(invOtherAmt || 0);
  const invTax = Math.round((invSub * Number(invGstRate || 12)) / 100);
  const invTotal = invSub + invTax;

  const submitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const out = await api<{ invoiceNo: string }>('/api/finance/invoice', {
        method: 'POST',
        body: JSON.stringify({
          room_number: invRoom,
          room_charges: Number(invRoomAmt || 0),
          fb_charges: Number(invFbAmt || 0),
          other_charges: Number(invOtherAmt || 0),
          gst_rate: Number(invGstRate || 12),
          payment_mode: invMode,
        }),
      });
      showToast(`Invoice ${out.invoiceNo} settled (${formatINR(invTotal)})`, 'success');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invoice failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: expCat,
          amount: Number(expAmt),
          vendor: expVendor,
          payment_mode: expMode,
        }),
      });
      showToast(`Expense voucher recorded (${formatINR(Number(expAmt))})`, 'success');
      setExpAmt(''); setExpVendor('');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to record expense', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const submitHkTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/api/housekeeping/tasks', {
        method: 'POST',
        body: JSON.stringify({
          room_number: hkRoom,
          task_type: hkType,
          assigned_staff: hkStaff,
          priority: hkPriority,
        }),
      });
      showToast(`Housekeeping task assigned for Room ${hkRoom}`, 'success');
      onSuccess();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Task creation failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      {activeModal === 'new-reservation' && (
        <div className="modal-card modal-lg">
          <div className="modal-header">
            <h3 className="modal-title">Create New Guest Reservation</h3>
            <button className="modal-close-btn" onClick={onClose}><X size={16} /></button>
          </div>
          <form onSubmit={submitReservation}>
            <div className="modal-body modal-grid-2">
              <div className="form-group">
                <label className="form-label">Primary Guest Full Name *</label>
                <input className="form-input" required value={resName} onChange={e => setResName(e.target.value)} placeholder="e.g. Vikramaditya Rathore" />
              </div>
              <div className="form-group">
                <label className="form-label">Mobile Number (+91) *</label>
                <input className="form-input" required value={resPhone} onChange={e => setResPhone(e.target.value)} placeholder="+91 98290 12345" />
              </div>
              <div className="form-group">
                <label className="form-label">Email Address</label>
                <input type="email" className="form-input" value={resEmail} onChange={e => setResEmail(e.target.value)} placeholder="guest@example.com" />
              </div>
              <div className="form-group">
                <label className="form-label">Room Category *</label>
                <select className="form-select" required value={resCat} onChange={e => setResCat(e.target.value)}>
                  {roomCategories.length === 0 ? (
                    <option value="">No rooms configured yet</option>
                  ) : (
                    roomCategories.map(c => (
                      <option key={c.type} value={c.type}>
                        {c.type} ({formatINR(c.tariff)}/nt)
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Check-in Date *</label>
                <input type="date" className="form-input" required value={resIn} onChange={e => setResIn(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Check-out Date *</label>
                <input type="date" className="form-input" required value={resOut} onChange={e => setResOut(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Booking Source *</label>
                <select className="form-select" value={resSource} onChange={e => setResSource(e.target.value)}>
                  <option value="Direct Web">Direct Hotel Website</option>
                  <option value="Phone / Direct">Phone / Front Desk</option>
                  <option value="MakeMyTrip">MakeMyTrip / Goibibo</option>
                  <option value="Booking.com">Booking.com</option>
                  <option value="Agoda">Agoda</option>
                  <option value="Corporate">Corporate Preferred</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Advance Payment (₹)</label>
                <input type="number" className="form-input" min={0} value={resAdvance} onChange={e => setResAdvance(e.target.value)} />
              </div>
              <div className="form-group col-span-2">
                <label className="form-label">Special Requests / Notes</label>
                <input className="form-input" value={resNotes} onChange={e => setResNotes(e.target.value)} placeholder="High floor, airport pickup, dietary preference" />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-gold" disabled={busy}>{busy ? 'Saving...' : 'Confirm & Book Room'}</button>
            </div>
          </form>
        </div>
      )}

      {activeModal === 'walkin-checkin' && (
        <div className="modal-card modal-lg" style={{ maxHeight: '92vh', overflowY: 'auto' }}>
          <div className="modal-header">
            <h3 className="modal-title">Walk-In Guest Immediate Check-In</h3>
            <button className="modal-close-btn" onClick={onClose}><X size={16} /></button>
          </div>
          <CheckInAadhaarGate step={wkStep} onStepChange={setWkStep} onCancel={onClose}>
            <form onSubmit={submitWalkin}>
              <div className="modal-body" style={{ display: 'grid', gap: 14 }}>
                <GuestVerificationPanel value={wkVerify} onChange={setWkVerify} allowNameInput={true} />

                <div className="modal-grid-2">
                  <div className="form-group">
                    <label className="form-label">Contact Mobile *</label>
                    <input className="form-input" required value={wkPhone} onChange={e => setWkPhone(e.target.value)} placeholder="+91 98000 00000" />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Assign Clean Room *</label>
                    <select
                      className="form-select"
                      required
                      value={wkRoom}
                      onChange={e => {
                        const num = e.target.value;
                        setWkRoom(num);
                        const rm = availRooms.find(r => r.number === num);
                        if (rm) setWkPaid(String(rm.tariff * Number(wkNights || 1)));
                      }}
                    >
                      {availRooms.length === 0 ? <option value="">No clean rooms available</option> : availRooms.map(r => (
                        <option key={r.number} value={r.number}>Room {r.number} - {r.type} ({formatINR(r.tariff)}/nt)</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Nights</label>
                    <input type="number" className="form-input" min={1} max={30} value={wkNights} onChange={e => setWkNights(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Payment Mode</label>
                    <select className="form-select" value={wkMode} onChange={e => setWkMode(e.target.value)}>
                      <option value="UPI">UPI / QR</option>
                      <option value="Credit Card">Credit / Debit Card</option>
                      <option value="Cash">Cash</option>
                    </select>
                  </div>
                  <div className="form-group col-span-2">
                    <label className="form-label">Amount Collected (₹) *</label>
                    <input type="number" className="form-input" required min={0} value={wkPaid} onChange={e => setWkPaid(e.target.value)} />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
                <button type="submit" className="btn btn-gold" disabled={busy || availRooms.length === 0 || wkVerify.ageRevoked}>
                  {wkVerify.ageRevoked ? 'Revoked (Under 18)' : busy ? 'Checking In...' : 'Complete Check-In & Handover Key'}
                </button>
              </div>
            </form>
          </CheckInAadhaarGate>
        </div>
      )}

      {activeModal === 'add-guest' && (
        <div className="modal-card">
          <div className="modal-header">
            <h3 className="modal-title">Add Guest Profile to CRM</h3>
            <button className="modal-close-btn" onClick={onClose}><X size={16} /></button>
          </div>
          <form onSubmit={submitGuest}>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">Guest Full Name *</label>
                <input className="form-input" required value={gName} onChange={e => setGName(e.target.value)} placeholder="e.g. Ananya Deshmukh" />
              </div>
              <div className="form-group">
                <label className="form-label">Mobile Number *</label>
                <input className="form-input" required value={gPhone} onChange={e => setGPhone(e.target.value)} placeholder="+91 97123 45678" />
              </div>
              <div className="form-group">
                <label className="form-label">City / State</label>
                <input className="form-input" value={gCity} onChange={e => setGCity(e.target.value)} placeholder="e.g. Mumbai, Maharashtra" />
              </div>
              <div className="form-group">
                <label className="form-label">Loyalty Tier</label>
                <select className="form-select" value={gTier} onChange={e => setGTier(e.target.value)}>
                  <option value="Regular">Regular Guest</option>
                  <option value="Silver">Silver Club</option>
                  <option value="Gold">Gold Club</option>
                  <option value="VIP">VIP / Heritage Patron</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-gold" disabled={busy}>Save Guest Profile</button>
            </div>
          </form>
        </div>
      )}

      {activeModal === 'generate-invoice' && (
        <div className="modal-card modal-lg">
          <div className="modal-header">
            <h3 className="modal-title">Quick Folio &amp; GST Invoice Generator</h3>
            <button className="modal-close-btn" onClick={onClose}><X size={16} /></button>
          </div>
          <form onSubmit={submitInvoice}>
            <div className="modal-body modal-grid-2">
              <div className="form-group">
                <label className="form-label">Select Occupied Room *</label>
                <select
                  className="form-select"
                  value={invRoom}
                  onChange={e => {
                    setInvRoom(e.target.value);
                    const rm = occupiedRooms.find(r => r.number === e.target.value);
                    if (rm) {
                      setInvRoomAmt(String(rm.tariff));
                      setInvGstRate(rm.tariff >= 7500 ? '18' : '12');
                    }
                  }}
                >
                  {occupiedRooms.map(r => (
                    <option key={r.number} value={r.number}>Room {r.number} - {r.guest || r.current_guest || 'Resident'}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Room Charges (₹)</label>
                <input type="number" className="form-input" value={invRoomAmt} onChange={e => setInvRoomAmt(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">F&amp;B Charges (₹)</label>
                <input type="number" className="form-input" value={invFbAmt} onChange={e => setInvFbAmt(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Laundry &amp; Misc (₹)</label>
                <input type="number" className="form-input" value={invOtherAmt} onChange={e => setInvOtherAmt(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">GST Slab</label>
                <select className="form-select" value={invGstRate} onChange={e => setInvGstRate(e.target.value)}>
                  <option value="12">12% GST (Tariff under ₹7,500)</option>
                  <option value="18">18% GST (Luxury Tariff ₹7,500+)</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Payment Mode</label>
                <select className="form-select" value={invMode} onChange={e => setInvMode(e.target.value)}>
                  <option value="UPI">UPI / Google Pay</option>
                  <option value="Credit Card">Credit Card</option>
                  <option value="Cash">Cash</option>
                  <option value="NEFT">Bank Transfer / NEFT</option>
                </select>
              </div>
              <div className="form-group col-span-2 invoice-calc-summary">
                <div className="inv-summary-row"><span>Subtotal:</span> <strong>{formatINR(invSub)}</strong></div>
                <div className="inv-summary-row"><span>CGST + SGST ({invGstRate}%):</span> <strong>{formatINR(invTax)}</strong></div>
                <div className="inv-summary-row total-highlight"><span>Grand Total Payable:</span> <strong>{formatINR(invTotal)}</strong></div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-gold" disabled={busy}>Settle &amp; Issue GST Invoice</button>
            </div>
          </form>
        </div>
      )}

      {activeModal === 'record-expense' && (
        <div className="modal-card">
          <div className="modal-header">
            <h3 className="modal-title">Record Operational Expense</h3>
            <button className="modal-close-btn" onClick={onClose}><X size={16} /></button>
          </div>
          <form onSubmit={submitExpense}>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">Expense Category *</label>
                <select className="form-select" value={expCat} onChange={e => setExpCat(e.target.value)}>
                  <option value="F&B Kitchen Provisions">F&amp;B Kitchen Provisions</option>
                  <option value="Linen & Laundry Supplies">Linen &amp; Laundry Supplies</option>
                  <option value="Maintenance & Hardware">Maintenance &amp; Hardware</option>
                  <option value="Utilities (Power/Water/Diesel)">Utilities (Power/Water/Diesel)</option>
                  <option value="Staff Welfare & Wages">Staff Welfare &amp; Wages</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Amount (₹) *</label>
                <input type="number" className="form-input" required min={1} value={expAmt} onChange={e => setExpAmt(e.target.value)} placeholder="e.g. 4200" />
              </div>
              <div className="form-group">
                <label className="form-label">Vendor / Payee *</label>
                <input className="form-input" required value={expVendor} onChange={e => setExpVendor(e.target.value)} placeholder="e.g. Jaipur Dairy Co-op" />
              </div>
              <div className="form-group">
                <label className="form-label">Payment Mode</label>
                <select className="form-select" value={expMode} onChange={e => setExpMode(e.target.value)}>
                  <option value="Petty Cash">Petty Cash (Deducts from Shift)</option>
                  <option value="Hotel Current A/C (NEFT)">Hotel Current A/C (NEFT)</option>
                  <option value="UPI">Corporate UPI</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-gold" disabled={busy}>Record Expense</button>
            </div>
          </form>
        </div>
      )}

      {activeModal === 'create-task' && (
        <div className="modal-card">
          <div className="modal-header">
            <h3 className="modal-title">Assign Housekeeping Work Order</h3>
            <button className="modal-close-btn" onClick={onClose}><X size={16} /></button>
          </div>
          <form onSubmit={submitHkTask}>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">Room Number *</label>
                <select className="form-select" value={hkRoom} onChange={e => setHkRoom(e.target.value)}>
                  {rooms.map(r => <option key={r.number} value={r.number}>Room {r.number} ({r.status})</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Service Type *</label>
                <select className="form-select" value={hkType} onChange={e => setHkType(e.target.value)}>
                  <option value="Post Checkout Full Clean">Post Checkout Full Clean</option>
                  <option value="Daily Evening Turndown">Daily Evening Turndown</option>
                  <option value="Linen & Towel Replacement">Linen &amp; Towel Replacement</option>
                  <option value="Deep Steam Clean">Deep Steam Clean</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Assign Attendant *</label>
                <input className="form-input" required value={hkStaff} onChange={e => setHkStaff(e.target.value)} placeholder="Staff member name" />
              </div>
              <div className="form-group">
                <label className="form-label">Priority</label>
                <select className="form-select" value={hkPriority} onChange={e => setHkPriority(e.target.value)}>
                  <option value="Urgent">Urgent - Guest Waiting</option>
                  <option value="High">High</option>
                  <option value="Normal">Normal</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-gold" disabled={busy}>Assign Work Order</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
