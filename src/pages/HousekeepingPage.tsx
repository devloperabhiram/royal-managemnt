import React, { useEffect, useState, useCallback } from 'react';
import { Sparkles, Plus, Wine, Archive } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { HousekeepingTask, Room } from '../types/pms.ts';
import type { QuickModalType } from '../components/QuickModals.tsx';

interface LostFoundItem {
  id: number;
  room_number: string;
  item_name: string;
  found_by: string;
  found_date: string;
  status: string;
  claimed_by: string | null;
  notes: string;
}

export function HousekeepingPage({ onOpenModal }: { onOpenModal: (m: QuickModalType) => void }) {
  const { showToast } = useToast();
  const [tasks, setTasks] = useState<HousekeepingTask[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [lostFound, setLostFound] = useState<LostFoundItem[]>([]);

  // Minibar charge form
  const [mbRoom, setMbRoom] = useState('');
  const [mbItem, setMbItem] = useState('');
  const [mbAmt, setMbAmt] = useState('');

  // Lost & found form
  const [lfRoom, setLfRoom] = useState('');
  const [lfItem, setLfItem] = useState('');
  const [lfBy, setLfBy] = useState('');

  const loadData = useCallback(async () => {
    try {
      const data = await api<{ tasks: HousekeepingTask[]; rooms: Room[]; lostAndFound: LostFoundItem[] }>('/api/housekeeping');
      setTasks(data.tasks);
      setRooms(data.rooms);
      setLostFound(data.lostAndFound);
      const occ = data.rooms.find(r => r.status === 'occupied');
      if (occ && !mbRoom) setMbRoom(occ.number);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load housekeeping', 'danger');
    }
  }, [mbRoom, showToast]);

  useEffect(() => { loadData(); }, [loadData]);

  const advanceTask = async (id: string, nextStatus: string) => {
    try {
      await api(`/api/housekeeping/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
      showToast(`Task ${id} moved to ${nextStatus}`, 'success');
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const postMinibar = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/housekeeping/minibar', {
        method: 'POST',
        body: JSON.stringify({ room_number: mbRoom, item_name: mbItem, amount: Number(mbAmt) }),
      });
      showToast(`Minibar charge (${formatINR(Number(mbAmt))}) posted to Room ${mbRoom} folio`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Minibar post failed', 'danger');
    }
  };

  const addLostFound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lfItem) return;
    await api('/api/housekeeping/lost-found', {
      method: 'POST',
      body: JSON.stringify({ room_number: lfRoom, item_name: lfItem, found_by: lfBy }),
    });
    setLfItem('');
    showToast('Lost & Found entry logged', 'success');
    loadData();
  };

  const markClaimed = async (id: number) => {
    const claimant = window.prompt('Claimed by (Guest Name):', 'Guest');
    if (!claimant) return;
    await api(`/api/housekeeping/lost-found/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Claimed', claimed_by: claimant }) });
    loadData();
  };

  const dirtyRooms = rooms.filter(r => r.hk_status === 'Dirty' || r.status === 'dirty');
  const cleaningRooms = rooms.filter(r => r.hk_status === 'Cleaning' || r.status === 'cleaning');
  const inspectRooms = rooms.filter(r => r.hk_status === 'Inspection');
  const occRooms = rooms.filter(r => r.status === 'occupied');

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Housekeeping &amp; Room Inspection</h2>
          <p className="summary-subtext">2-step room turnover workflow, supervisor inspection sign-off, minibar billing, and Lost &amp; Found.</p>
        </div>
        <div className="header-right">
          <button className="btn btn-gold" onClick={() => onOpenModal('create-task')}>
            <Plus size={15} /> <span>Assign Cleaning Task</span>
          </button>
        </div>
      </section>

      <section className="metrics-grid">
        <div className="metric-card card-accent-amber">
          <div className="metric-top"><span className="metric-label">Dirty / Turnover</span><Sparkles size={18} /></div>
          <div className="metric-val-wrap"><span className="metric-value text-amber">{dirtyRooms.length}</span><span className="metric-unit">Rooms</span></div>
        </div>
        <div className="metric-card card-accent-blue">
          <div className="metric-top"><span className="metric-label">Cleaning in Progress</span></div>
          <div className="metric-val-wrap"><span className="metric-value">{cleaningRooms.length}</span><span className="metric-unit">Rooms</span></div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-label">Awaiting Inspection</span></div>
          <div className="metric-val-wrap"><span className="metric-value text-purple">{inspectRooms.length}</span><span className="metric-unit">Supervisor Check</span></div>
        </div>
        <div className="metric-card card-accent-green">
          <div className="metric-top"><span className="metric-label">Clean &amp; Inspected</span></div>
          <div className="metric-val-wrap"><span className="metric-value text-success">{rooms.filter(r => r.hk_status === 'Clean').length}</span><span className="metric-unit">Ready</span></div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h3 className="card-title">Active Housekeeping Queue</h3>
          <p className="card-subtitle">Start Clean → Send to Inspection → Supervisor Sign-Off</p>
        </div>
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr><th>Task ID</th><th>Room</th><th>Service Type</th><th>Assigned Staff</th><th>Priority</th><th>Status</th><th className="text-right">Workflow</th></tr>
            </thead>
            <tbody>
              {tasks.map(t => (
                <tr key={t.id}>
                  <td><span className="badge-tag">{t.id}</span></td>
                  <td><strong>Room {t.room_number}</strong></td>
                  <td>{t.task_type}</td>
                  <td>{t.assigned_staff}</td>
                  <td><span className={`badge-tag ${t.priority === 'Urgent' ? 'tag-danger' : t.priority === 'High' ? 'tag-warning' : ''}`}>{t.priority}</span></td>
                  <td><span className="badge-tag">{t.status}</span></td>
                  <td className="text-right">
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      {t.status === 'Pending' && (
                        <button className="btn btn-outline btn-sm" onClick={() => advanceTask(t.id, 'In Progress')}>Start Clean</button>
                      )}
                      {t.status === 'In Progress' && (
                        <button className="btn btn-outline btn-sm" onClick={() => advanceTask(t.id, 'Inspection')}>Send to Inspect</button>
                      )}
                      {(t.status === 'Inspection' || t.status === 'In Progress' || t.status === 'Pending') && (
                        <button className="btn btn-gold btn-sm" onClick={() => advanceTask(t.id, 'Completed')}>Certify Clean</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title"><Wine size={16} style={{ display: 'inline', marginRight: 6 }} />Minibar Consumption → Guest Folio</h3>
          </div>
          <form onSubmit={postMinibar} style={{ display: 'grid', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">Occupied Room</label>
              <select className="form-select" value={mbRoom} onChange={e => setMbRoom(e.target.value)}>
                {occRooms.map(r => <option key={r.number} value={r.number}>Room {r.number}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Consumed Item(s)</label>
              <input className="form-input" value={mbItem} onChange={e => setMbItem(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label">Charge Amount (₹)</label>
              <input type="number" className="form-input" value={mbAmt} onChange={e => setMbAmt(e.target.value)} required min={1} />
            </div>
            <button type="submit" className="btn btn-gold">Post Minibar Charge to Room Folio</button>
          </form>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title"><Archive size={16} style={{ display: 'inline', marginRight: 6 }} />Lost &amp; Found Register</h3>
          </div>
          <form onSubmit={addLostFound} style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <input className="form-input" style={{ width: 80 }} placeholder="Rm #" value={lfRoom} onChange={e => setLfRoom(e.target.value)} />
            <input className="form-input" style={{ flex: 1 }} placeholder="Item description..." value={lfItem} onChange={e => setLfItem(e.target.value)} required />
            <input className="form-input" style={{ width: 120 }} placeholder="Found by" value={lfBy} onChange={e => setLfBy(e.target.value)} />
            <button type="submit" className="btn btn-outline btn-sm">Log</button>
          </form>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Room</th><th>Item</th><th>Found By</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {lostFound.map(lf => (
                  <tr key={lf.id}>
                    <td>{lf.room_number}</td>
                    <td><strong>{lf.item_name}</strong></td>
                    <td>{lf.found_by}</td>
                    <td><span className={`badge-tag ${lf.status === 'Claimed' ? 'tag-success' : 'tag-warning'}`}>{lf.status}</span></td>
                    <td className="text-right">
                      {lf.status === 'Stored' ? (
                        <button className="link-btn-sm" onClick={() => markClaimed(lf.id)}>Mark Claimed</button>
                      ) : (
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{lf.claimed_by}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
