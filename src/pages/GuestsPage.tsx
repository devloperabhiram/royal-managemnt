import React, { useEffect, useState, useCallback } from 'react';
import { Users, Plus, Award, X } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Guest, Reservation } from '../types/pms.ts';
import type { QuickModalType } from '../components/QuickModals.tsx';

interface Props {
  onOpenModal: (m: QuickModalType) => void;
  onOpenFolio: (resId: string) => void;
}

export function GuestsPage({ onOpenModal, onOpenFolio }: Props) {
  const { showToast } = useToast();
  const [guests, setGuests] = useState<Guest[]>([]);
  const [q, setQ] = useState('');
  const [tier, setTier] = useState('All');
  const [selectedGuest, setSelectedGuest] = useState<{ guest: Guest; stays: Reservation[] } | null>(null);

  const loadGuests = useCallback(async () => {
    try {
      const data = await api<{ guests: Guest[] }>(`/api/guests?q=${encodeURIComponent(q)}&tier=${encodeURIComponent(tier)}`);
      setGuests(data.guests);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load guests', 'danger');
    }
  }, [q, tier, showToast]);

  useEffect(() => { loadGuests(); }, [loadGuests]);

  const openGuest360 = async (id: number) => {
    try {
      const data = await api<{ guest: Guest; stays: Reservation[] }>(`/api/guests/${id}`);
      setSelectedGuest(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load profile', 'danger');
    }
  };

  const updateTier = async (id: number, newTier: string) => {
    await api(`/api/guests/${id}`, { method: 'PATCH', body: JSON.stringify({ loyalty_tier: newTier }) });
    showToast(`Loyalty tier updated to ${newTier}`, 'success');
    openGuest360(id);
    loadGuests();
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Guest CRM &amp; VIP Loyalty Directory</h2>
          <p className="summary-subtext">360° guest history, ID records, preferences, corporate GSTIN, and lifetime spend tracking.</p>
        </div>
        <div className="header-right">
          <button className="btn btn-gold" onClick={() => onOpenModal('add-guest')}>
            <Plus size={15} /> <span>Add Guest Profile</span>
          </button>
        </div>
      </section>

      <section className="card">
        <div className="card-header flex-wrap-mobile">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Users size={18} />
            <h3 className="card-title">Guest Directory ({guests.length})</h3>
          </div>
          <div className="table-header-actions">
            <input
              className="table-search-input"
              placeholder="Search name, phone, city..."
              value={q}
              onChange={e => setQ(e.target.value)}
            />
            <select className="form-select" style={{ width: 150 }} value={tier} onChange={e => setTier(e.target.value)}>
              <option value="All">All Tiers</option>
              <option value="VIP">VIP Patron</option>
              <option value="Gold">Gold Club</option>
              <option value="Silver">Silver Club</option>
              <option value="Regular">Regular</option>
            </select>
          </div>
        </div>

        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr><th>Guest Name</th><th>Contact</th><th>City</th><th>Loyalty Tier</th><th>Stays</th><th>Lifetime Spend</th><th className="text-right">Profile</th></tr>
            </thead>
            <tbody>
              {guests.map(g => (
                <tr key={g.id}>
                  <td>
                    <div className="guest-cell-name">{g.full_name}</div>
                    <div className="guest-cell-sub">{g.preferences || 'No special notes'}</div>
                  </td>
                  <td>{g.phone}<div className="guest-cell-sub">{g.email}</div></td>
                  <td>{g.city || '—'}</td>
                  <td>
                    <span className={`badge-tag ${g.loyalty_tier === 'VIP' ? 'tag-warning' : g.loyalty_tier === 'Gold' ? 'tag-success' : ''}`}>
                      {g.loyalty_tier}
                    </span>
                  </td>
                  <td>{g.total_stays}</td>
                  <td><strong>{formatINR(g.total_spend)}</strong></td>
                  <td className="text-right">
                    <button className="btn btn-outline btn-sm" onClick={() => openGuest360(g.id)}>Guest 360°</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selectedGuest && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-lg">
            <div className="modal-header">
              <div className="modal-title-group">
                <span className="modal-badge-room"><Award size={12} style={{ display: 'inline' }} /> {selectedGuest.guest.loyalty_tier}</span>
                <h3 className="modal-title">{selectedGuest.guest.full_name}</h3>
              </div>
              <button className="modal-close-btn" onClick={() => setSelectedGuest(null)}><X size={16} /></button>
            </div>
            <div className="modal-body" style={{ display: 'grid', gap: 14 }}>
              <div className="modal-grid-2" style={{ fontSize: '0.84rem' }}>
                <div><strong>Phone:</strong> {selectedGuest.guest.phone}</div>
                <div><strong>Email:</strong> {selectedGuest.guest.email || '—'}</div>
                <div><strong>DOB:</strong> {selectedGuest.guest.dob || '—'}</div>
                <div><strong>City / District:</strong> {selectedGuest.guest.district || selectedGuest.guest.city || '—'}</div>
                <div>
                  <strong>Govt ID:</strong> {selectedGuest.guest.id_type} ({selectedGuest.guest.id_number || 'Pending'})
                  {selectedGuest.guest.id_locked ? (
                    <span className="badge-tag tag-success" style={{ marginLeft: 6 }}>Locked</span>
                  ) : null}
                </div>
                <div>
                  <strong>Verification:</strong>{' '}
                  {selectedGuest.guest.id_verified ? (
                    <span className="badge-tag tag-success">{selectedGuest.guest.id_verification_method || 'Verified'}</span>
                  ) : (
                    <span className="badge-tag">Unverified</span>
                  )}
                </div>
                <div className="col-span-2">
                  <strong>Address:</strong>{' '}
                  {selectedGuest.guest.address || '—'}
                  {selectedGuest.guest.pincode ? ` (PIN: ${selectedGuest.guest.pincode})` : ''}
                </div>
                <div className="col-span-2"><strong>Preferences:</strong> {selectedGuest.guest.preferences || 'None recorded'}</div>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Update Loyalty Tier:</span>
                {['Regular', 'Silver', 'Gold', 'VIP'].map(t => (
                  <button
                    key={t}
                    className={`btn btn-sm ${selectedGuest.guest.loyalty_tier === t ? 'btn-gold' : 'btn-outline'}`}
                    onClick={() => updateTier(selectedGuest.guest.id, t)}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <h4 style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: 6 }}>Stay History ({selectedGuest.stays.length})</h4>
              <div className="table-responsive">
                <table className="data-table">
                  <thead><tr><th>Ref</th><th>Room</th><th>Dates</th><th>Source</th><th>Status</th><th className="text-right">Folio</th></tr></thead>
                  <tbody>
                    {selectedGuest.stays.map(st => (
                      <tr key={st.id}>
                        <td>{st.id}</td>
                        <td>Rm {st.room_number} ({st.room_type})</td>
                        <td>{st.checkin_date} → {st.checkout_date}</td>
                        <td>{st.source}</td>
                        <td><span className="badge-tag">{st.status}</span></td>
                        <td className="text-right">
                          <button className="btn btn-outline btn-sm" onClick={() => { setSelectedGuest(null); onOpenFolio(st.id); }}>View</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
