import React, { useEffect, useState, useCallback } from 'react';
import { LogIn, LogOut, ArrowRightLeft, FileText, UserPlus, Search } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Reservation, Room } from '../types/pms.ts';
import type { QuickModalType } from '../components/QuickModals.tsx';
import { GuestVerificationPanel, CheckInAadhaarGate, createEmptyVerificationState, type CheckInStep, type GuestVerificationState } from '../components/GuestVerificationPanel.tsx';

interface Props {
  onOpenModal: (m: QuickModalType) => void;
  onOpenFolio: (resId: string) => void;
}

export function FrontDeskPage({ onOpenModal, onOpenFolio }: Props) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'Checked In' | 'Confirmed' | 'Checked Out' | 'All'>('Checked In');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  // Room move modal
  const [moveRes, setMoveRes] = useState<Reservation | null>(null);
  const [moveRoom, setMoveRoom] = useState('');
  const [moveReason, setMoveReason] = useState('');

  // Check-in ID capture & verification modal
  const [checkinRes, setCheckinRes] = useState<Reservation | null>(null);
  const [checkinVerify, setCheckinVerify] = useState<GuestVerificationState>(() => createEmptyVerificationState());
  const [checkinStep, setCheckinStep] = useState<CheckInStep>('ask');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [resData, roomData] = await Promise.all([
        api<{ reservations: Reservation[] }>(`/api/reservations?status=${encodeURIComponent(tab)}&q=${encodeURIComponent(q)}`),
        api<{ rooms: Room[] }>('/api/rooms'),
      ]);
      setReservations(resData.reservations);
      setRooms(roomData.rooms);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load front desk', 'danger');
    } finally {
      setLoading(false);
    }
  }, [tab, q, showToast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleCheckInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkinRes) return;
    if (checkinVerify.ageRevoked) {
      showToast(checkinVerify.ageRevokeReason || 'Age not enough to check-in. Check-in revoked.', 'danger');
      return;
    }
    try {
      await api(`/api/reservations/${checkinRes.id}/checkin`, {
        method: 'POST',
        body: JSON.stringify({
          id_type: checkinVerify.idType,
          id_number: checkinVerify.idNumber,
          dob: checkinVerify.dob,
          gender: checkinVerify.gender,
          address: checkinVerify.address,
          pincode: checkinVerify.pincode,
          post_office: checkinVerify.postOffice,
          district: checkinVerify.district,
          state: checkinVerify.state,
          id_verified: checkinVerify.verified,
          id_verification_method: checkinVerify.verificationLabel,
          verified_name: checkinVerify.fullName,
        }),
      });
      showToast(`${checkinVerify.fullName || checkinRes.guest_name} checked into Room ${checkinRes.room_number}!`, 'success');
      setCheckinRes(null);
      setCheckinVerify(createEmptyVerificationState());
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check-in failed', 'danger');
    }
  };

  const handleRoomMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveRes || !moveRoom) return;
    try {
      await api(`/api/reservations/${moveRes.id}/room-move`, {
        method: 'POST',
        body: JSON.stringify({ new_room_number: moveRoom, reason: moveReason }),
      });
      showToast(`Moved ${moveRes.guest_name} from Room ${moveRes.room_number} → ${moveRoom}`, 'success');
      setMoveRes(null);
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Room move failed', 'danger');
    }
  };

  const cleanAvailRooms = rooms.filter(r => r.status === 'available');

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Front Desk &amp; Guest Folio Operations</h2>
          <p className="summary-subtext">Manage arrivals, Govt ID check-in, mid-stay room upgrades, and express GST checkout.</p>
        </div>
        <div className="header-right">
          <button className="btn btn-outline" onClick={() => onOpenModal('new-reservation')}>+ New Booking</button>
          <button className="btn btn-gold" onClick={() => onOpenModal('walkin-checkin')}>
            <UserPlus size={15} /> <span>Walk-In Check-In</span>
          </button>
        </div>
      </section>

      <section className="card">
        <div className="card-header flex-wrap-mobile">
          <div className="table-tabs">
            {(['Checked In', 'Confirmed', 'Checked Out', 'All'] as const).map(t => (
              <button key={t} className={`table-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
                {t === 'Checked In' && <LogIn size={14} />}
                {t === 'Checked Out' && <LogOut size={14} />}
                <span>{t === 'Checked In' ? 'In-House Guests' : t === 'Confirmed' ? 'Expected Arrivals' : t}</span>
              </button>
            ))}
          </div>
          <div className="table-header-actions">
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
              <input
                className="table-search-input"
                style={{ paddingLeft: 30 }}
                placeholder="Search guest, room #, ref..."
                value={q}
                onChange={e => setQ(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Booking Ref</th>
                <th>Guest</th>
                <th>Room</th>
                <th>Stay Dates</th>
                <th>Folio Gross</th>
                <th>Advance Paid</th>
                <th>Status</th>
                <th className="text-right">Front Desk Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24 }}>Loading front desk records...</td></tr>
              ) : reservations.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>No matching guests found.</td></tr>
              ) : (
                reservations.map(r => (
                  <tr key={r.id}>
                    <td><span className="badge-tag">{r.id}</span></td>
                    <td>
                      <div className="guest-cell-name">{r.guest_name}</div>
                      <div className="guest-cell-sub">{r.guest_phone} • {r.source}</div>
                    </td>
                    <td>
                      <strong>Room {r.room_number}</strong>
                      <div className="guest-cell-sub">{r.room_type}</div>
                    </td>
                    <td>
                      <div>{r.checkin_date} → {r.checkout_date}</div>
                      <div className="guest-cell-sub">{r.nights} Night(s)</div>
                    </td>
                    <td><strong>{formatINR(r.gross_total || r.nightly_rate * r.nights)}</strong></td>
                    <td>{formatINR(r.advance_paid)}</td>
                    <td>
                      <span className={`badge-tag ${r.status === 'Checked In' ? 'tag-success' : r.status === 'Confirmed' ? 'tag-warning' : ''}`}>
                        {r.status}
                      </span>
                    </td>
                    <td className="text-right">
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        {r.status === 'Confirmed' && (
                          <button
                            className="btn btn-gold btn-sm"
                            onClick={() => {
                              setCheckinRes(r);
                              setCheckinVerify(createEmptyVerificationState(r.guest_name));
                              setCheckinStep('ask');
                            }}
                          >
                            Check In
                          </button>
                        )}
                        {(r.status === 'Checked In' || r.status === 'Confirmed') && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setMoveRes(r);
                              setMoveRoom(cleanAvailRooms[0]?.number || '');
                            }}
                          >
                            <ArrowRightLeft size={13} /> Move
                          </button>
                        )}
                        {(r.status === 'Checked In' || r.status === 'Checked Out') && (
                          <button className="btn btn-outline btn-sm" onClick={() => onOpenFolio(r.id)}>
                            <FileText size={13} /> {r.status === 'Checked In' ? 'Folio / Checkout' : 'GST Invoice'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Check-In ID Modal */}
      {checkinRes && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-lg" style={{ maxHeight: '92vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h3 className="modal-title">Check-In Guest • Room {checkinRes.room_number}</h3>
              <button className="modal-close-btn" onClick={() => setCheckinRes(null)}>✕</button>
            </div>
            <CheckInAadhaarGate step={checkinStep} onStepChange={setCheckinStep} onCancel={() => setCheckinRes(null)}>
              <form onSubmit={handleCheckInSubmit}>
                <div className="modal-body" style={{ display: 'grid', gap: 12 }}>
                  <p style={{ marginBottom: 4, fontSize: '0.85rem' }}>
                    Checking in <strong>{checkinRes.guest_name}</strong> ({checkinRes.id}) for {checkinRes.nights} night(s).
                  </p>
                  <GuestVerificationPanel value={checkinVerify} onChange={setCheckinVerify} allowNameInput={true} />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-outline" onClick={() => setCheckinRes(null)}>Cancel</button>
                  <button type="submit" className="btn btn-gold" disabled={checkinVerify.ageRevoked}>
                    {checkinVerify.ageRevoked ? 'Revoked (Under 18)' : 'Verify ID & Issue Keycard'}
                  </button>
                </div>
              </form>
            </CheckInAadhaarGate>
          </div>
        </div>
      )}

      {/* Room Move Modal */}
      {moveRes && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">Room Move / Upgrade</h3>
              <button className="modal-close-btn" onClick={() => setMoveRes(null)}>✕</button>
            </div>
            <form onSubmit={handleRoomMoveSubmit}>
              <div className="modal-body">
                <p style={{ marginBottom: 12, fontSize: '0.85rem' }}>
                  Moving <strong>{moveRes.guest_name}</strong> from <strong>Room {moveRes.room_number}</strong>.
                </p>
                <div className="form-group">
                  <label className="form-label">Select Target Clean Room *</label>
                  <select className="form-select" required value={moveRoom} onChange={e => setMoveRoom(e.target.value)}>
                    {cleanAvailRooms.map(rm => (
                      <option key={rm.number} value={rm.number}>Room {rm.number} - {rm.type} ({formatINR(rm.tariff)}/nt)</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Reason</label>
                  <input className="form-input" value={moveReason} onChange={e => setMoveReason(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setMoveRes(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold" disabled={cleanAvailRooms.length === 0}>Confirm Room Transfer</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
