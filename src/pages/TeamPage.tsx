import React, { useEffect, useState, useCallback } from 'react';
import { UserPlus, Users, Trash2, Edit3, X } from 'lucide-react';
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
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState('front_desk');

  // Edit / Password Reset Modal
  const [editMember, setEditMember] = useState<TeamMember | null>(null);
  const [emName, setEmName] = useState('');
  const [emRole, setEmRole] = useState('');
  const [emPass, setEmPass] = useState('');
  const [emConfirmPass, setEmConfirmPass] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TeamMember | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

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
    if (password.length < 6) {
      showToast('Initial password must be at least 6 characters.', 'danger');
      return;
    }
    if (password !== confirmPassword) {
      showToast('Initial Password and Confirm Initial Password do not match.', 'danger');
      return;
    }
    try {
      await api('/api/saas/team', {
        method: 'POST',
        body: JSON.stringify({ full_name: name, email, password, confirm_password: confirmPassword, role }),
      });
      showToast(`Staff account created for ${name}`, 'success');
      setName(''); setEmail(''); setPassword(''); setConfirmPassword('');
      loadTeam();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create team account', 'danger');
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editMember) return;
    if (emPass) {
      if (emPass.length < 6) {
        showToast('New password must be at least 6 characters.', 'danger');
        return;
      }
      if (emPass !== emConfirmPass) {
        showToast('New password and confirm password do not match.', 'danger');
        return;
      }
    }
    try {
      await api(`/api/saas/team/${editMember.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: emName,
          role: emRole,
          ...(emPass.length >= 6 ? { password: emPass, confirm_password: emConfirmPass } : {}),
        }),
      });
      showToast(`Updated account for ${emName}`, 'success');
      setEditMember(null);
      loadTeam();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update staff account', 'danger');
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

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api(`/api/saas/team/${deleteTarget.id}?email=${encodeURIComponent(deleteTarget.email)}`, { method: 'DELETE' });
      setMembers(prev => prev.filter(m => m.id !== deleteTarget.id && m.email.toLowerCase() !== deleteTarget.email.toLowerCase()));
      showToast(`Deleted ${deleteTarget.email}`, 'success');
      setDeleteTarget(null);
      await loadTeam();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'danger');
    } finally {
      setDeleteBusy(false);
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
            <label className="form-label">Confirm Initial Password *</label>
            <input type="password" className="form-input" required minLength={6} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} />
            {confirmPassword && password !== confirmPassword && (
              <span style={{ fontSize: '0.74rem', color: 'var(--color-danger)' }}>Passwords do not match</span>
            )}
          </div>
          <div className="form-group col-span-2">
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
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setEditMember(m);
                            setEmName(m.full_name);
                            setEmRole(m.role);
                            setEmPass('');
                            setEmConfirmPass('');
                          }}
                        >
                          <Edit3 size={12} /> Edit
                        </button>
                        <button className="btn btn-outline btn-sm" onClick={() => toggleStatus(m)}>
                          {m.status === 'active' ? 'Suspend' : 'Activate'}
                        </button>
                        <button className="btn btn-outline btn-sm" style={{ color: 'var(--color-danger)' }} onClick={() => setDeleteTarget(m)}>
                          <Trash2 size={12} />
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

      {editMember && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">Edit Staff — {editMember.email}</h3>
              <button className="modal-close-btn" onClick={() => setEditMember(null)}><X size={16} /></button>
            </div>
            <form onSubmit={handleEditSave} className="modal-body">
              <div className="form-group"><label className="form-label">Full Name</label><input className="form-input" required value={emName} onChange={e => setEmName(e.target.value)} /></div>
              <div className="form-group">
                <label className="form-label">Role</label>
                <select className="form-select" value={emRole} onChange={e => setEmRole(e.target.value)}>
                  {allowedRoles.map(r => (
                    <option key={r} value={r}>{r.replace('_', ' ').toUpperCase()}</option>
                  ))}
                </select>
              </div>
              <div className="form-group"><label className="form-label">Reset Password (optional, 6+ chars)</label><input type="password" className="form-input" value={emPass} onChange={e => setEmPass(e.target.value)} /></div>
              {emPass && (
                <div className="form-group">
                  <label className="form-label">Confirm Reset Password *</label>
                  <input type="password" className="form-input" value={emConfirmPass} onChange={e => setEmConfirmPass(e.target.value)} />
                  {emConfirmPass && emPass !== emConfirmPass && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--color-danger)' }}>Passwords do not match</span>
                  )}
                </div>
              )}
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setEditMember(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {deleteTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">Confirm Delete Account</h3>
              <button className="modal-close-btn" onClick={() => !deleteBusy && setDeleteTarget(null)}><X size={16} /></button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: '0.88rem' }}>
                Delete staff account <strong>{deleteTarget.full_name}</strong> ({deleteTarget.email})?
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-gold"
                style={{ background: 'var(--color-danger)', borderColor: 'var(--color-danger)', color: '#fff' }}
                disabled={deleteBusy}
                onClick={confirmDelete}
              >
                {deleteBusy ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
