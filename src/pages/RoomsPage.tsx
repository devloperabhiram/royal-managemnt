import React, { useEffect, useState, useCallback } from 'react';
import { BedDouble, Plus, Tag } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Room } from '../types/pms.ts';

interface RatePlan {
  id: number;
  name: string;
  room_type: string;
  multiplier: number;
  start_date: string;
  end_date: string;
  active: number;
}

export function RoomsPage() {
  const { showToast } = useToast();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([]);
  const [floor, setFloor] = useState('all');
  const [editRoom, setEditRoom] = useState<Room | null>(null);
  const [editTariff, setEditTariff] = useState('');
  const [editStatus, setEditStatus] = useState('');

  // New rate plan form
  const [rpName, setRpName] = useState('');
  const [rpType, setRpType] = useState('All Categories');
  const [rpMult, setRpMult] = useState('1.15');
  const [rpStart, setRpStart] = useState(new Date().toISOString().slice(0, 10));
  const [rpEnd, setRpEnd] = useState(new Date().toISOString().slice(0, 10));

  const loadRooms = useCallback(async () => {
    try {
      const data = await api<{ rooms: Room[]; ratePlans: RatePlan[] }>('/api/rooms');
      setRooms(data.rooms);
      setRatePlans(data.ratePlans);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load rooms', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadRooms(); }, [loadRooms]);

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRoom) return;
    try {
      await api(`/api/rooms/${editRoom.number}`, {
        method: 'PATCH',
        body: JSON.stringify({ tariff: Number(editTariff), status: editStatus }),
      });
      showToast(`Room ${editRoom.number} updated`, 'success');
      setEditRoom(null);
      loadRooms();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const handleAddRatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/rooms/rate-plans', {
        method: 'POST',
        body: JSON.stringify({ name: rpName, room_type: rpType, multiplier: Number(rpMult), start_date: rpStart, end_date: rpEnd }),
      });
      showToast('Seasonal rate plan created', 'success');
      setRpName('');
      loadRooms();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add rate plan', 'danger');
    }
  };

  const toggleRatePlan = async (id: number) => {
    await api(`/api/rooms/rate-plans/${id}/toggle`, { method: 'PATCH' });
    loadRooms();
  };

  // Add Room form
  const [newNum, setNewNum] = useState('');
  const [newFloor, setNewFloor] = useState('ground');
  const [newType, setNewType] = useState('Deluxe Room');
  const [newTariff, setNewTariff] = useState('4500');

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ number: newNum, floor: newFloor, type: newType, tariff: Number(newTariff) }),
      });
      showToast(`Room ${newNum} added`, 'success');
      setNewNum('');
      loadRooms();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add room', 'danger');
    }
  };

  const categories = ['Deluxe Heritage', 'Deluxe Room', 'Executive Club', 'Royal Suite', 'Maharaja Presidential Villa', 'Presidential Suite'];
  const visibleRooms = rooms.filter(r => floor === 'all' || r.floor === floor);

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Room Inventory &amp; Dynamic Rate Plans</h2>
          <p className="summary-subtext">Configure 80 heritage keys, nightly tariffs, room categories, and seasonal rate multipliers.</p>
        </div>
      </section>

      {/* Category Summary */}
      <section className="metrics-grid">
        {categories.map(cat => {
          const list = rooms.filter(r => r.type === cat);
          const occ = list.filter(r => r.status === 'occupied').length;
          const avail = list.filter(r => r.status === 'available').length;
          const baseTariff = list[0]?.tariff || 0;
          return (
            <div className="metric-card" key={cat}>
              <div className="metric-top">
                <span className="metric-label">{cat}</span>
                <span className="metric-icon-box bg-gold-subtle"><BedDouble size={18} /></span>
              </div>
              <div className="metric-val-wrap">
                <span className="metric-value">{list.length}</span>
                <span className="metric-unit">{formatINR(baseTariff)} / night</span>
              </div>
              <div className="metric-footer">
                <span className="badge-tag tag-success">{avail} Clean</span>
                <span className="badge-tag">{occ} Occupied</span>
              </div>
            </div>
          );
        })}
      </section>

      {/* Seasonal Rate Plans */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title"><Tag size={16} style={{ display: 'inline', marginRight: 6 }} />Seasonal &amp; Corporate Rate Plans</h3>
            <p className="card-subtitle">Active yield multipliers applied on top of base room tariffs</p>
          </div>
        </div>
        <form onSubmit={handleAddRatePlan} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="Plan Name (e.g. Diwali Peak)" value={rpName} onChange={e => setRpName(e.target.value)} />
          <select className="form-select" style={{ width: 180 }} value={rpType} onChange={e => setRpType(e.target.value)}>
            <option value="All Categories">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <input type="number" step="0.05" className="form-input" style={{ width: 100 }} value={rpMult} onChange={e => setRpMult(e.target.value)} title="Multiplier e.g. 1.20 = +20%" />
          <input type="date" className="form-input" style={{ width: 140 }} value={rpStart} onChange={e => setRpStart(e.target.value)} />
          <input type="date" className="form-input" style={{ width: 140 }} value={rpEnd} onChange={e => setRpEnd(e.target.value)} />
          <button type="submit" className="btn btn-gold btn-sm"><Plus size={14} /> Add Rate Plan</button>
        </form>
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr><th>Plan Name</th><th>Category</th><th>Multiplier</th><th>Validity</th><th>State</th></tr>
            </thead>
            <tbody>
              {ratePlans.map(rp => (
                <tr key={rp.id}>
                  <td><strong>{rp.name}</strong></td>
                  <td>{rp.room_type}</td>
                  <td><span className="badge-tag">{rp.multiplier}× ({rp.multiplier >= 1 ? `+${Math.round((rp.multiplier - 1) * 100)}%` : `${Math.round((rp.multiplier - 1) * 100)}%`})</span></td>
                  <td>{rp.start_date} → {rp.end_date}</td>
                  <td>
                    <button className={`badge-tag ${rp.active ? 'tag-success' : ''}`} style={{ cursor: 'pointer', border: 'none' }} onClick={() => toggleRatePlan(rp.id)}>
                      {rp.active ? 'Active' : 'Paused'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Master Room Directory */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">Room Master Directory ({visibleRooms.length} Keys)</h3>
          <div className="floor-tabs-bar" style={{ marginBottom: 0 }}>
            {['all', 'ground', 'first', 'second', 'third'].map(f => (
              <button key={f} className={`floor-tab ${floor === f ? 'active' : ''}`} onClick={() => setFloor(f)}>
                {f === 'all' ? 'All Floors' : f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <form onSubmit={handleAddRoom} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <input className="form-input" style={{ width: 110 }} required placeholder="Room # (e.g. 101)" value={newNum} onChange={e => setNewNum(e.target.value)} />
          <select className="form-select" style={{ width: 130 }} value={newFloor} onChange={e => setNewFloor(e.target.value)}>
            <option value="ground">Ground</option>
            <option value="first">First</option>
            <option value="second">Second</option>
            <option value="third">Third</option>
          </select>
          <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Category" value={newType} onChange={e => setNewType(e.target.value)} />
          <input type="number" className="form-input" style={{ width: 110 }} required placeholder="Tariff ₹" value={newTariff} onChange={e => setNewTariff(e.target.value)} />
          <button type="submit" className="btn btn-gold btn-sm"><Plus size={14} /> Add Room</button>
        </form>
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr><th>Room #</th><th>Floor</th><th>Category</th><th>Tariff</th><th>Status</th><th>Resident / Note</th><th className="text-right">Edit</th></tr>
            </thead>
            <tbody>
              {visibleRooms.map(r => (
                <tr key={r.number}>
                  <td><strong>{r.number}</strong></td>
                  <td>{r.floor.toUpperCase()}</td>
                  <td>{r.type}</td>
                  <td>{formatINR(r.tariff)}</td>
                  <td><span className="badge-tag">{r.status}</span></td>
                  <td>{r.current_guest || r.notes || '—'}</td>
                  <td className="text-right">
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => { setEditRoom(r); setEditTariff(String(r.tariff)); setEditStatus(r.status); }}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {editRoom && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">Edit Room {editRoom.number} ({editRoom.type})</h3>
              <button className="modal-close-btn" onClick={() => setEditRoom(null)}>✕</button>
            </div>
            <form onSubmit={handleSaveRoom}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Nightly Base Tariff (₹)</label>
                  <input type="number" className="form-input" value={editTariff} onChange={e => setEditTariff(e.target.value)} required />
                </div>
                <div className="form-group">
                  <label className="form-label">Operational Status</label>
                  <select className="form-select" value={editStatus} onChange={e => setEditStatus(e.target.value)}>
                    <option value="available">Available Clean</option>
                    <option value="dirty">Dirty / Turnover</option>
                    <option value="cleaning">Cleaning in Progress</option>
                    <option value="maintenance">Maintenance (OOO)</option>
                    <option value="occupied">Occupied</option>
                  </select>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setEditRoom(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
