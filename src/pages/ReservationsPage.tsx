import React, { useEffect, useState, useCallback } from 'react';
import { Calendar, Plus, XCircle } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Reservation, Room } from '../types/pms.ts';
import type { QuickModalType } from '../components/QuickModals.tsx';

interface Props {
  businessDate: string;
  onOpenModal: (m: QuickModalType) => void;
  onOpenFolio: (resId: string) => void;
}

function addDaysStr(d: string, n: number): string {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

export function ReservationsPage({ businessDate, onOpenModal, onOpenFolio }: Props) {
  const { showToast } = useToast();
  const [viewMode, setViewMode] = useState<'tape' | 'list'>('tape');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [floorFilter, setFloorFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('All');

  const loadAll = useCallback(async () => {
    try {
      const [rData, rmData] = await Promise.all([
        api<{ reservations: Reservation[] }>('/api/reservations'),
        api<{ rooms: Room[] }>('/api/rooms'),
      ]);
      setReservations(rData.reservations);
      setRooms(rmData.rooms);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load reservations', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const tapeDays = Array.from({ length: 7 }, (_, i) => addDaysStr(businessDate, i));

  const visibleRooms = rooms.filter(r => floorFilter === 'all' || r.floor === floorFilter);

  const handleCancel = async (id: string, noShow = false) => {
    try {
      await api(`/api/reservations/${id}/cancel`, { method: 'PATCH', body: JSON.stringify({ no_show: noShow }) });
      showToast(`Reservation ${id} marked ${noShow ? 'No-Show' : 'Cancelled'}`, 'info');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'danger');
    }
  };

  const filteredList = reservations.filter(r => statusFilter === 'All' || r.status === statusFilter);

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Central Reservations &amp; Tape Chart</h2>
          <p className="summary-subtext">7-day room-by-date availability grid with overlap protection and multi-channel booking control.</p>
        </div>
        <div className="header-right">
          <div className="segmented-control">
            <button className={`seg-btn ${viewMode === 'tape' ? 'active' : ''}`} onClick={() => setViewMode('tape')}>
              <Calendar size={14} style={{ display: 'inline', marginRight: 4 }} /> Tape Chart
            </button>
            <button className={`seg-btn ${viewMode === 'list' ? 'active' : ''}`} onClick={() => setViewMode('list')}>
              Booking List ({reservations.length})
            </button>
          </div>
          <button className="btn btn-gold" onClick={() => onOpenModal('new-reservation')}>
            <Plus size={15} /> <span>New Reservation</span>
          </button>
        </div>
      </section>

      {viewMode === 'tape' ? (
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">7-Day Room Availability Tape Chart</h3>
              <p className="card-subtitle">Starting from {businessDate} • Click any booking bar to open Folio</p>
            </div>
            <div className="floor-tabs-bar" style={{ marginBottom: 0 }}>
              {['all', 'ground', 'first', 'second', 'third'].map(f => (
                <button key={f} className={`floor-tab ${floorFilter === f ? 'active' : ''}`} onClick={() => setFloorFilter(f)}>
                  {f === 'all' ? 'All Floors' : `${f.charAt(0).toUpperCase() + f.slice(1)}`}
                </button>
              ))}
            </div>
          </div>

          <div className="table-responsive">
            <table className="data-table tape-chart-table">
              <thead>
                <tr>
                  <th style={{ minWidth: 140 }}>Room</th>
                  {tapeDays.map(d => (
                    <th key={d} style={{ textAlign: 'center', minWidth: 110 }}>
                      {d === businessDate ? <span className="badge-tag tag-warning">Today ({d.slice(5)})</span> : d.slice(5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRooms.map(rm => (
                  <tr key={rm.number}>
                    <td>
                      <strong>Rm {rm.number}</strong>
                      <div className="guest-cell-sub">{rm.type}</div>
                    </td>
                    {tapeDays.map(day => {
                      if (rm.status === 'maintenance' && day === businessDate) {
                        return (
                          <td key={day} style={{ textAlign: 'center' }}>
                            <span className="badge-tag tag-danger">OOO Maint</span>
                          </td>
                        );
                      }
                      const booking = reservations.find(
                        b =>
                          b.room_number === rm.number &&
                          (b.status === 'Confirmed' || b.status === 'Checked In') &&
                          b.checkin_date <= day &&
                          b.checkout_date > day
                      );
                      if (!booking) {
                        return (
                          <td key={day} style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.72rem' }}>
                            —
                          </td>
                        );
                      }
                      return (
                        <td key={day} style={{ padding: 4 }}>
                          <button
                            className={`tape-pill ${booking.status === 'Checked In' ? 'tape-occupied' : 'tape-confirmed'}`}
                            onClick={() => onOpenFolio(booking.id)}
                            title={`${booking.guest_name} (${booking.id})`}
                          >
                            {booking.guest_name.split(' ')[0]}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">All Bookings Pipeline</h3>
            <select className="form-select" style={{ width: 180 }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="All">All Statuses</option>
              <option value="Confirmed">Confirmed</option>
              <option value="Checked In">Checked In</option>
              <option value="Checked Out">Checked Out</option>
              <option value="Cancelled">Cancelled</option>
              <option value="No-Show">No-Show</option>
            </select>
          </div>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Guest</th>
                  <th>Room</th>
                  <th>Check-in → Out</th>
                  <th>Total</th>
                  <th>Source</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredList.map(r => (
                  <tr key={r.id}>
                    <td><span className="badge-tag">{r.id}</span></td>
                    <td><strong>{r.guest_name}</strong><div className="guest-cell-sub">{r.guest_phone}</div></td>
                    <td>Rm {r.room_number} ({r.room_type})</td>
                    <td>{r.checkin_date} → {r.checkout_date} ({r.nights}n)</td>
                    <td>{formatINR(r.gross_total || r.nightly_rate * r.nights)}</td>
                    <td>{r.source}</td>
                    <td><span className="badge-tag">{r.status}</span></td>
                    <td className="text-right">
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button className="btn btn-outline btn-sm" onClick={() => onOpenFolio(r.id)}>Folio</button>
                        {r.status === 'Confirmed' && (
                          <button className="btn btn-outline btn-sm" style={{ color: 'var(--color-danger)' }} onClick={() => handleCancel(r.id, false)}>
                            <XCircle size={13} /> Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
