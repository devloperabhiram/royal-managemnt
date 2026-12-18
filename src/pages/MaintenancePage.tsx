import React, { useEffect, useState, useCallback } from 'react';
import { Wrench, Plus, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { api } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface Ticket {
  id: string;
  room_number: string | null;
  location: string;
  category: string;
  title: string;
  description: string;
  priority: string;
  block_room_ooo: number;
  assigned_to: string;
  status: 'Open' | 'In Progress' | 'Resolved';
  created_at: string;
}

export function MaintenancePage() {
  const { showToast } = useToast();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [roomNum, setRoomNum] = useState('');
  const [category, setCategory] = useState('AC / HVAC');
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('High');
  const [blockOoo, setBlockOoo] = useState(true);
  const [assignedTo, setAssignedTo] = useState('Engineering Team');

  const loadTickets = useCallback(async () => {
    try {
      const data = await api<{ tickets: Ticket[] }>('/api/ops/maintenance');
      setTickets(data.tickets);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load tickets', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadTickets(); }, [loadTickets]);

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/ops/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          room_number: roomNum.trim() || undefined,
          location: roomNum.trim() ? `Room ${roomNum.trim()}` : 'Heritage Lobby / Common Area',
          category,
          title,
          priority,
          block_room_ooo: blockOoo && Boolean(roomNum.trim()),
          assigned_to: assignedTo,
        }),
      });
      setTitle('');
      setRoomNum('');
      showToast('Engineering work order created', 'success');
      loadTickets();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create ticket', 'danger');
    }
  };

  const updateStatus = async (id: string, status: string) => {
    await api(`/api/ops/maintenance/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    showToast(`Ticket ${id} marked ${status}`, 'success');
    loadTickets();
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Engineering &amp; Property Maintenance</h2>
          <p className="summary-subtext">Log HVAC, plumbing, and heritage restoration tickets with automatic Out-of-Order (OOO) room blocking.</p>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h3 className="card-title"><Wrench size={16} style={{ display: 'inline', marginRight: 6 }} />Log New Maintenance Work Order</h3>
        </div>
        <form onSubmit={createTicket} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div className="form-group">
            <label className="form-label">Room # (optional)</label>
            <input className="form-input" placeholder="e.g. 205" value={roomNum} onChange={e => setRoomNum(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Category</label>
            <select className="form-select" value={category} onChange={e => setCategory(e.target.value)}>
              <option value="AC / HVAC">AC / HVAC</option>
              <option value="Plumbing">Plumbing</option>
              <option value="Electrical">Electrical</option>
              <option value="Carpentry & Polish">Carpentry &amp; Polish</option>
              <option value="IT / Wi-Fi">IT / Wi-Fi</option>
            </select>
          </div>
          <div className="form-group maint-title-span">
            <label className="form-label">Issue Title *</label>
            <input className="form-input" required placeholder="e.g. Geyser thermostat fault" value={title} onChange={e => setTitle(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Priority</label>
            <select className="form-select" value={priority} onChange={e => setPriority(e.target.value)}>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Normal">Normal</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Technician</label>
            <input className="form-input" value={assignedTo} onChange={e => setAssignedTo(e.target.value)} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', paddingBottom: 8 }}>
            <input type="checkbox" checked={blockOoo} onChange={e => setBlockOoo(e.target.checked)} />
            <span><ShieldAlert size={13} style={{ display: 'inline' }} /> Block Room OOO</span>
          </label>
          <button type="submit" className="btn btn-gold"><Plus size={14} /> Create Ticket</button>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <h3 className="card-title">Work Orders ({tickets.length})</h3>
        </div>
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr><th>Ticket</th><th>Location</th><th>Issue</th><th>Category</th><th>Priority</th><th>Engineer</th><th>Status</th><th className="text-right">Action</th></tr>
            </thead>
            <tbody>
              {tickets.map(t => (
                <tr key={t.id}>
                  <td><span className="badge-tag">{t.id}</span></td>
                  <td><strong>{t.location}</strong>{t.block_room_ooo ? <div className="guest-cell-sub text-danger">Room Blocked OOO</div> : null}</td>
                  <td>{t.title}</td>
                  <td>{t.category}</td>
                  <td><span className={`badge-tag ${t.priority === 'Critical' ? 'tag-danger' : 'tag-warning'}`}>{t.priority}</span></td>
                  <td>{t.assigned_to}</td>
                  <td><span className={`badge-tag ${t.status === 'Resolved' ? 'tag-success' : ''}`}>{t.status}</span></td>
                  <td className="text-right">
                    {t.status !== 'Resolved' && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        {t.status === 'Open' && (
                          <button className="btn btn-outline btn-sm" onClick={() => updateStatus(t.id, 'In Progress')}>Start</button>
                        )}
                        <button className="btn btn-gold btn-sm" onClick={() => updateStatus(t.id, 'Resolved')}>
                          <CheckCircle2 size={13} /> Resolve &amp; Release
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
