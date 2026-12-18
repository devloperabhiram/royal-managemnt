import React, { useEffect, useState, useCallback } from 'react';
import {
  FileText, Shield, CreditCard, Download, LifeBuoy, HardDrive, Plus, Trash2, Upload, Save
} from 'lucide-react';
import { api, getActiveHotelId } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface DocRow {
  id: number;
  category: string;
  title: string;
  reference_no: string;
  entity_name: string;
  file_url: string;
  expiry_date: string;
  access_scope: string;
  status: string;
  created_at: string;
}

interface SubInfo {
  hotel: { hotel_name: string; plan: string; status: string; total_rooms: number; created_at: string } | null;
  usage: { properties: number; staff: number; rooms: number; documents: number };
  integrations: { firebaseAuth: boolean; supabaseStorage: boolean; resendEmail: boolean; n8nAutomation: boolean };
}

interface ProfileInfo {
  id: number;
  email: string;
  full_name: string;
  phone: string;
  two_factor_enabled: number;
  preferred_language: string;
  timezone: string;
}

interface TicketRow {
  id: string;
  category: string;
  priority: string;
  subject: string;
  description: string;
  status: string;
  created_at: string;
}

interface BackupRow {
  id: string;
  backup_type: string;
  record_count: number;
  file_size_kb: number;
  status: string;
  notes: string;
  created_at: string;
}

