import React, { useEffect, useState, useCallback } from 'react';
import { UserPlus, Users } from 'lucide-react';
import { api } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface TeamMember {
  id: number;
  email: string;
  full_name: string;
  role: string;
  role_label: string;
  department: string;
  status: string;
  created_at: string;
}

export function TeamPage() {
  const { showToast } = useToast();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [allowedRoles, setAllowedRoles] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('front_desk');

  const loadTeam = useCallback(async () => {
    try {
      const data = await api<{ members: TeamMember[]; allowedRoles: string[] }>('/api/saas/team');
      setMembers(data.members);
      setAllowedRoles(data.allowedRoles);
      if (data.allowedRoles.length > 0 && !data.allowedRoles.includes(role)) {
        setRole(data.allowedRoles[0]);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load team', 'danger');
    }
  }, [role, showToast]);

  useEffect(() => { loadTeam(); }, [loadTeam]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/saas/team', {
        method: 'POST',
        body: JSON.stringify({ full_name: name, email, password, role }),
      });
      showToast(`Staff account created for ${name}`, 'success');
      setName(''); setEmail(''); setPassword('');
      loadTeam();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create team account', 'danger');
    }
  };

  const toggleStatus = async (m: TeamMember) => {
    try {
      await api(`/api/saas/team/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: m.status === 'active' ? 'suspended' : 'active' }),
      });
      showToast('Account status updated', 'success');
      loadTeam();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action denied', 'danger');
    }
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Hotel Team &amp; Role Access Management</h2>
          <p className="summary-subtext">Provision GM, Manager, Front Desk, Housekeeping, Cleaner, and POS accounts for your property.</p>
        </div>
      </section>

      <section className="card">
        <div className="card-header"><h3 className="card-title"><UserPlus size={16} style={{ display: 'inline', marginRight: 6 }} />Create Hotel Team Account</h3></div>
        <form onSubmit={handleCreate} className="modal-grid-2">
          <div className="form-group">
            <label className="form-label">Full Name *</label>
            <input className="form-input" required value={name} onChange={e => setName(e.target.value)} placeholder="Staff full name" />
          </div>
          <div className="form-group">
            <label className="form-label">Login Email *</label>
            <input type="email" className="form-input" required value={email} onChange={e => setEmail(e.target.value)} placeholder="staff@hotel.com" />
          </div>
          <div className="form-group">
            <label className="form-label">Initial Password (6+ chars) *</label>
            <input type="password" className="form-input" required minLength={6} value={password} onChange={e => setPassword(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Role *</label>
            <select className="form-select" value={role} onChange={e => setRole(e.target.value)}>
              {allowedRoles.map(r => (
                <option key={r} value={r}>{r.replace('_', ' ').toUpperCase()}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-gold"><UserPlus size={14} /> Provision Staff ID</button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-header"><h3 className="card-title"><Users size={16} style={{ display: 'inline', marginRight: 6 }} />Property Staff Accounts ({members.length})</h3></div>
        <div className="table-responsive">
          <table className="data-table">
            <thead><tr><th>Name &amp; Email</th><th>Role</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {members.map(m => (
                <tr key={m.id}>
                  <td><strong>{m.full_name}</strong><div className="guest-cell-sub">{m.email}</div></td>
                  <td><span className="badge-tag">{m.role_label}</span></td>
                  <td><span className={`badge-tag ${m.status === 'active' ? 'tag-success' : 'tag-danger'}`}>{m.status}</span></td>
                  <td className="text-right">
                    {allowedRoles.includes(m.role) && (
                      <button className="btn btn-outline btn-sm" onClick={() => toggleStatus(m)}>
                        {m.status === 'active' ? 'Suspend' : 'Activate'}
                      </button>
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
