import React, { useEffect, useState, useCallback } from 'react';
import {
  Megaphone, LifeBuoy, Globe, Settings, ShieldAlert, Download, Layers, Plus, Save, Send, CheckCircle2
} from 'lucide-react';
import { api } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

export function SuperAdminOpsPage({ initialTab, lockedTab, focusSection }: { initialTab?: string; lockedTab?: boolean; focusSection?: string } = {}) {
  const { hasPlatformPerm } = useAuth();
  const { showToast } = useToast();
  const show = (k: string) => !focusSection || focusSection === k;

  const availableTabs = [
    { key: 'comms', label: 'Announcements & Support Helpdesk', icon: <Megaphone size={14} />, perm: 'sa-comms' },
    { key: 'cms', label: 'CMS, Feature Flags & Domains', icon: <Globe size={14} />, perm: 'sa-cms' },
    { key: 'extra', label: 'Leads, Referrals, Chains & Roadmap', icon: <Layers size={14} />, perm: 'sa-extra' },
    { key: 'security', label: 'Global Settings, Risk, Audit & Exports', icon: <ShieldAlert size={14} />, perm: 'sa-security' },
  ].filter(t => hasPlatformPerm(t.perm, 'view'));

  const [tab, setTab] = useState(initialTab || availableTabs[0]?.key || 'comms');

  const [announcements, setAnnouncements] = useState<Array<Record<string, unknown>>>([]);
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [cmsPages, setCmsPages] = useState<Array<Record<string, unknown>>>([]);
  const [flags, setFlags] = useState<Array<Record<string, unknown>>>([]);
  const [extra, setExtra] = useState<{
    leads: Array<Record<string, unknown>>;
    referrals: Array<Record<string, unknown>>;
    incidents: Array<Record<string, unknown>>;
    domains: Array<Record<string, unknown>>;
    roadmap: Array<Record<string, unknown>>;
    riskCases: Array<Record<string, unknown>>;
    chains: Array<Record<string, unknown>>;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [loginHistory, setLoginHistory] = useState<Array<Record<string, unknown>>>([]);

  // Forms
  const [annTitle, setAnnTitle] = useState('');
  const [annCat, setAnnCat] = useState('Platform Update');
  const [annMsg, setAnnMsg] = useState('');
  const [annEmail, setAnnEmail] = useState(false);
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});

  const [cmsSlug, setCmsSlug] = useState('');
  const [cmsTitle, setCmsTitle] = useState('');
  const [cmsContent, setCmsContent] = useState('');
  const [flagKey, setFlagKey] = useState('');
  const [flagTitle, setFlagTitle] = useState('');
  const [domName, setDomName] = useState('');

  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadProp, setLeadProp] = useState('');
  const [refCode, setRefCode] = useState('');
  const [refName, setRefName] = useState('');
  const [chainName, setChainName] = useState('');
  const [roadTitle, setRoadTitle] = useState('');
  const [incTitle, setIncTitle] = useState('');
  const [riskEmail, setRiskEmail] = useState('');
  const [riskDesc, setRiskDesc] = useState('');

  const [quotasData, setQuotasData] = useState<{
    quotas: Array<Record<string, unknown>>;
    privacyRequests: Array<Record<string, unknown>>;
    globalOffers: Array<Record<string, unknown>>;
    maintenanceHistory: Array<Record<string, unknown>>;
  } | null>(null);
  const [goCode, setGoCode] = useState('');
  const [goTitle, setGoTitle] = useState('');
  const [goVal, setGoVal] = useState('20');
  const [prvEmail, setPrvEmail] = useState('');
  const [prvType, setPrvType] = useState('Data Export');

  // Global config drafts
  const [platName, setPlatName] = useState('');
  const [currency, setCurrency] = useState('INR (₹)');
  const [tz, setTz] = useState('Asia/Kolkata');
  const [maintMode, setMaintMode] = useState(false);
  const [maintMsg, setMaintMsg] = useState('');
  const [regEnabled, setRegEnabled] = useState(true);
  const [twoFaReq, setTwoFaReq] = useState(false);

  const loadAll = useCallback(async () => {
    const tasks: Promise<unknown>[] = [];
    if (hasPlatformPerm('sa-comms', 'view') || hasPlatformPerm('sa-support', 'view')) {
      tasks.push(api<{ announcements: Array<Record<string, unknown>>; tickets: Array<Record<string, unknown>> }>('/api/superadmin/comms-support').then(r => { setAnnouncements(r.announcements); setTickets(r.tickets); }).catch(() => {}));
    }
    if (hasPlatformPerm('sa-cms', 'view')) {
      tasks.push(api<{ settings: Record<string, unknown>; cms: Array<Record<string, unknown>>; flags: Array<Record<string, unknown>> }>('/api/superadmin/platform-config').then(r => {
        setSettings(r.settings);
        if (r.settings) {
          setPlatName(String(r.settings.platform_name || ''));
          setCurrency(String(r.settings.default_currency || 'INR (₹)'));
          setTz(String(r.settings.timezone || 'Asia/Kolkata'));
          setMaintMode(Boolean(r.settings.maintenance_mode));
          setMaintMsg(String(r.settings.maintenance_message || ''));
          setRegEnabled(Boolean(r.settings.registration_enabled));
          setTwoFaReq(Boolean(r.settings.two_factor_required));
        }
        setCmsPages(r.cms);
        setFlags(r.flags);
      }).catch(() => {}));
    }
    if (hasPlatformPerm('sa-extra', 'view') || hasPlatformPerm('sa-security', 'view')) {
      tasks.push(api<typeof extra>('/api/superadmin/extra-overview').then(setExtra).catch(() => {}));
      tasks.push(api<NonNullable<typeof quotasData>>('/api/superadmin/quotas-success').then(setQuotasData).catch(() => {}));
    }
    if (hasPlatformPerm('sa-security', 'view')) {
      tasks.push(api<{ auditLogs: Array<Record<string, unknown>>; loginHistory: Array<Record<string, unknown>> }>('/api/superadmin/audit-logs').then(r => { setAuditLogs(r.auditLogs); setLoginHistory(r.loginHistory); }).catch(() => {}));
    }
    await Promise.all(tasks);
  }, [hasPlatformPerm]);

  useEffect(() => { loadAll(); }, [loadAll]);
  useEffect(() => {
    if (lockedTab && initialTab) {
      if (tab !== initialTab) setTab(initialTab);
      return;
    }
    if (initialTab && availableTabs.some(t => t.key === initialTab)) setTab(initialTab);
    else if (availableTabs.length > 0 && !availableTabs.some(t => t.key === tab)) setTab(availableTabs[0].key);
  }, [availableTabs, tab, initialTab, lockedTab]);

  const downloadCsv = async (dataset: string) => {
    const res = await fetch(`/api/superadmin/export/${dataset}`, { credentials: 'include' });
    if (!res.ok) { showToast('Export denied or failed', 'danger'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `platform-${dataset}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      {!lockedTab && (
        <>
          <section className="dashboard-header-panel">
            <div className="header-left">
              <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> Platform Operations &amp; Enterprise Controls</span></div>
              <h2 className="welcome-heading">Communications, Support, CMS, Risk, Security &amp; Exports</h2>
              <p className="summary-subtext">Broadcast platform notices, resolve owner tickets, control maintenance mode, track leads/referrals, and export audits.</p>
            </div>
          </section>

          <div className="channel-pills">
            {availableTabs.map(t => (
              <button key={t.key} className={`btn btn-sm ${tab === t.key ? 'btn-gold' : 'btn-outline'}`} onClick={() => setTab(t.key)}>
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'comms' && (
        <div className="analytics-row">
          {show('comms') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Megaphone size={15} style={{ display: 'inline', marginRight: 6 }} />Broadcast Platform Announcement ({announcements.length})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/announcements', { method: 'POST', body: JSON.stringify({ title: annTitle, category: annCat, message: annMsg, sendEmail: annEmail }) });
                showToast('Announcement published', 'success');
                setAnnTitle(''); setAnnMsg('');
                loadAll();
              }}
              style={{ display: 'grid', gap: 10, marginBottom: 14 }}
            >
              <input className="form-input" required placeholder="Announcement Title *" value={annTitle} onChange={e => setAnnTitle(e.target.value)} />
              <select className="form-select" value={annCat} onChange={e => setAnnCat(e.target.value)}>
                <option>Platform Update</option><option>Maintenance Notice</option><option>Owner Notice</option><option>Security Advisory</option>
              </select>
              <textarea className="form-input" rows={2} required placeholder="Announcement message *" value={annMsg} onChange={e => setAnnMsg(e.target.value)} />
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem' }}>
                  <input type="checkbox" checked={annEmail} onChange={e => setAnnEmail(e.target.checked)} /> Also email active owners
                </label>
                <button type="submit" className="btn btn-gold btn-sm"><Send size={13} /> Publish</button>
              </div>
            </form>
            <div style={{ display: 'grid', gap: 8 }}>
              {announcements.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No announcements posted yet.</p> : announcements.map(a => (
                <div key={String(a.id)} className="hk-task-item">
                  <div><strong>{String(a.title)}</strong><div className="guest-cell-sub">{String(a.message)}</div></div>
                  <span className="badge-tag">{String(a.category)}</span>
                </div>
              ))}
            </div>
          </section>
          )}

          {show('support') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title"><LifeBuoy size={15} style={{ display: 'inline', marginRight: 6 }} />Platform Support &amp; Helpdesk ({tickets.length})</h3></div>
            <div style={{ display: 'grid', gap: 10 }}>
              {tickets.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Zero open support tickets.</p> : tickets.map(t => (
                <div key={String(t.id)} className="hk-task-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                    <strong>{String(t.subject)} — {String(t.hotel_name || t.owner_email)}</strong>
                    <span className={`badge-tag ${t.status === 'Resolved' ? 'tag-success' : 'tag-warning'}`}>{String(t.status)}</span>
                  </div>
                  <p style={{ fontSize: '0.8rem' }}>{String(t.description)}</p>
                  {t.status !== 'Resolved' && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input className="form-input" style={{ flex: 1, minWidth: 160 }} placeholder="Support reply..." value={ticketReplies[String(t.id)] || ''} onChange={e => setTicketReplies(p => ({ ...p, [String(t.id)]: e.target.value }))} />
                      <button className="btn btn-gold btn-sm" onClick={async () => {
                        await api(`/api/superadmin/support-tickets/${t.id}/reply`, { method: 'POST', body: JSON.stringify({ message: ticketReplies[String(t.id)] || 'Resolved by Platform Support', status: 'Resolved' }) });
                        showToast('Ticket resolved', 'success');
                        loadAll();
                      }}>
                        <CheckCircle2 size={12} /> Resolve
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
          )}
        </div>
      )}

      {tab === 'cms' && (
        <div className="analytics-row">
          {show('cms') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title">CMS Legal Pages, FAQ &amp; SEO ({cmsPages.length})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/cms', { method: 'POST', body: JSON.stringify({ slug: cmsSlug, title: cmsTitle, content: cmsContent }) });
                showToast('CMS page published', 'success');
                setCmsSlug(''); setCmsTitle(''); setCmsContent('');
                loadAll();
              }}
              style={{ display: 'grid', gap: 10, marginBottom: 14 }}
            >
              <div className="modal-grid-2">
                <input className="form-input" required placeholder="Slug (e.g. privacy-policy) *" value={cmsSlug} onChange={e => setCmsSlug(e.target.value)} />
                <input className="form-input" required placeholder="Page Title *" value={cmsTitle} onChange={e => setCmsTitle(e.target.value)} />
              </div>
              <textarea className="form-input" rows={3} placeholder="Markdown or HTML content" value={cmsContent} onChange={e => setCmsContent(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm"><Save size={13} /> Save CMS Page</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {cmsPages.map(p => (
                <div key={String(p.slug)} className="hk-task-item"><strong>{String(p.title)}</strong><code>/{String(p.slug)}</code></div>
              ))}
            </div>
          </section>
          )}

          {(show('flags') || show('domains')) && (
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            {show('flags') && (
            <div>
              <h3 className="card-title" style={{ marginBottom: 10 }}>Global Module Feature Flags ({flags.length})</h3>
              <form
                onSubmit={async e => {
                  e.preventDefault();
                  await api('/api/superadmin/feature-flags', { method: 'POST', body: JSON.stringify({ flag_key: flagKey, title: flagTitle, enabled: true }) });
                  showToast('Feature flag added', 'success');
                  setFlagKey(''); setFlagTitle('');
                  loadAll();
                }}
                style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}
              >
                <input className="form-input" style={{ flex: 1, minWidth: 120 }} required placeholder="Flag key" value={flagKey} onChange={e => setFlagKey(e.target.value)} />
                <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Feature title" value={flagTitle} onChange={e => setFlagTitle(e.target.value)} />
                <button type="submit" className="btn btn-gold btn-sm"><Plus size={12} /> Add</button>
              </form>
              <div style={{ display: 'grid', gap: 6 }}>
                {flags.map(f => (
                  <div key={String(f.flag_key)} className="hk-task-item">
                    <span><strong>{String(f.title)}</strong> (<code>{String(f.flag_key)}</code>)</span>
                    <button className={`btn btn-sm ${f.enabled ? 'btn-gold' : 'btn-outline'}`} onClick={async () => {
                      await api('/api/superadmin/feature-flags', { method: 'POST', body: JSON.stringify({ flag_key: f.flag_key, title: f.title, enabled: !f.enabled }) });
                      loadAll();
                    }}>{f.enabled ? 'Enabled' : 'Disabled'}</button>
                  </div>
                ))}
              </div>
            </div>
            )}

            {show('domains') && (
            <div>
              <h3 className="card-title" style={{ marginBottom: 10 }}>Custom Domains &amp; SSL Registry ({extra?.domains.length || 0})</h3>
              <form
                onSubmit={async e => {
                  e.preventDefault();
                  await api('/api/superadmin/domains', { method: 'POST', body: JSON.stringify({ domain_name: domName }) });
                  showToast('Domain registered', 'success');
                  setDomName('');
                  loadAll();
                }}
                style={{ display: 'flex', gap: 8, marginBottom: 10 }}
              >
                <input className="form-input" required placeholder="booking.hotelchain.com" value={domName} onChange={e => setDomName(e.target.value)} />
                <button type="submit" className="btn btn-outline btn-sm">Add Domain</button>
              </form>
              <div style={{ display: 'grid', gap: 6 }}>
                {(extra?.domains || []).map(d => (
                  <div key={String(d.id)} className="hk-task-item">
                    <span><strong>{String(d.domain_name)}</strong></span>
                    <span className="badge-tag tag-success">{String(d.ssl_status || 'Verified')}</span>
                  </div>
                ))}
              </div>
            </div>
            )}
          </section>
          )}
        </div>
      )}

      {tab === 'extra' && (
        <>
        {(show('leads') || show('referrals') || show('chains') || show('roadmap') || show('incidents')) && (
        <div className="analytics-row">
          {(show('leads') || show('referrals')) && (
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            <h3 className="card-title">
              {focusSection === 'referrals' ? 'Affiliate & Referral Program' : focusSection === 'leads' ? 'Inbound Sales & Lead Pipeline' : 'Sales Leads Pipeline & Affiliate Referrals'}
            </h3>
            {show('leads') && (
            <>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/leads', { method: 'POST', body: JSON.stringify({ contact_name: leadName, email: leadEmail, property_name: leadProp }) });
                showToast('Lead added', 'success');
                setLeadName(''); setLeadEmail(''); setLeadProp('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 120 }} required placeholder="Contact *" value={leadName} onChange={e => setLeadName(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 130 }} placeholder="Email" value={leadEmail} onChange={e => setLeadEmail(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 130 }} placeholder="Property" value={leadProp} onChange={e => setLeadProp(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Add Lead</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(extra?.leads || []).map(l => <div key={String(l.id)} className="hk-task-item"><span><strong>{String(l.contact_name)}</strong> • {String(l.property_name)}</span><span className="badge-tag">{String(l.stage)}</span></div>)}
            </div>
            </>
            )}

            {show('referrals') && (
            <>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/referrals', { method: 'POST', body: JSON.stringify({ code: refCode, affiliate_name: refName }) });
                showToast('Affiliate created', 'success');
                setRefCode(''); setRefName('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ maxWidth: 130 }} required placeholder="Code *" value={refCode} onChange={e => setRefCode(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Partner Name *" value={refName} onChange={e => setRefName(e.target.value)} />
              <button type="submit" className="btn btn-outline btn-sm">Add Affiliate</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(extra?.referrals || []).map(r => <div key={String(r.id)} className="hk-task-item"><span><code>{String(r.code)}</code> • {String(r.affiliate_name)}</span><span className="badge-tag tag-success">{String(r.commission_pct)}%</span></div>)}
            </div>
            </>
            )}
          </section>
          )}

          {(show('chains') || show('roadmap') || show('incidents')) && (
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            <h3 className="card-title">
              {focusSection === 'chains' ? 'Hotel Chains & Multi-Property Groups' : focusSection === 'roadmap' ? 'Platform Feedback & Product Roadmap' : focusSection === 'incidents' ? 'Platform Incidents & Service Status' : 'Hotel Chains, Product Roadmap & Incidents'}
            </h3>
            {show('chains') && (
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/chains', { method: 'POST', body: JSON.stringify({ chain_name: chainName }) });
                setChainName('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8 }}
            >
              <input className="form-input" required placeholder="Register Hotel Chain..." value={chainName} onChange={e => setChainName(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Add Chain</button>
            </form>
            )}

            {show('roadmap') && (
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/roadmap', { method: 'POST', body: JSON.stringify({ title: roadTitle }) });
                setRoadTitle('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8 }}
            >
              <input className="form-input" required placeholder="Add Roadmap Feature..." value={roadTitle} onChange={e => setRoadTitle(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Add Item</button>
            </form>
            )}

            {show('incidents') && (
            <>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/incidents', { method: 'POST', body: JSON.stringify({ title: incTitle }) });
                setIncTitle('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8 }}
            >
              <input className="form-input" required placeholder="Log Platform Incident..." value={incTitle} onChange={e => setIncTitle(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Log Incident</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(extra?.incidents || []).map(i => (
                <div key={String(i.id)} className="hk-task-item">
                  <span><strong>{String(i.title)}</strong> ({String(i.severity)})</span>
                  {i.status !== 'Resolved' ? (
                    <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/superadmin/incidents/${i.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Resolved' }) }); loadAll(); }}>Resolve</button>
                  ) : <span className="badge-tag tag-success">Resolved</span>}
                </div>
              ))}
            </div>
            </>
            )}
          </section>
          )}
        </div>
        )}

        {(show('quotas') || show('offers')) && (
        <div className="analytics-row" style={{ marginTop: 18 }}>
          {show('quotas') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <h3 className="card-title">Tenant Usage Metering, Quotas &amp; Customer Health ({quotasData?.quotas.length || 0})</h3>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Tenant</th><th>Rooms / Users</th><th>API Calls</th><th>Health Score</th><th className="text-right">Quota</th></tr></thead>
                <tbody>
                  {(quotasData?.quotas || []).length === 0 ? (
                    <tr><td colSpan={5} style={{ textAlign: 'center', padding: 14, color: 'var(--text-muted)' }}>No active tenants to meter yet.</td></tr>
                  ) : (quotasData?.quotas || []).map(q => (
                    <tr key={String(q.id)}>
                      <td><strong>{String(q.hotel_name)}</strong><div className="guest-cell-sub">{String(q.plan)}</div></td>
                      <td>{String(q.rooms_used)} / {String(q.max_rooms || 100)} R • {String(q.users_used)} / {String(q.max_users || 25)} U</td>
                      <td>{String(q.api_requests_used || 0)} / {String(q.max_api_requests_mo || 50000)}</td>
                      <td><span className={`badge-tag ${Number(q.health_score) >= 70 ? 'tag-success' : 'tag-warning'}`}>{String(q.health_score)}%</span></td>
                      <td className="text-right">
                        <button className="btn btn-outline btn-sm" onClick={async () => {
                          await api(`/api/superadmin/quotas/${q.id}`, { method: 'PUT', body: JSON.stringify({ max_users: 50, max_rooms: 200, max_api_requests_mo: 100000, max_storage_mb: 2048 }) });
                          showToast('Enterprise quota expanded', 'success');
                          loadAll();
                        }}>Expand</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {show('offers') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <h3 className="card-title">Platform Global Offers &amp; Coupons ({quotasData?.globalOffers.length || 0})</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/global-offers', { method: 'POST', body: JSON.stringify({ code: goCode, title: goTitle, discount_value: Number(goVal) }) });
                showToast('Global coupon created', 'success');
                setGoCode(''); setGoTitle('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ maxWidth: 120 }} required placeholder="Code *" value={goCode} onChange={e => setGoCode(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Offer Title *" value={goTitle} onChange={e => setGoTitle(e.target.value)} />
              <input type="number" className="form-input" style={{ maxWidth: 80 }} value={goVal} onChange={e => setGoVal(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Add Offer</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(quotasData?.globalOffers || []).map(o => (
                <div key={String(o.id)} className="hk-task-item"><span><code>{String(o.code)}</code> • {String(o.title)}</span><span className="badge-tag tag-success">{String(o.discount_value)}%</span></div>
              ))}
            </div>
          </section>
          )}
        </div>
        )}
        </>
      )}

      {tab === 'security' && (
        <div className="analytics-row">
          {(show('config') || show('risk') || show('privacy')) && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            {show('config') && (
            <>
            <div className="card-header"><h3 className="card-title"><Settings size={15} style={{ display: 'inline', marginRight: 6 }} />Global Configuration &amp; Maintenance Mode</h3></div>
            {settings && (
              <form
                onSubmit={async e => {
                  e.preventDefault();
                  await api('/api/superadmin/global-settings', {
                    method: 'PUT',
                    body: JSON.stringify({
                      platform_name: platName, default_currency: currency, timezone: tz,
                      maintenance_mode: maintMode, maintenance_message: maintMsg,
                      registration_enabled: regEnabled, two_factor_required: twoFaReq,
                    }),
                  });
                  showToast('Global settings saved', 'success');
                  loadAll();
                }}
                style={{ display: 'grid', gap: 10 }}
              >
                <input className="form-input" value={platName} onChange={e => setPlatName(e.target.value)} placeholder="Platform Name" />
                <div className="modal-grid-2">
                  <input className="form-input" value={currency} onChange={e => setCurrency(e.target.value)} placeholder="Currency" />
                  <input className="form-input" value={tz} onChange={e => setTz(e.target.value)} placeholder="Timezone" />
                </div>
                <input className="form-input" value={maintMsg} onChange={e => setMaintMsg(e.target.value)} placeholder="Maintenance banner message" />
                <label style={{ display: 'flex', gap: 8, fontSize: '0.82rem' }}><input type="checkbox" checked={maintMode} onChange={e => setMaintMode(e.target.checked)} /> Maintenance Mode ON</label>
                <label style={{ display: 'flex', gap: 8, fontSize: '0.82rem' }}><input type="checkbox" checked={regEnabled} onChange={e => setRegEnabled(e.target.checked)} /> Allow New Tenant Registrations</label>
                <label style={{ display: 'flex', gap: 8, fontSize: '0.82rem' }}><input type="checkbox" checked={twoFaReq} onChange={e => setTwoFaReq(e.target.checked)} /> Enforce Two-Factor Authentication Policy</label>
                <button type="submit" className="btn btn-gold btn-sm"><Save size={13} /> Save Platform Settings</button>
              </form>
            )}
            </>
            )}

            {show('risk') && (
            <>
            <h3 className="card-title" style={{ marginTop: 8 }}>Fraud &amp; Risk Case Monitor</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/risk-cases', { method: 'POST', body: JSON.stringify({ user_email: riskEmail, description: riskDesc }) });
                setRiskEmail(''); setRiskDesc('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Account Email" value={riskEmail} onChange={e => setRiskEmail(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="Risk observation" value={riskDesc} onChange={e => setRiskDesc(e.target.value)} />
              <button type="submit" className="btn btn-outline btn-sm">Flag Risk</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(extra?.riskCases || []).map(rc => (
                <div key={String(rc.id)} className="hk-task-item">
                  <span><strong>{String(rc.user_email)}</strong> • {String(rc.description)}</span>
                  {rc.status === 'Open' ? (
                    <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/superadmin/risk-cases/${rc.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Restricted' }) }); loadAll(); }}>Restrict</button>
                  ) : <span className="badge-tag">{String(rc.status)}</span>}
                </div>
              ))}
            </div>
            </>
            )}

            {show('privacy') && (
            <>
            <h3 className="card-title" style={{ marginTop: 8 }}>Privacy &amp; Data Governance Requests ({quotasData?.privacyRequests.length || 0})</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/superadmin/privacy-requests', { method: 'POST', body: JSON.stringify({ user_email: prvEmail, request_type: prvType }) });
                setPrvEmail('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="User Email *" value={prvEmail} onChange={e => setPrvEmail(e.target.value)} />
              <select className="form-select" value={prvType} onChange={e => setPrvType(e.target.value)}><option>Data Export</option><option>Data Deletion</option><option>Access Request</option></select>
              <button type="submit" className="btn btn-outline btn-sm">Log Request</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(quotasData?.privacyRequests || []).map(pr => (
                <div key={String(pr.id)} className="hk-task-item">
                  <span><strong>{String(pr.request_type)}</strong> — {String(pr.user_email)}</span>
                  {pr.status === 'Pending' ? (
                    <button className="btn btn-gold btn-sm" onClick={async () => { await api(`/api/superadmin/privacy-requests/${pr.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Approved' }) }); loadAll(); }}>Approve</button>
                  ) : <span className="badge-tag tag-success">{String(pr.status)}</span>}
                </div>
              ))}
            </div>
            </>
            )}
          </section>
          )}

          {show('exports-audit') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h3 className="card-title">Platform CSV Exports &amp; Audit Trail</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {['properties', 'users', 'invoices', 'audit'].map(ds => (
                  <button key={ds} className="btn btn-outline btn-sm" onClick={() => downloadCsv(ds)}><Download size={12} /> {ds}</button>
                ))}
              </div>
            </div>
            <div style={{ display: 'grid', gap: 6, maxHeight: 360, overflowY: 'auto' }}>
              {auditLogs.map(a => (
                <div key={String(a.id)} className="hk-task-item">
                  <div><strong>{String(a.title)}</strong><div className="guest-cell-sub">{String(a.user_name)} • {String(a.created_at)}</div></div>
                  <span className="badge-tag">{String(a.module)}</span>
                </div>
              ))}
              {loginHistory.length > 0 && <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Tracked Logins: {loginHistory.length}</p>}
            </div>
          </section>
          )}
        </div>
      )}
    </div>
  );
}