export function OwnerGovernancePage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'docs' | 'account' | 'exports' | 'continuity'>('docs');

  const [docs, setDocs] = useState<DocRow[]>([]);
  const [sub, setSub] = useState<SubInfo | null>(null);
  const [profile, setProfile] = useState<ProfileInfo | null>(null);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [backups, setBackups] = useState<BackupRow[]>([]);

  // Document form
  const [dCategory, setDCategory] = useState('GST & Tax Registration');
  const [dTitle, setDTitle] = useState('');
  const [dRef, setDRef] = useState('');
  const [dEntity, setDEntity] = useState('');
  const [dExpiry, setDExpiry] = useState('');
  const [dFileUrl, setDFileUrl] = useState('');

  // Profile state
  const [pName, setPName] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pLang, setPLang] = useState('English');
  const [p2fa, setP2fa] = useState(false);
  const [pNewPass, setPNewPass] = useState('');

  // Ticket state
  const [tCat, setTCat] = useState('Technical Support');
  const [tPrio, setTPrio] = useState('Normal');
  const [tSubj, setTSubj] = useState('');
  const [tDesc, setTDesc] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [dRes, sRes, pRes, tRes, bRes] = await Promise.all([
        api<{ documents: DocRow[] }>('/api/owner/documents'),
        api<SubInfo>('/api/owner/subscription'),
        api<{ profile: ProfileInfo }>('/api/owner/profile'),
        api<{ tickets: TicketRow[] }>('/api/owner/support-tickets'),
        api<{ backups: BackupRow[] }>('/api/owner/backups'),
      ]);
      setDocs(dRes.documents);
      setSub(sRes);
      setProfile(pRes.profile);
      if (pRes.profile) {
        setPName(pRes.profile.full_name || '');
        setPPhone(pRes.profile.phone || '');
        setPLang(pRes.profile.preferred_language || 'English');
        setP2fa(Boolean(pRes.profile.two_factor_enabled));
      }
      setTickets(tRes.tickets);
      setBackups(bRes.backups);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load governance tools', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const uploadDocFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result || '').split(',')[1] || '';
      const out = await api<{ uploaded: boolean; path?: string; publicUrl?: string; error?: string }>('/api/saas/storage/upload', {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, contentType: file.type, base64Content: b64, folder: 'owner-compliance' }),
      });
      if (out.uploaded) {
        setDFileUrl(out.publicUrl || out.path || '');
        showToast('Document uploaded to cloud storage', 'success');
      } else {
        showToast(out.error || 'Cloud upload optional — you can save record metadata directly', 'info');
      }
    };
    reader.readAsDataURL(file);
  };

  const addDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/documents', {
      method: 'POST',
      body: JSON.stringify({
        category: dCategory, title: dTitle, reference_no: dRef, entity_name: dEntity,
        expiry_date: dExpiry, file_url: dFileUrl,
      }),
    });
    showToast(`Document "${dTitle}" archived`, 'success');
    setDTitle(''); setDRef(''); setDEntity(''); setDExpiry(''); setDFileUrl('');
    loadAll();
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/owner/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: pName, phone: pPhone, preferred_language: pLang,
          two_factor_enabled: p2fa, new_password: pNewPass || undefined,
        }),
      });
      showToast('Owner profile & security updated', 'success');
      setPNewPass('');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Profile update failed', 'danger');
    }
  };

  const downloadExport = async (dataset: string, format: 'csv' | 'json') => {
    const hid = getActiveHotelId();
    const res = await fetch(`/api/owner/export/${dataset}?format=${format}`, {
      credentials: 'include',
      headers: hid ? { 'x-hotel-id': hid } : {},
    });
    if (!res.ok) {
      showToast('Export failed', 'danger');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dataset}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Downloaded ${dataset}.${format}`, 'success');
  };

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/support-tickets', {
      method: 'POST',
      body: JSON.stringify({ category: tCat, priority: tPrio, subject: tSubj, description: tDesc }),
    });
    showToast('Support ticket submitted', 'success');
    setTSubj(''); setTDesc('');
    loadAll();
  };

  const triggerBackup = async () => {
    await api('/api/owner/backups', { method: 'POST', body: JSON.stringify({ notes: 'Manual owner snapshot' }) });
    showToast('Full property JSON backup created', 'success');
    loadAll();
  };

  const downloadBackup = async (id: string) => {
    const hid = getActiveHotelId();
    const res = await fetch(`/api/owner/backups/${id}/download`, {
      credentials: 'include',
      headers: hid ? { 'x-hotel-id': hid } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-${id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> Compliance, SaaS &amp; Continuity</span></div>
          <h2 className="welcome-heading">Compliance Documents, Profile, Exports, Support &amp; Backups</h2>
          <p className="summary-subtext">Track licenses and expiry alerts, manage SaaS plan and owner security, export CSV/JSON data, and create instant backups.</p>
        </div>
      </section>

      <div className="channel-pills">
        {[
          { key: 'docs', label: `Compliance & Docs (${docs.length})`, icon: <FileText size={14} /> },
          { key: 'account', label: 'Plan, Integrations & Profile', icon: <CreditCard size={14} /> },
          { key: 'exports', label: 'Data Export Center (CSV/JSON)', icon: <Download size={14} /> },
          { key: 'continuity', label: `Helpdesk (${tickets.length}) & Backups (${backups.length})`, icon: <HardDrive size={14} /> },
        ].map(t => (
          <button key={t.key} className={`btn btn-sm ${tab === t.key ? 'btn-gold' : 'btn-outline'}`} onClick={() => setTab(t.key as typeof tab)}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'docs' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><FileText size={15} style={{ display: 'inline', marginRight: 6 }} />Add License / Compliance / Contract Record</h3></div>
            <form onSubmit={addDoc} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Category</label>
                <select className="form-select" value={dCategory} onChange={e => setDCategory(e.target.value)}>
                  <option>GST &amp; Tax Registration</option><option>Fire Safety NOC</option><option>Trade License</option>
                  <option>Property Documents</option><option>Employee Documents</option><option>Vendor Agreement</option><option>Guest Registration Record</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Document Title *</label><input className="form-input" required placeholder="e.g. Annual Fire Safety NOC" value={dTitle} onChange={e => setDTitle(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Reference / License No.</label><input className="form-input" value={dRef} onChange={e => setDRef(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Entity / Expiry Date</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" placeholder="Property/Person" value={dEntity} onChange={e => setDEntity(e.target.value)} />
                  <input type="date" className="form-input" value={dExpiry} onChange={e => setDExpiry(e.target.value)} />
                </div>
              </div>
              <div className="form-group col-span-2">
                <label className="form-label">Upload File to Supabase Storage or Paste URL</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input className="form-input" style={{ flex: 1, minWidth: 180 }} placeholder="Stored file URL / path" value={dFileUrl} onChange={e => setDFileUrl(e.target.value)} />
                  <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer' }}>
                    <Upload size={13} /> Upload File
                    <input type="file" style={{ display: 'none' }} onChange={uploadDocFile} />
                  </label>
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Save Record</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Document</th><th>Category</th><th>Ref No</th><th>Expiry</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {docs.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No compliance or digital documents stored yet.</td></tr>
                  ) : docs.map(d => (
                    <tr key={d.id}>
                      <td><strong>{d.title}</strong><div className="guest-cell-sub">{d.entity_name}</div></td>
                      <td>{d.category}</td>
                      <td>{d.reference_no || '—'}</td>
                      <td>{d.expiry_date || 'No Expiry'}</td>
                      <td><span className="badge-tag tag-success">{d.status}</span></td>
                      <td className="text-right">
                        <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/documents/${d.id}`, { method: 'DELETE' }); loadAll(); }}>
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === 'account' && (
        <div className="analytics-row">
          <section className="card">
            <div className="card-header"><h3 className="card-title"><CreditCard size={15} style={{ display: 'inline', marginRight: 6 }} />SaaS Plan &amp; Connected Integrations</h3></div>
            {sub && (
              <div style={{ display: 'grid', gap: 12 }}>
                <div className="shift-summary-grid">
                  <div className="shift-stat-box"><span>Current Plan</span><strong>{sub.hotel?.plan || 'Enterprise SaaS'}</strong><small>Status: {sub.hotel?.status || 'active'}</small></div>
                  <div className="shift-stat-box"><span>Properties / Rooms</span><strong>{sub.usage.properties} / {sub.usage.rooms}</strong><small>Staff: {sub.usage.staff} • Docs: {sub.usage.documents}</small></div>
                </div>
                <div className="channel-pills">
                  <span className={`badge-tag ${sub.integrations.firebaseAuth ? 'tag-success' : 'tag-warning'}`}>Firebase Auth/DB: {sub.integrations.firebaseAuth ? 'Connected' : 'Pending'}</span>
                  <span className={`badge-tag ${sub.integrations.supabaseStorage ? 'tag-success' : 'tag-warning'}`}>Supabase Storage: {sub.integrations.supabaseStorage ? 'Connected' : 'Pending'}</span>
                  <span className={`badge-tag ${sub.integrations.resendEmail ? 'tag-success' : 'tag-warning'}`}>Resend Email: {sub.integrations.resendEmail ? 'Connected' : 'Pending'}</span>
                  <span className={`badge-tag ${sub.integrations.n8nAutomation ? 'tag-success' : 'tag-warning'}`}>n8n Automation: {sub.integrations.n8nAutomation ? 'Connected' : 'Local'}</span>
                </div>
                <button
                  className="btn btn-outline btn-sm"
                  onClick={async () => {
                    await api('/api/owner/subscription/request', { method: 'POST', body: JSON.stringify({ target_plan: 'Enterprise Multi-Property Unlimited' }) });
                    showToast('Plan upgrade request logged in Support Desk', 'success');
                    loadAll();
                  }}
                >
                  Request Plan Upgrade / Change
                </button>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title"><Shield size={15} style={{ display: 'inline', marginRight: 6 }} />Owner Profile &amp; Security Settings</h3></div>
            <form onSubmit={saveProfile} style={{ display: 'grid', gap: 10 }}>
              <div className="form-group"><label className="form-label">Owner Name</label><input className="form-input" value={pName} onChange={e => setPName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Email Address</label><input className="form-input" disabled value={profile?.email || ''} /></div>
              <div className="modal-grid-2">
                <div className="form-group"><label className="form-label">Mobile Number</label><input className="form-input" value={pPhone} onChange={e => setPPhone(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Language</label>
                  <select className="form-select" value={pLang} onChange={e => setPLang(e.target.value)}><option>English</option><option>Hindi</option></select>
                </div>
              </div>
              <div className="form-group"><label className="form-label">Change Password (optional, 6+ chars)</label><input type="password" className="form-input" placeholder="Leave blank to keep current password" value={pNewPass} onChange={e => setPNewPass(e.target.value)} /></div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem' }}>
                <input type="checkbox" checked={p2fa} onChange={e => setP2fa(e.target.checked)} /> Enable Two-Factor Authentication Preference
              </label>
              <button type="submit" className="btn btn-gold"><Save size={14} /> Update Profile &amp; Security</button>
            </form>
          </section>
        </div>
      )}

      {tab === 'exports' && (
        <section className="card">
          <div className="card-header"><h3 className="card-title"><Download size={15} style={{ display: 'inline', marginRight: 6 }} />One-Click Real Data Exports (CSV &amp; JSON)</h3></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 12 }}>
            {[
              { id: 'properties', label: 'Properties Portfolio' },
              { id: 'guests', label: 'Guest CRM Directory' },
              { id: 'bookings', label: 'All Bookings & Stays' },
              { id: 'finance', label: 'Financial Transactions' },
              { id: 'staff', label: 'Staff & Payroll Roster' },
              { id: 'inventory', label: 'Inventory & Stock' },
              { id: 'audit', label: 'Security & Audit Trail' },
            ].map(ds => (
              <div key={ds.id} className="hk-task-item" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
                <strong>{ds.label}</strong>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-gold btn-sm" onClick={() => downloadExport(ds.id, 'csv')}>CSV</button>
                  <button className="btn btn-outline btn-sm" onClick={() => downloadExport(ds.id, 'json')}>JSON</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'continuity' && (
        <div className="analytics-row">
          <section className="card">
            <div className="card-header"><h3 className="card-title"><LifeBuoy size={15} style={{ display: 'inline', marginRight: 6 }} />Helpdesk &amp; Support Tickets</h3></div>
            <form onSubmit={createTicket} style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
              <div className="modal-grid-2">
                <select className="form-select" value={tCat} onChange={e => setTCat(e.target.value)}>
                  <option>Technical Support</option><option>Billing Support</option><option>Account Support</option><option>Feature Request</option><option>Bug Report</option>
                </select>
                <select className="form-select" value={tPrio} onChange={e => setTPrio(e.target.value)}><option>Normal</option><option>High</option><option>Urgent</option></select>
              </div>
              <input className="form-input" required placeholder="Subject *" value={tSubj} onChange={e => setTSubj(e.target.value)} />
              <textarea className="form-input" rows={2} required placeholder="Describe your request *" value={tDesc} onChange={e => setTDesc(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Create Support Ticket</button>
            </form>
            <div style={{ display: 'grid', gap: 8 }}>
              {tickets.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No support tickets submitted.</p> : tickets.map(t => (
                <div key={t.id} className="hk-task-item">
                  <div><strong>{t.subject}</strong><div className="guest-cell-sub">{t.id} • {t.category} • {t.priority}</div></div>
                  <span className="badge-tag tag-info">{t.status}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h3 className="card-title"><HardDrive size={15} style={{ display: 'inline', marginRight: 6 }} />Business Backups &amp; Recovery</h3>
              <button className="btn btn-gold btn-sm" onClick={triggerBackup}><Plus size={13} /> Create Snapshot</button>
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {backups.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No manual backup snapshots created yet. Click "Create Snapshot" above.</p> : backups.map(b => (
                <div key={b.id} className="hk-task-item">
                  <div><strong>{b.id}</strong><div className="guest-cell-sub">{b.record_count} records • {b.file_size_kb} KB • {b.created_at}</div></div>
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBackup(b.id)}><Download size={12} /> JSON</button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
