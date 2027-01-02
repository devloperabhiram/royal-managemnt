import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2, Users, ShieldCheck, CreditCard, BookOpen, Plus, Trash2, Edit3,
  CheckCircle2, Ban, Mail, KeyRound, RefreshCw, X
} from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

interface SaDashboardData {
  kpis: Record<string, number>;
  hotels: Array<{
    id: string;
    hotel_name: string;
    branch_name: string;
    property_type?: string;
    owner_name: string;
    owner_email: string;
    room_count: number;
    user_count: number;
    booking_count: number;
    gtv_revenue: number;
    plan: string;
    status: string;
    verified: number;
    approval_status?: string;
    white_label_domain?: string;
    subscription_started_at?: string;
    subscription_expires_at?: string;
    grace_expires_at?: string;
    subscription_status?: string;
  }>;
  users: Array<{
    id: number;
    email: string;
    full_name: string;
    role: string;
    role_label: string;
    department: string;
    hotel_id: string | null;
    hotel_name: string | null;
    status: string;
    email_verified: number;
  }>;
  recentAudit: Array<{ id: number; title: string; description: string; user_name: string; created_at: string }>;
}

interface PlanRow {
  id: number;
  name: string;
  tier: string;
  monthly_price: number;
  yearly_price: number;
  max_properties: number;
  max_rooms: number;
  max_staff: number;
  trial_days: number;
  grace_days: number;
}

interface InvoiceRow {
  id: string;
  hotel_name: string;
  owner_email: string;
  plan_name: string;
  total_amount: number;
  status: string;
  due_date: string;
}

interface PaymentRow {
  id: string;
  invoice_id: string;
  owner_email: string;
  amount: number;
  method: string;
  status: string;
  created_at: string;
}

const ADMIN_PERMISSION_SECTIONS = [
  { key: 'sa-dashboard', label: 'Platform Dashboard Overview' },
  { key: 'sa-properties', label: 'Property & Hotel Lifecycle' },
  { key: 'sa-approvals', label: 'Property Approval & Verification' },
  { key: 'sa-owners', label: 'Owner & User Accounts' },
  { key: 'sa-admins', label: 'Admin & Team Accounts' },
  { key: 'sa-roles', label: 'Roles & Access Governance' },
  { key: 'sa-plans', label: 'Subscription Plans' },
  { key: 'sa-billing', label: 'Billing, Invoices & Payments' },
  { key: 'sa-bookings', label: 'Global Bookings & Customers' },
  { key: 'sa-comms', label: 'Announcements & Notifications' },
  { key: 'sa-support', label: 'Support & Helpdesk Tickets' },
  { key: 'sa-cms', label: 'CMS, Branding & White-Label' },
  { key: 'sa-reports', label: 'Reports & CSV Exports' },
  { key: 'sa-security', label: 'Security, Audit & Settings' },
  { key: 'sa-extra', label: 'Leads, Referrals, Domains & Incidents' },
];

const DEV_PERMISSION_SECTIONS = [
  { key: 'dev-dashboard', label: 'Developer: Dashboard & Health' },
  { key: 'dev-code', label: 'Developer: Source Explorer & Packages' },
  { key: 'dev-api', label: 'Developer: API Console, Gateway & n8n' },
  { key: 'dev-database', label: 'Developer: Database & Rules Inspector' },
  { key: 'dev-security', label: 'Developer: Antivirus, Secrets & Security' },
  { key: 'dev-devops', label: 'Developer: CI/CD, Tasks & Runbooks' },
  { key: 'dev-observability', label: 'Developer: Traces, Errors & QA' },
  { key: 'dev-cost', label: 'Developer: Infrastructure & Cost' },
];

const ALL_PLATFORM_SECTIONS = [...ADMIN_PERMISSION_SECTIONS, ...DEV_PERMISSION_SECTIONS];

type PermDraft = Record<string, { can_view: boolean; can_create: boolean; can_edit: boolean; can_delete: boolean; can_approve: boolean }>;

function emptyPermDraft(allowAll = false): PermDraft {
  return Object.fromEntries(
    ALL_PLATFORM_SECTIONS.map(s => [
      s.key,
      { can_view: allowAll, can_create: allowAll, can_edit: allowAll, can_delete: allowAll, can_approve: allowAll },
    ])
  );
}

function defaultPermDraftForRole(role: string): PermDraft {
  const base = emptyPermDraft(false);
  if (role === 'developer') {
    for (const s of DEV_PERMISSION_SECTIONS) {
      base[s.key] = { can_view: true, can_create: true, can_edit: true, can_delete: true, can_approve: true };
    }
    return base;
  }
  if (role === 'admin' || role === 'platform_team') {
    base['sa-dashboard'] = { can_view: true, can_create: false, can_edit: false, can_delete: false, can_approve: false };
    base['sa-properties'] = { can_view: true, can_create: true, can_edit: true, can_delete: false, can_approve: true };
    base['sa-owners'] = { can_view: true, can_create: true, can_edit: true, can_delete: false, can_approve: false };
  }
  return base;
}

export function SuperAdminPage({ initialTab, lockedTab, focusSection }: { initialTab?: string; lockedTab?: boolean; focusSection?: string } = {}) {
  const { user, hasPlatformPerm } = useAuth();
  const { showToast } = useToast();

  const availableTabs = [
    { key: 'dashboard', label: 'Dashboard', icon: <ShieldCheck size={14} />, perm: 'sa-dashboard' },
    { key: 'properties', label: 'Properties & Approvals', icon: <Building2 size={14} />, perm: 'sa-properties' },
    { key: 'accounts', label: 'Owners, Admins & Permissions', icon: <Users size={14} />, perm: 'sa-owners' },
    { key: 'billing', label: 'Plans, Billing & Payments', icon: <CreditCard size={14} />, perm: 'sa-plans' },
    { key: 'bookings', label: 'Bookings & Customers', icon: <BookOpen size={14} />, perm: 'sa-bookings' },
  ].filter(t => hasPlatformPerm(t.perm, 'view'));

  const [tab, setTab] = useState<string>(initialTab || availableTabs[0]?.key || 'dashboard');
  const [data, setData] = useState<SaDashboardData | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [bookings, setBookings] = useState<Array<Record<string, unknown>>>([]);
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [propFilter, setPropFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');

  // Create Hotel + Owner form
  const [hotelName, setHotelName] = useState('');
  const [branchName, setBranchName] = useState('Main Property');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerConfirmPassword, setOwnerConfirmPassword] = useState('');
  const [roomCount, setRoomCount] = useState('20');
  const [planName, setPlanName] = useState('Enterprise SaaS');
  const [subDays, setSubDays] = useState('30');
  const [gstin, setGstin] = useState('');

  // Subscription Extend / Reactivate / History Modal
  const [subModalHotel, setSubModalHotel] = useState<SaDashboardData['hotels'][0] | null>(null);
  const [subModalMode, setSubModalMode] = useState<'extend' | 'reactivate'>('extend');
  const [subActionDays, setSubActionDays] = useState('30');
  const [subCustomDate, setSubCustomDate] = useState('');
  const [subNotes, setSubNotes] = useState('');
  const [subHistory, setSubHistory] = useState<Array<{
    id: number; action: string; days_added: number; previous_expiry: string; new_expiry: string; performed_by: string; notes: string; created_at: string;
  }>>([]);

  // Create Admin / Owner / Team Modal + Initial Permissions
  const [createUserModal, setCreateUserModal] = useState(false);
  const [nuName, setNuName] = useState('');
  const [nuEmail, setNuEmail] = useState('');
  const [nuPass, setNuPass] = useState('');
  const [nuConfirmPass, setNuConfirmPass] = useState('');
  const [nuRole, setNuRole] = useState<'admin' | 'platform_team' | 'owner' | 'developer' | 'super_admin'>('admin');
  const [nuDept, setNuDept] = useState('Platform Operations');
  const [nuHotelId, setNuHotelId] = useState('');
  const [nuCustomRole, setNuCustomRole] = useState('');
  const [nuPerms, setNuPerms] = useState<PermDraft>(() => defaultPermDraftForRole('admin'));

  // Edit Admin Permissions Modal (edit anytime later!)
  const [permTarget, setPermTarget] = useState<{ id: number; full_name: string; email: string; role: string } | null>(null);
  const [editPerms, setEditPerms] = useState<PermDraft>(() => emptyPermDraft(false));
  const [editCustomRole, setEditCustomRole] = useState('');

  // Edit Hotel Modal
  const [editHotel, setEditHotel] = useState<SaDashboardData['hotels'][0] | null>(null);
  const [ehName, setEhName] = useState('');
  const [ehBranch, setEhBranch] = useState('');
  const [ehPlan, setEhPlan] = useState('');
  const [ehDomain, setEhDomain] = useState('');

  // Edit User Modal
  const [editUser, setEditUser] = useState<SaDashboardData['users'][0] | null>(null);
  const [euName, setEuName] = useState('');
  const [euRole, setEuRole] = useState('');
  const [euHotelId, setEuHotelId] = useState('');
  const [euPass, setEuPass] = useState('');
  const [euConfirmPass, setEuConfirmPass] = useState('');

  // In-app Delete Confirmation Modal (works across all browsers & webviews)
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'hotel'; id: string; label: string }
    | { kind: 'user'; id: number; email: string; label: string }
    | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Plan & Invoice forms
  const [spName, setSpName] = useState('');
  const [spTier, setSpTier] = useState('Premium');
  const [spMonth, setSpMonth] = useState('2999');
  const [spYear, setSpYear] = useState('29990');
  const [spMaxProps, setSpMaxProps] = useState('3');
  const [spMaxRooms, setSpMaxRooms] = useState('100');

  const [invEmail, setInvEmail] = useState('');
  const [invHotel, setInvHotel] = useState('');
  const [invAmt, setInvAmt] = useState('2999');

  const [rolesList, setRolesList] = useState<Array<{ id: number; name: string; description: string }>>([]);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [finCtrl, setFinCtrl] = useState<{
    creditNotes: Array<Record<string, unknown>>;
    byPlan: Array<{ plan_name: string; count: number; total: number }>;
    refundedTotal: number;
    taxTotal: number;
  } | null>(null);
  const [cnInvId, setCnInvId] = useState('');
  const [cnEmail, setCnEmail] = useState('');
  const [cnAmt, setCnAmt] = useState('');
  const [cnReason, setCnReason] = useState('');

  const loadData = useCallback(async () => {
    try {
      const promises: Promise<unknown>[] = [];
      if (hasPlatformPerm('sa-dashboard', 'view')) {
        promises.push(api<SaDashboardData>('/api/superadmin/dashboard').then(setData).catch(() => {}));
      } else {
        const pLoad = hasPlatformPerm('sa-properties', 'view')
          ? api<{ hotels: SaDashboardData['hotels'] }>('/api/superadmin/properties').then(r => r.hotels || []).catch(() => [])
          : Promise.resolve([]);
        const uLoad = hasPlatformPerm('sa-owners', 'view')
          ? api<{ users: SaDashboardData['users'] }>('/api/superadmin/users').then(r => r.users || []).catch(() => [])
          : Promise.resolve([]);
        promises.push(
          Promise.all([pLoad, uLoad]).then(([hotelsList, usersList]) =>
            setData({ kpis: {}, hotels: hotelsList, users: usersList, recentAudit: [] })
          )
        );
      }
      if (hasPlatformPerm('sa-plans', 'view')) {
        promises.push(api<{ plans: PlanRow[] }>('/api/superadmin/plans').then(r => setPlans(r.plans)).catch(() => {}));
      }
      if (hasPlatformPerm('sa-billing', 'view')) {
        promises.push(api<{ invoices: InvoiceRow[]; payments: PaymentRow[] }>('/api/superadmin/billing').then(r => { setInvoices(r.invoices); setPayments(r.payments); }).catch(() => {}));
        promises.push(api<NonNullable<typeof finCtrl>>('/api/superadmin/financial-controls').then(setFinCtrl).catch(() => {}));
      }
      if (hasPlatformPerm('sa-roles', 'view')) {
        promises.push(api<{ roles: typeof rolesList }>('/api/superadmin/roles').then(r => setRolesList(r.roles)).catch(() => {}));
      }
      if (hasPlatformPerm('sa-bookings', 'view')) {
        promises.push(api<{ bookings: Array<Record<string, unknown>>; customers: Array<Record<string, unknown>> }>('/api/superadmin/bookings-customers').then(r => { setBookings(r.bookings); setCustomers(r.customers); }).catch(() => {}));
      }
      await Promise.all(promises);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load platform console', 'danger');
    }
  }, [hasPlatformPerm, showToast]);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    if (lockedTab && initialTab) {
      if (tab !== initialTab) setTab(initialTab);
      return;
    }
    if (initialTab && availableTabs.some(t => t.key === initialTab)) {
      setTab(initialTab);
    } else if (availableTabs.length > 0 && !availableTabs.some(t => t.key === tab)) {
      setTab(availableTabs[0].key);
    }
  }, [availableTabs, tab, initialTab, lockedTab]);

  const handleCreateHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ownerPassword.length < 6) {
      showToast('Owner initial password must be at least 6 characters.', 'danger');
      return;
    }
    if (ownerPassword !== ownerConfirmPassword) {
      showToast('Initial Password and Confirm Initial Password do not match.', 'danger');
      return;
    }
    try {
      await api('/api/saas/superadmin/hotels', {
        method: 'POST',
        body: JSON.stringify({
          hotel_name: hotelName, branch_name: branchName, owner_name: ownerName,
          owner_email: ownerEmail, owner_password: ownerPassword, owner_confirm_password: ownerConfirmPassword,
          total_rooms: Number(roomCount || 0), plan: planName, gstin, subscription_days: Number(subDays || 30),
        }),
      });
      showToast(`Property "${hotelName}" created cleanly (${subDays} days subscription)`, 'success');
      setHotelName(''); setOwnerName(''); setOwnerEmail(''); setOwnerPassword(''); setOwnerConfirmPassword(''); setGstin(''); setSubDays('30');
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create property', 'danger');
    }
  };

  const handleCreateUserWithPerms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nuPass.length < 6) {
      showToast('Initial password must be at least 6 characters.', 'danger');
      return;
    }
    if (nuPass !== nuConfirmPass) {
      showToast('Initial Password and Confirm Initial Password do not match.', 'danger');
      return;
    }
    if (nuRole === 'owner' && !nuHotelId) {
      showToast('Please select a Hotel Property to assign to this Owner.', 'danger');
      return;
    }
    try {
      const relevantKeys = new Set(
        (nuRole === 'developer' ? DEV_PERMISSION_SECTIONS : ADMIN_PERMISSION_SECTIONS).map(s => s.key)
      );
      const permPayload = Object.entries(nuPerms)
        .filter(([section_key]) => relevantKeys.has(section_key))
        .map(([section_key, p]) => ({ section_key, ...p }));
      if ((nuRole === 'admin' || nuRole === 'platform_team') && !permPayload.some(p => p.can_view)) {
        showToast('Select at least one feature permission (View) for this Admin / Team account.', 'danger');
        return;
      }
      await api('/api/saas/superadmin/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: nuName,
          email: nuEmail,
          password: nuPass,
          confirm_password: nuConfirmPass,
          role: nuRole,
          department: nuDept,
          hotel_id: nuRole === 'owner' && nuHotelId ? nuHotelId : null,
          custom_role_name: nuCustomRole,
          permissions: (nuRole === 'admin' || nuRole === 'platform_team' || nuRole === 'developer') ? permPayload : undefined,
        }),
      });
      showToast(`Account "${nuName}" provisioned cleanly and ready to sign in`, 'success');
      setCreateUserModal(false);
      setNuName(''); setNuEmail(''); setNuPass(''); setNuConfirmPass(''); setNuHotelId(''); setNuCustomRole('');
      setNuPerms(defaultPermDraftForRole(nuRole));
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Account creation failed', 'danger');
    }
  };

  const openPermEditor = async (u: SaDashboardData['users'][0]) => {
    setPermTarget(u);
    try {
      const res = await api<{ permissions: Array<{ section_key: string; custom_role_name: string; can_view: number; can_create: number; can_edit: number; can_delete: number; can_approve: number }> }>(`/api/superadmin/admin-permissions/${u.id}`);
      const next = emptyPermDraft(false);
      let roleLabel = '';
      for (const r of res.permissions || []) {
        if (r.custom_role_name) roleLabel = r.custom_role_name;
        if (next[r.section_key]) {
          next[r.section_key] = {
            can_view: Boolean(r.can_view),
            can_create: Boolean(r.can_create),
            can_edit: Boolean(r.can_edit),
            can_delete: Boolean(r.can_delete),
            can_approve: Boolean(r.can_approve),
          };
        }
      }
      setEditCustomRole(roleLabel);
      setEditPerms(next);
    } catch {
      setEditPerms(emptyPermDraft(false));
    }
  };

  const saveEditedPermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget) return;
    try {
      const relevantKeys = new Set(
        (permTarget.role === 'developer' ? DEV_PERMISSION_SECTIONS : ALL_PLATFORM_SECTIONS).map(s => s.key)
      );
      const permPayload = Object.entries(editPerms)
        .filter(([section_key]) => relevantKeys.has(section_key))
        .map(([section_key, p]) => ({ section_key, ...p }));
      await api(`/api/superadmin/admin-permissions/${permTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({ custom_role_name: editCustomRole, permissions: permPayload }),
      });
      showToast(`Saved permissions for ${permTarget.full_name}`, 'success');
      setPermTarget(null);
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save permissions', 'danger');
    }
  };

  const openSubscriptionModal = async (h: SaDashboardData['hotels'][0], mode: 'extend' | 'reactivate') => {
    setSubModalHotel(h);
    setSubModalMode(mode);
    setSubActionDays('30');
    setSubCustomDate('');
    setSubNotes('');
    setSubHistory([]);
    try {
      const res = await api<{ history: typeof subHistory }>(`/api/superadmin/properties/${h.id}/subscription-history`);
      setSubHistory(res.history || []);
    } catch {
      setSubHistory([]);
    }
  };

  const handleSubscriptionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subModalHotel) return;
    try {
      const res = await api<{ history: typeof subHistory }>(`/api/superadmin/properties/${subModalHotel.id}/subscription-update`, {
        method: 'POST',
        body: JSON.stringify({
          action: subModalMode,
          duration_days: Number(subActionDays || 30),
          custom_expires_at: subCustomDate ? new Date(`${subCustomDate}T23:59:59Z`).toISOString() : undefined,
          notes: subNotes.trim() || undefined,
        }),
      });
      setSubHistory(res.history || []);
      showToast(
        subModalMode === 'reactivate'
          ? `Reactivated "${subModalHotel.hotel_name}" with active subscription`
          : `Extended subscription for "${subModalHotel.hotel_name}"`,
        'success'
      );
      setSubModalHotel(null);
      loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Subscription update failed', 'danger');
    }
  };

  const show = (sectionKey: string) => !focusSection || focusSection === sectionKey;
  const k = data?.kpis || {};
  const hotels = (data?.hotels || []).filter(h =>
    !propFilter.trim() ||
    h.hotel_name.toLowerCase().includes(propFilter.toLowerCase()) ||
    h.owner_email.toLowerCase().includes(propFilter.toLowerCase())
  );
  const usersList = (data?.users || []).filter(u => {
    if (focusSection === 'owners' && u.role !== 'owner') return false;
    if (focusSection === 'admins' && u.role !== 'admin' && u.role !== 'platform_team') return false;
    if (!userFilter.trim()) return true;
    return (
      u.full_name.toLowerCase().includes(userFilter.toLowerCase()) ||
      u.email.toLowerCase().includes(userFilter.toLowerCase()) ||
      u.role_label.toLowerCase().includes(userFilter.toLowerCase())
    );
  });

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      {!lockedTab && (
        <>
          <section className="dashboard-header-panel">
            <div className="header-left">
              <div className="greeting-row">
                <span className="greeting-pill"><span className="live-pulse" /> {user?.role === 'super_admin' ? 'Super Admin Control Center' : 'Platform Admin Workspace'}</span>
              </div>
              <h2 className="welcome-heading">Platform Governance, Tenants, Admin Permissions &amp; Billing</h2>
              <p className="summary-subtext">
                Manage properties, approvals, owners, admins with exact granular permissions, subscription plans, invoices, and global bookings.
              </p>
            </div>
            <div className="header-right">
              <button className="btn btn-outline btn-sm" onClick={loadData}><RefreshCw size={14} /> Refresh</button>
              {user?.role === 'super_admin' && (
                <button className="btn btn-gold btn-sm" onClick={() => setCreateUserModal(true)}>
                  <Plus size={14} /> Create Admin / Owner / Team ID
                </button>
              )}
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

      {tab === 'dashboard' && (
        <>
          <section className="metrics-grid">
            <div className="metric-card card-accent-gold">
              <div className="metric-top"><span className="metric-label">Total Properties</span><Building2 size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value text-gold">{k.totalProperties ?? hotels.length}</span><span className="metric-unit">{k.activeProperties ?? 0} Active</span></div>
              <div className="metric-footer"><span className="metric-sub">Suspended {k.suspendedProperties ?? 0} • Pending {k.pendingApprovals ?? 0}</span></div>
            </div>
            <div className="metric-card card-accent-blue">
              <div className="metric-top"><span className="metric-label">Owners, Admins &amp; Users</span><Users size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value">{k.totalUsers ?? usersList.length}</span><span className="metric-unit">Total IDs</span></div>
              <div className="metric-footer"><span className="metric-sub">Owners {k.totalOwners ?? 0} • Admins {k.totalAdmins ?? 0}</span></div>
            </div>
            <div className="metric-card card-accent-green">
              <div className="metric-top"><span className="metric-label">SaaS Revenue (Mo / Yr)</span><CreditCard size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value text-success">{formatINR(k.monthlyRevenue)}</span></div>
              <div className="metric-footer"><span className="metric-sub">Yearly {formatINR(k.yearlyRevenue)} • Pending {formatINR(k.pendingPaymentsAmount)}</span></div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span className="metric-label">Platform Bookings &amp; Alerts</span><BookOpen size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value">{k.totalBookings ?? 0}</span><span className="metric-unit">Bookings</span></div>
              <div className="metric-footer"><span className="metric-sub">Tickets {k.openTickets ?? 0} • Incidents {k.openIncidents ?? 0}</span></div>
            </div>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Recent Platform Activities ({data?.recentAudit.length || 0})</h3></div>
            {(!data?.recentAudit || data.recentAudit.length === 0) ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No platform activity recorded yet.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {data.recentAudit.map(a => (
                  <div key={a.id} className="hk-task-item">
                    <div><strong>{a.title}</strong><div className="guest-cell-sub">{a.description} • {a.user_name}</div></div>
                    <span className="badge-tag">{a.created_at}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'properties' && (
        <>
          {show('properties') && hasPlatformPerm('sa-properties', 'create') && (
            <section className="card">
              <div className="card-header"><h3 className="card-title"><Building2 size={16} style={{ display: 'inline', marginRight: 6 }} />Onboard New Hotel &amp; Owner ID</h3></div>
              <form onSubmit={handleCreateHotel} className="modal-grid-2">
                <div className="form-group"><label className="form-label">Hotel Name *</label><input className="form-input" required placeholder="e.g. Royal Heritage Resort" value={hotelName} onChange={e => setHotelName(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Branch / City</label><input className="form-input" value={branchName} onChange={e => setBranchName(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Owner Full Name *</label><input className="form-input" required placeholder="Owner full name" value={ownerName} onChange={e => setOwnerName(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Owner Login Email *</label><input type="email" className="form-input" required placeholder="owner@hotel.com" value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Owner Initial Password (6+ chars) *</label><input type="password" className="form-input" required minLength={6} value={ownerPassword} onChange={e => setOwnerPassword(e.target.value)} /></div>
                <div className="form-group">
                  <label className="form-label">Confirm Initial Password *</label>
                  <input type="password" className="form-input" required minLength={6} value={ownerConfirmPassword} onChange={e => setOwnerConfirmPassword(e.target.value)} />
                  {ownerConfirmPassword && ownerPassword !== ownerConfirmPassword && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--color-danger)' }}>Passwords do not match</span>
                  )}
                </div>
                <div className="form-group"><label className="form-label">Initial Clean Rooms (0–200)</label><input type="number" className="form-input" min={0} max={200} value={roomCount} onChange={e => setRoomCount(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Subscription Plan</label>
                  <select className="form-select" value={planName} onChange={e => setPlanName(e.target.value)}>
                    <option value="Enterprise SaaS">Enterprise SaaS</option><option value="Premium">Premium</option><option value="Standard">Standard</option><option value="Basic">Basic</option><option value="Free Trial">Free Trial</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Subscription Duration (Days)</label>
                  <select className="form-select" value={subDays} onChange={e => setSubDays(e.target.value)}>
                    <option value="7">7 Days (Weekly / Trial)</option>
                    <option value="15">15 Days</option>
                    <option value="30">30 Days (Monthly)</option>
                    <option value="90">90 Days (Quarterly)</option>
                    <option value="180">180 Days (Half-Yearly)</option>
                    <option value="365">365 Days (Annual)</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">GSTIN (optional)</label><input className="form-input" value={gstin} onChange={e => setGstin(e.target.value)} /></div>
                <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-gold"><Plus size={14} /> Create Hotel &amp; Owner Account</button>
                </div>
              </form>
            </section>
          )}

          <section className="card">
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h3 className="card-title">
                {focusSection === 'approvals'
                  ? `Property Verification & Approval Queue (${hotels.length})`
                  : `Registered Properties (${hotels.length})`}
              </h3>
              <input className="table-search-input" placeholder="Search property or owner..." value={propFilter} onChange={e => setPropFilter(e.target.value)} />
            </div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Property</th><th>Owner</th><th>Keys / Bookings</th><th>Subscription</th><th>Status</th><th>Approval</th><th className="text-right">Controls</th></tr></thead>
                <tbody>
                  {hotels.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>No properties onboarded yet.</td></tr>
                  ) : hotels.map(h => (
                    <tr key={h.id}>
                      <td><strong>{h.hotel_name}</strong><div className="guest-cell-sub">{h.property_type || 'Hotel'} • {h.branch_name} • {h.plan}</div></td>
                      <td>{h.owner_name}<div className="guest-cell-sub">{h.owner_email}</div></td>
                      <td>{h.room_count} Rooms • {h.booking_count} Bookings</td>
                      <td>
                        <span className={`badge-tag ${h.subscription_status === 'expired' ? 'tag-danger' : h.subscription_status === 'grace_warning' ? 'tag-warning' : 'tag-success'}`}>
                          {h.subscription_status === 'grace_warning' ? '1-Day Grace' : (h.subscription_status || 'active')}
                        </span>
                        <div className="guest-cell-sub">
                          {h.subscription_expires_at ? `Exp: ${String(h.subscription_expires_at).slice(0, 10)}` : 'No expiry set'}
                        </div>
                      </td>
                      <td><span className={`badge-tag ${h.status === 'active' ? 'tag-success' : 'tag-danger'}`}>{h.status}</span></td>
                      <td><span className={`badge-tag ${h.approval_status === 'Rejected' ? 'tag-danger' : 'tag-success'}`}>{h.approval_status || (h.verified ? 'Approved' : 'Pending')}</span></td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                          {hasPlatformPerm('sa-properties', 'edit') && (
                            <>
                              <button className="btn btn-outline btn-sm" onClick={() => { setEditHotel(h); setEhName(h.hotel_name); setEhBranch(h.branch_name); setEhPlan(h.plan); setEhDomain(h.white_label_domain || ''); }}>
                                <Edit3 size={12} /> Edit
                              </button>
                              <button className="btn btn-outline btn-sm" onClick={() => openSubscriptionModal(h, 'extend')}>
                                <CreditCard size={12} /> Extend / History
                              </button>
                              <button className="btn btn-outline btn-sm" onClick={async () => {
                                if (h.status !== 'active') {
                                  openSubscriptionModal(h, 'reactivate');
                                  return;
                                }
                                try {
                                  await api(`/api/saas/superadmin/hotels/${h.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'suspended' }) });
                                  showToast(`Suspended "${h.hotel_name}"`, 'info');
                                  loadData();
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : 'Suspend failed', 'danger');
                                }
                              }}>
                                {h.status === 'active' ? 'Suspend' : 'Activate'}
                              </button>
                            </>
                          )}
                          {hasPlatformPerm('sa-approvals', 'approve') && (
                            <button className="btn btn-outline btn-sm" onClick={async () => {
                              try {
                                await api(`/api/superadmin/properties/${h.id}/lifecycle`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ approval_status: h.approval_status === 'Approved' ? 'Pending' : 'Approved' }),
                                });
                                showToast(h.approval_status === 'Approved' ? 'Marked Pending' : 'Property Approved', 'success');
                                loadData();
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Approval action failed', 'danger');
                              }
                            }}>
                              <CheckCircle2 size={12} /> {h.approval_status === 'Approved' ? 'Unapprove' : 'Approve'}
                            </button>
                          )}
                          {hasPlatformPerm('sa-properties', 'delete') && (
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ color: 'var(--color-danger)' }}
                              onClick={() => setDeleteTarget({ kind: 'hotel', id: h.id, label: h.hotel_name })}
                            >
                              <Trash2 size={12} />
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
        </>
      )}

      {tab === 'accounts' && (
        <>
        {(show('owners') || show('admins')) && (
        <section className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3 className="card-title">
              {focusSection === 'owners'
                ? `All Property Owners (${usersList.length})`
                : focusSection === 'admins'
                  ? `Platform Admins & Internal Team (${usersList.length})`
                  : `All Owners, Platform Admins & Team Accounts (${usersList.length})`}
            </h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input className="table-search-input" placeholder="Search name, email, role..." value={userFilter} onChange={e => setUserFilter(e.target.value)} />
              {(user?.role === 'super_admin' || hasPlatformPerm('sa-owners', 'create') || hasPlatformPerm('sa-admins', 'create')) && (
                <button
                  className="btn btn-gold btn-sm"
                  onClick={() => {
                    const defaultRole = focusSection === 'owners' ? 'owner' : 'admin';
                    setNuRole(defaultRole);
                    setNuPass('');
                    setNuConfirmPass('');
                    setNuPerms(defaultPermDraftForRole(defaultRole));
                    setCreateUserModal(true);
                  }}
                >
                  <Plus size={14} /> {focusSection === 'owners' ? 'Create Owner Account' : 'Create Admin / Developer / Owner'}
                </button>
              )}
            </div>
          </div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Name &amp; Email</th><th>Role</th><th>Assigned Scope</th><th>Status</th><th>Verified</th><th className="text-right">Controls &amp; Permissions</th></tr></thead>
              <tbody>
                {usersList.map(u => (
                  <tr key={u.id}>
                    <td><strong>{u.full_name}</strong><div className="guest-cell-sub">{u.email}</div></td>
                    <td><span className="badge-tag">{u.role_label}</span></td>
                    <td>{u.hotel_name || 'Platform Global'}</td>
                    <td><span className={`badge-tag ${u.status === 'active' ? 'tag-success' : 'tag-danger'}`}>{u.status}</span></td>
                    <td><span className={`badge-tag ${u.email_verified ? 'tag-success' : 'tag-warning'}`}>{u.email_verified ? 'Verified' : 'Pending'}</span></td>
                    <td className="text-right">
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                        {hasPlatformPerm('sa-admins', 'edit') && (u.role === 'admin' || u.role === 'platform_team' || u.role === 'developer') && (
                          <button className="btn btn-gold btn-sm" onClick={() => openPermEditor(u)}>
                            <KeyRound size={12} /> Permissions
                          </button>
                        )}
                        {(hasPlatformPerm('sa-owners', 'edit') || hasPlatformPerm('sa-admins', 'edit')) && (
                          <>
                            <button className="btn btn-outline btn-sm" onClick={() => { setEditUser(u); setEuName(u.full_name); setEuRole(u.role); setEuHotelId(u.hotel_id || ''); setEuPass(''); setEuConfirmPass(''); }}>
                              Edit
                            </button>
                            <button className="btn btn-outline btn-sm" onClick={async () => {
                              try {
                                await api(`/api/saas/superadmin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ email_verified: !u.email_verified }) });
                                showToast(u.email_verified ? 'Email marked unverified' : 'Email verified', 'success');
                                loadData();
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Action failed', 'danger');
                              }
                            }}>
                              {u.email_verified ? 'Unverify' : 'Verify'}
                            </button>
                            <button className="btn btn-outline btn-sm" onClick={async () => {
                              try {
                                await api(`/api/saas/superadmin/users/${u.id}/resend-verification`, { method: 'POST' });
                                showToast(`Verification email processed for ${u.email}`, 'info');
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Verification request failed', 'danger');
                              }
                            }}>
                              <Mail size={12} />
                            </button>
                            {u.id !== user?.id && (
                              <>
                                <button className="btn btn-outline btn-sm" onClick={async () => {
                                  try {
                                    await api(`/api/saas/superadmin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ status: u.status === 'active' ? 'suspended' : 'active' }) });
                                    showToast(`Account ${u.status === 'active' ? 'suspended' : 'activated'}`, 'success');
                                    loadData();
                                  } catch (err) {
                                    showToast(err instanceof Error ? err.message : 'Status update failed', 'danger');
                                  }
                                }}>
                                  <Ban size={12} /> {u.status === 'active' ? 'Suspend' : 'Activate'}
                                </button>
                                <button className="btn btn-outline btn-sm" onClick={async () => {
                                  try {
                                    await api(`/api/superadmin/users/${u.id}/force-logout`, { method: 'POST' });
                                    showToast(`Active session revoked for ${u.email}`, 'info');
                                  } catch (err) {
                                    showToast(err instanceof Error ? err.message : 'Force logout failed', 'danger');
                                  }
                                }}>
                                  Force Logout
                                </button>
                              </>
                            )}
                          </>
                        )}
                        {(hasPlatformPerm('sa-owners', 'delete') || hasPlatformPerm('sa-admins', 'delete')) &&
                          u.id !== user?.id &&
                          (u.role !== 'super_admin' || user?.role === 'super_admin') && (
                          <button
                            className="btn btn-outline btn-sm"
                            style={{ color: 'var(--color-danger)' }}
                            onClick={() => setDeleteTarget({ kind: 'user', id: u.id, email: u.email, label: `${u.full_name} (${u.email})` })}
                          >
                            <Trash2 size={12} />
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

        {show('roles') && hasPlatformPerm('sa-roles', 'view') && (
          <section className="card" style={{ marginTop: 18 }}>
            <div className="card-header"><h3 className="card-title">Custom Platform Role Templates ({rolesList.length})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                try {
                  await api('/api/superadmin/roles', { method: 'POST', body: JSON.stringify({ name: newRoleName, description: newRoleDesc }) });
                  showToast(`Role "${newRoleName}" saved`, 'success');
                  setNewRoleName(''); setNewRoleDesc('');
                  loadData();
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Failed to create role', 'danger');
                }
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="Role Name *" value={newRoleName} onChange={e => setNewRoleName(e.target.value)} />
              <input className="form-input" style={{ flex: 2, minWidth: 200 }} placeholder="Responsibilities / description" value={newRoleDesc} onChange={e => setNewRoleDesc(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm"><Plus size={12} /> Create Role</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {rolesList.map(r => (
                <div key={r.id} className="hk-task-item">
                  <span><strong>{r.name}</strong> — {r.description || 'Custom Access Group'}</span>
                  <button className="btn btn-outline btn-sm" onClick={async () => {
                    try {
                      await api(`/api/superadmin/roles/${r.id}`, { method: 'DELETE' });
                      showToast('Role deleted', 'info');
                      loadData();
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Delete role failed', 'danger');
                    }
                  }}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          </section>
        )}
        </>
      )}

      {tab === 'billing' && (
        <>
        {(show('plans') || show('invoices')) && (
        <div className="analytics-row">
          {show('plans') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title">Subscription Plans ({plans.length})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                try {
                  await api('/api/superadmin/plans', {
                    method: 'POST',
                    body: JSON.stringify({ name: spName, tier: spTier, monthly_price: Number(spMonth), yearly_price: Number(spYear), max_properties: Number(spMaxProps), max_rooms: Number(spMaxRooms) }),
                  });
                  showToast(`Subscription plan "${spName}" created`, 'success');
                  setSpName('');
                  loadData();
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Failed to create plan', 'danger');
                }
              }}
              className="modal-grid-2"
              style={{ marginBottom: 14 }}
            >
              <input className="form-input" required placeholder="Plan Name *" value={spName} onChange={e => setSpName(e.target.value)} />
              <select className="form-select" value={spTier} onChange={e => setSpTier(e.target.value)}>
                <option>Free</option><option>Basic</option><option>Standard</option><option>Premium</option><option>Enterprise</option>
              </select>
              <input type="number" className="form-input" placeholder="Monthly ₹" value={spMonth} onChange={e => setSpMonth(e.target.value)} />
              <input type="number" className="form-input" placeholder="Yearly ₹" value={spYear} onChange={e => setSpYear(e.target.value)} />
              <input type="number" className="form-input" placeholder="Max Properties" value={spMaxProps} onChange={e => setSpMaxProps(e.target.value)} />
              <div style={{ display: 'flex', gap: 8 }}>
                <input type="number" className="form-input" placeholder="Max Rooms" value={spMaxRooms} onChange={e => setSpMaxRooms(e.target.value)} />
                <button type="submit" className="btn btn-gold btn-sm">Add</button>
              </div>
            </form>
            <div style={{ display: 'grid', gap: 8 }}>
              {plans.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No custom subscription plans saved yet.</p> : plans.map(p => (
                <div key={p.id} className="hk-task-item">
                  <div><strong>{p.name} ({p.tier})</strong><div className="guest-cell-sub">{formatINR(p.monthly_price)}/mo • {formatINR(p.yearly_price)}/yr • {p.max_properties} Props / {p.max_rooms} Rooms</div></div>
                  <button className="btn btn-outline btn-sm" onClick={async () => {
                    try {
                      await api(`/api/superadmin/plans/${p.id}`, { method: 'DELETE' });
                      showToast('Plan deleted', 'info');
                      loadData();
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Delete plan failed', 'danger');
                    }
                  }}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          </section>
          )}

          {show('invoices') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title">SaaS Invoices ({invoices.length})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                try {
                  await api('/api/superadmin/invoices', {
                    method: 'POST',
                    body: JSON.stringify({ owner_email: invEmail, hotel_name: invHotel, amount: Number(invAmt) }),
                  });
                  showToast('SaaS Invoice generated', 'success');
                  setInvEmail(''); setInvHotel('');
                  loadData();
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Failed to generate invoice', 'danger');
                }
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}
            >
              <input type="email" className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="Owner Email *" value={invEmail} onChange={e => setInvEmail(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 130 }} placeholder="Hotel Name" value={invHotel} onChange={e => setInvHotel(e.target.value)} />
              <input type="number" className="form-input" style={{ maxWidth: 110 }} placeholder="Amount ₹" value={invAmt} onChange={e => setInvAmt(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Generate Invoice</button>
            </form>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Invoice</th><th>Owner</th><th>Total (incl GST)</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {invoices.length === 0 ? <tr><td colSpan={5} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>No SaaS invoices generated yet.</td></tr> : invoices.map(inv => (
                    <tr key={inv.id}>
                      <td><strong>{inv.id}</strong><div className="guest-cell-sub">{inv.hotel_name || inv.plan_name}</div></td>
                      <td>{inv.owner_email}</td>
                      <td>{formatINR(inv.total_amount)}</td>
                      <td><span className={`badge-tag ${inv.status === 'Paid' ? 'tag-success' : 'tag-warning'}`}>{inv.status}</span></td>
                      <td className="text-right">
                        {inv.status !== 'Paid' && (
                          <button className="btn btn-outline btn-sm" onClick={async () => {
                            try {
                              await api(`/api/superadmin/invoices/${inv.id}/pay`, { method: 'POST', body: JSON.stringify({ method: 'UPI' }) });
                              showToast('Invoice marked paid', 'success');
                              loadData();
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Payment update failed', 'danger');
                            }
                          }}>
                            Mark Paid
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          )}
        </div>
        )}

        {(show('payments') || show('invoices')) && (
        <div className="analytics-row" style={{ marginTop: 18 }}>
          {show('payments') && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header"><h3 className="card-title">Payment Transactions &amp; Refunds ({payments.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Txn ID</th><th>Owner</th><th>Amount</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {payments.length === 0 ? <tr><td colSpan={5} style={{ textAlign: 'center', padding: 14, color: 'var(--text-muted)' }}>No SaaS payments recorded yet.</td></tr> : payments.map(p => (
                    <tr key={p.id}>
                      <td><code>{p.id}</code></td>
                      <td>{p.owner_email}</td>
                      <td>{formatINR(p.amount)} ({p.method})</td>
                      <td><span className={`badge-tag ${p.status === 'Success' ? 'tag-success' : 'tag-warning'}`}>{p.status}</span></td>
                      <td className="text-right">
                        {p.status === 'Success' && (
                          <button className="btn btn-outline btn-sm" onClick={async () => {
                            try {
                              await api(`/api/superadmin/payments/${p.id}/refund`, { method: 'POST' });
                              showToast('Refund processed', 'info');
                              loadData();
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Refund failed', 'danger');
                            }
                          }}>
                            Refund
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {(show('invoices') || show('payments')) && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header">
              <h3 className="card-title">
                {focusSection === 'invoices' ? 'SaaS Credit Notes & Adjustments' : 'GST & Plan Revenue Breakdown'}
              </h3>
            </div>
            {focusSection !== 'invoices' && finCtrl && (
              <div className="shift-summary-grid">
                <div className="shift-stat-box"><span>GST Collected (Paid)</span><strong>{formatINR(finCtrl.taxTotal)}</strong><small>Refunds: {formatINR(finCtrl.refundedTotal)}</small></div>
                <div className="shift-stat-box"><span>Plan Revenue Mix</span><strong>{finCtrl.byPlan.map(bp => `${bp.plan_name}: ${formatINR(bp.total)}`).join(' • ') || 'No data yet'}</strong><small>Live Invoices Breakdown</small></div>
              </div>
            )}
            {focusSection !== 'payments' && (
              <>
                <form
                  onSubmit={async e => {
                    e.preventDefault();
                    try {
                      await api('/api/superadmin/credit-notes', { method: 'POST', body: JSON.stringify({ invoice_id: cnInvId, owner_email: cnEmail, amount: Number(cnAmt || 0), reason: cnReason }) });
                      showToast('Credit Note issued', 'success');
                      setCnInvId(''); setCnEmail(''); setCnAmt(''); setCnReason('');
                      loadData();
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Failed to issue credit note', 'danger');
                    }
                  }}
                  style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
                >
                  <input className="form-input" style={{ maxWidth: 120 }} required placeholder="Invoice ID *" value={cnInvId} onChange={e => setCnInvId(e.target.value)} />
                  <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Owner Email *" value={cnEmail} onChange={e => setCnEmail(e.target.value)} />
                  <input type="number" className="form-input" style={{ maxWidth: 95 }} placeholder="₹" value={cnAmt} onChange={e => setCnAmt(e.target.value)} />
                  <button type="submit" className="btn btn-outline btn-sm">Issue Credit Note</button>
                </form>
                <div style={{ display: 'grid', gap: 6 }}>
                  {(finCtrl?.creditNotes || []).map(c => <div key={String(c.id)} className="hk-task-item"><span><strong>{String(c.id)}</strong> ({String(c.invoice_id)})</span><span>{formatINR(Number(c.amount))}</span></div>)}
                </div>
              </>
            )}
          </section>
          )}
        </div>
        )}
        </>
      )}

      {tab === 'bookings' && (
        <div className="analytics-row">
          {show('bookings') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title">Platform-Wide Bookings ({bookings.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Booking ID</th><th>Property</th><th>Guest</th><th>Dates</th><th>Status</th></tr></thead>
                <tbody>
                  {bookings.length === 0 ? <tr><td colSpan={5} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>No platform bookings recorded yet.</td></tr> : bookings.map(b => (
                    <tr key={String(b.id)}>
                      <td><strong>{String(b.id)}</strong></td>
                      <td>{String(b.hotel_name || b.hotel_id)}</td>
                      <td>{String(b.guest_name)}</td>
                      <td>{String(b.checkin_date)} → {String(b.checkout_date)}</td>
                      <td><span className="badge-tag">{String(b.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {show('customers') && (
          <section className="card">
            <div className="card-header"><h3 className="card-title">Platform Registered Guests ({customers.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Guest</th><th>Property</th><th>Phone</th><th>Tier</th></tr></thead>
                <tbody>
                  {customers.length === 0 ? <tr><td colSpan={4} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>No customer records across tenants yet.</td></tr> : customers.map(c => (
                    <tr key={String(c.id)}>
                      <td><strong>{String(c.full_name)}</strong></td>
                      <td>{String(c.hotel_name || 'Tenant')}</td>
                      <td>{String(c.phone)}</td>
                      <td><span className="badge-tag">{String(c.loyalty_tier)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          )}
        </div>
      )}

      {/* Create Admin / Owner / Team / Developer Account WITH Confirm Password & Permission Selection */}
      {createUserModal && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-lg">
            <div className="modal-header">
              <h3 className="modal-title">Create Platform Admin / Developer / Owner Account</h3>
              <button className="modal-close-btn" onClick={() => setCreateUserModal(false)}><X size={16} /></button>
            </div>
            <form onSubmit={handleCreateUserWithPerms} className="modal-body" style={{ display: 'grid', gap: 12 }}>
              <div className="modal-grid-2">
                <div className="form-group"><label className="form-label">Full Name *</label><input className="form-input" required value={nuName} onChange={e => setNuName(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Login Email *</label><input type="email" className="form-input" required value={nuEmail} onChange={e => setNuEmail(e.target.value)} /></div>
                <div className="form-group"><label className="form-label">Initial Password (6+ chars) *</label><input type="password" className="form-input" required minLength={6} value={nuPass} onChange={e => setNuPass(e.target.value)} /></div>
                <div className="form-group">
                  <label className="form-label">Confirm Initial Password *</label>
                  <input type="password" className="form-input" required minLength={6} value={nuConfirmPass} onChange={e => setNuConfirmPass(e.target.value)} />
                  {nuConfirmPass && nuPass !== nuConfirmPass && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--color-danger)' }}>Passwords do not match</span>
                  )}
                </div>
                <div className="form-group"><label className="form-label">Role *</label>
                  <select
                    className="form-select"
                    value={nuRole}
                    onChange={e => {
                      const next = e.target.value as typeof nuRole;
                      setNuRole(next);
                      setNuPerms(defaultPermDraftForRole(next));
                      if (next === 'developer') setNuDept('Engineering');
                      else if (next === 'owner') setNuDept('Ownership');
                      else setNuDept('Platform Operations');
                    }}
                  >
                    <option value="admin">Platform Admin (Custom Permissions)</option>
                    <option value="platform_team">Platform Team Member</option>
                    <option value="owner">Hotel Owner</option>
                    <option value="developer">System Developer</option>
                    {user?.role === 'super_admin' && <option value="super_admin">Super Admin</option>}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Department / Custom Role Label</label><input className="form-input" value={nuCustomRole || nuDept} onChange={e => { setNuCustomRole(e.target.value); setNuDept(e.target.value); }} /></div>
                {nuRole === 'owner' && (
                  <div className="form-group col-span-2"><label className="form-label">Assign Hotel Property *</label>
                    <select className="form-select" required value={nuHotelId} onChange={e => setNuHotelId(e.target.value)}>
                      <option value="">Select Property</option>
                      {hotels.map(h => <option key={h.id} value={h.id}>{h.hotel_name} ({h.id})</option>)}
                    </select>
                  </div>
                )}
              </div>

              {(nuRole === 'admin' || nuRole === 'platform_team' || nuRole === 'developer') && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ fontSize: '0.84rem' }}>
                      {nuRole === 'developer' ? 'Developer Console Permissions (Pre-selected for full Dev Panel)' : 'Assign Exact Admin Permissions (Only checked options are accessible)'}
                    </strong>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setNuPerms(defaultPermDraftForRole(nuRole))}>Recommended</button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setNuPerms(emptyPermDraft(true))}>Allow All</button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setNuPerms(emptyPermDraft(false))}>Clear All</button>
                    </div>
                  </div>
                  <div className="table-responsive" style={{ maxHeight: 260, overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead><tr><th>Feature Module</th><th>View</th><th>Create</th><th>Edit</th><th>Delete</th><th>Approve</th></tr></thead>
                      <tbody>
                        {(nuRole === 'developer' ? DEV_PERMISSION_SECTIONS : ADMIN_PERMISSION_SECTIONS).map(sec => (
                          <tr key={sec.key}>
                            <td>{sec.label}</td>
                            {(['can_view', 'can_create', 'can_edit', 'can_delete', 'can_approve'] as const).map(act => (
                              <td key={act}>
                                <input
                                  type="checkbox"
                                  checked={nuPerms[sec.key]?.[act] || false}
                                  onChange={e => setNuPerms(prev => ({ ...prev, [sec.key]: { ...prev[sec.key], [act]: e.target.checked } }))}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setCreateUserModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Provision Account</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Admin Permissions Modal Anytime */}
      {permTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card modal-lg">
            <div className="modal-header">
              <h3 className="modal-title">Edit Access Permissions — {permTarget.full_name}</h3>
              <button className="modal-close-btn" onClick={() => setPermTarget(null)}><X size={16} /></button>
            </div>
            <form onSubmit={saveEditedPermissions} className="modal-body" style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input className="form-input" style={{ maxWidth: 260 }} placeholder="Custom Admin Role Name" value={editCustomRole} onChange={e => setEditCustomRole(e.target.value)} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditPerms(emptyPermDraft(true))}>Allow All</button>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditPerms(emptyPermDraft(false))}>Revoke All</button>
                </div>
              </div>
              <div className="table-responsive" style={{ maxHeight: 320, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead><tr><th>Feature Module</th><th>View</th><th>Create</th><th>Edit</th><th>Delete</th><th>Approve</th></tr></thead>
                  <tbody>
                    {(permTarget.role === 'developer' ? DEV_PERMISSION_SECTIONS : ADMIN_PERMISSION_SECTIONS).map(sec => (
                      <tr key={sec.key}>
                        <td>{sec.label}</td>
                        {(['can_view', 'can_create', 'can_edit', 'can_delete', 'can_approve'] as const).map(act => (
                          <td key={act}>
                            <input
                              type="checkbox"
                              checked={editPerms[sec.key]?.[act] || false}
                              onChange={e => setEditPerms(prev => ({ ...prev, [sec.key]: { ...prev[sec.key], [act]: e.target.checked } }))}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setPermTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Save Updated Permissions</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Hotel Modal */}
      {editHotel && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header"><h3 className="modal-title">Edit Property</h3><button className="modal-close-btn" onClick={() => setEditHotel(null)}><X size={16} /></button></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                try {
                  await api(`/api/saas/superadmin/hotels/${editHotel.id}`, { method: 'PATCH', body: JSON.stringify({ hotel_name: ehName, branch_name: ehBranch, plan: ehPlan }) });
                  if (ehDomain) await api(`/api/superadmin/properties/${editHotel.id}/lifecycle`, { method: 'PATCH', body: JSON.stringify({ white_label_domain: ehDomain }) });
                  showToast('Property updated', 'success');
                  setEditHotel(null);
                  loadData();
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Property update failed', 'danger');
                }
              }}
              className="modal-body"
            >
              <div className="form-group"><label className="form-label">Hotel Name</label><input className="form-input" required value={ehName} onChange={e => setEhName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Branch / City</label><input className="form-input" value={ehBranch} onChange={e => setEhBranch(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Subscription Plan</label><input className="form-input" value={ehPlan} onChange={e => setEhPlan(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">White-Label Domain (optional)</label><input className="form-input" value={ehDomain} onChange={e => setEhDomain(e.target.value)} /></div>
              <div className="modal-footer"><button type="button" className="btn btn-outline" onClick={() => setEditHotel(null)}>Cancel</button><button type="submit" className="btn btn-gold">Save Changes</button></div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editUser && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header"><h3 className="modal-title">Edit Account — {editUser.email}</h3><button className="modal-close-btn" onClick={() => setEditUser(null)}><X size={16} /></button></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                if (euPass) {
                  if (euPass.length < 6) {
                    showToast('Reset password must be at least 6 characters.', 'danger');
                    return;
                  }
                  if (euPass !== euConfirmPass) {
                    showToast('Reset password and confirm password do not match.', 'danger');
                    return;
                  }
                }
                try {
                  await api(`/api/saas/superadmin/users/${editUser.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      full_name: euName,
                      role: euRole,
                      hotel_id: euRole === 'owner' ? (euHotelId || null) : null,
                      ...(euPass.length >= 6 ? { password: euPass, confirm_password: euConfirmPass } : {}),
                    }),
                  });
                  showToast('Account updated cleanly', 'success');
                  setEditUser(null);
                  loadData();
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Account update failed', 'danger');
                }
              }}
              className="modal-body"
            >
              <div className="form-group"><label className="form-label">Full Name</label><input className="form-input" required value={euName} onChange={e => setEuName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Role</label>
                <select className="form-select" value={euRole} onChange={e => setEuRole(e.target.value)}>
                  <option value="owner">Hotel Owner</option>
                  <option value="admin">Platform Admin</option>
                  <option value="platform_team">Platform Team</option>
                  <option value="developer">Developer</option>
                  {user?.role === 'super_admin' && <option value="super_admin">Super Admin</option>}
                </select>
              </div>
              {euRole === 'owner' && (
                <div className="form-group"><label className="form-label">Assigned Hotel Property</label>
                  <select className="form-select" value={euHotelId} onChange={e => setEuHotelId(e.target.value)}>
                    <option value="">Select Property</option>
                    {hotels.map(h => <option key={h.id} value={h.id}>{h.hotel_name}</option>)}
                  </select>
                </div>
              )}
              <div className="form-group"><label className="form-label">Reset Password (optional, 6+ chars)</label><input type="password" className="form-input" value={euPass} onChange={e => setEuPass(e.target.value)} /></div>
              {euPass && (
                <div className="form-group">
                  <label className="form-label">Confirm Reset Password *</label>
                  <input type="password" className="form-input" value={euConfirmPass} onChange={e => setEuConfirmPass(e.target.value)} />
                  {euConfirmPass && euPass !== euConfirmPass && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--color-danger)' }}>Passwords do not match</span>
                  )}
                </div>
              )}
              <div className="modal-footer"><button type="button" className="btn btn-outline" onClick={() => setEditUser(null)}>Cancel</button><button type="submit" className="btn btn-gold">Save Account</button></div>
            </form>
          </div>
        </div>
      )}

      {/* Subscription Extend / Reactivate & History Modal */}
      {subModalHotel && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 640 }}>
            <div className="modal-header">
              <h3 className="modal-title">
                {subModalMode === 'reactivate'
                  ? `Reactivate Property with Duration — ${subModalHotel.hotel_name}`
                  : `Subscription & History — ${subModalHotel.hotel_name}`}
              </h3>
              <button className="modal-close-btn" onClick={() => setSubModalHotel(null)}><X size={16} /></button>
            </div>
            <form onSubmit={handleSubscriptionSubmit} className="modal-body" style={{ display: 'grid', gap: 14 }}>
              <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.04)', fontSize: '0.82rem', display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                <span>Current Status: <strong>{subModalHotel.subscription_status || subModalHotel.status}</strong></span>
                <span>Current Expiry: <strong>{subModalHotel.subscription_expires_at ? new Date(subModalHotel.subscription_expires_at).toLocaleString() : 'Not set'}</strong></span>
                {subModalHotel.grace_expires_at ? <span>Grace Ends: <strong>{new Date(subModalHotel.grace_expires_at).toLocaleString()}</strong></span> : null}
              </div>

              <div className="modal-grid-2">
                <div className="form-group">
                  <label className="form-label">{subModalMode === 'reactivate' ? 'Reactivate Duration (Days) *' : 'Extend Duration (Days) *'}</label>
                  <select className="form-select" value={subActionDays} onChange={e => setSubActionDays(e.target.value)}>
                    <option value="1">1 Day</option>
                    <option value="7">7 Days</option>
                    <option value="15">15 Days</option>
                    <option value="30">30 Days (1 Month)</option>
                    <option value="90">90 Days (Quarterly)</option>
                    <option value="180">180 Days</option>
                    <option value="365">365 Days (1 Year)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Or Custom Expiry Date (Optional)</label>
                  <input type="date" className="form-input" value={subCustomDate} onChange={e => setSubCustomDate(e.target.value)} />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Notes / Reason</label>
                <input className="form-input" placeholder="e.g. Paid via UPI / Monthly Renewal" value={subNotes} onChange={e => setSubNotes(e.target.value)} />
              </div>

              <div className="modal-footer" style={{ padding: 0 }}>
                <button type="button" className="btn btn-outline" onClick={() => setSubModalHotel(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">
                  {subModalMode === 'reactivate' ? 'Reactivate & Set Duration' : 'Extend Subscription'}
                </button>
              </div>

              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
                <h4 style={{ margin: '0 0 8px 0', fontSize: '0.88rem' }}>Subscription History Log</h4>
                {subHistory.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)' }}>No subscription history entries recorded yet.</p>
                ) : (
                  <div className="table-responsive" style={{ maxHeight: 210, overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead><tr><th>Action</th><th>Days</th><th>New Expiry</th><th>By</th><th>Notes</th></tr></thead>
                      <tbody>
                        {subHistory.map(row => (
                          <tr key={row.id}>
                            <td><span className="badge-tag">{row.action}</span></td>
                            <td>{row.days_added}</td>
                            <td>{row.new_expiry ? row.new_expiry.slice(0, 10) : '-'}</td>
                            <td>{row.performed_by}</td>
                            <td>{row.notes}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
      {/* In-App Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">
                Confirm Delete {deleteTarget.kind === 'hotel' ? 'Property' : 'Account'}
              </h3>
              <button className="modal-close-btn" onClick={() => !deleteBusy && setDeleteTarget(null)}><X size={16} /></button>
            </div>
            <div className="modal-body" style={{ display: 'grid', gap: 10 }}>
              <p style={{ margin: 0, fontSize: '0.88rem' }}>
                Are you sure you want to permanently delete <strong>{deleteTarget.label}</strong>?
                {deleteTarget.kind === 'hotel'
                  ? ' This will remove the property and all tenant accounts, rooms, and records.'
                  : ' This will remove their login access, sessions, and Firebase credentials.'}
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-gold"
                style={{ background: 'var(--color-danger)', borderColor: 'var(--color-danger)', color: '#fff' }}
                disabled={deleteBusy}
                onClick={async () => {
                  setDeleteBusy(true);
                  try {
                    if (deleteTarget.kind === 'hotel') {
                      await api(`/api/saas/superadmin/hotels/${encodeURIComponent(deleteTarget.id)}`, { method: 'DELETE' });
                      setData(prev => prev ? {
                        ...prev,
                        hotels: prev.hotels.filter(h => h.id !== deleteTarget.id),
                        users: prev.users.filter(u => u.hotel_id !== deleteTarget.id),
                      } : prev);
                    } else {
                      const q = deleteTarget.email ? `?email=${encodeURIComponent(deleteTarget.email)}` : '';
                      await api(`/api/saas/superadmin/users/${deleteTarget.id}${q}`, { method: 'DELETE' });
                      setData(prev => prev ? {
                        ...prev,
                        users: prev.users.filter(u => u.id !== deleteTarget.id && u.email.toLowerCase() !== deleteTarget.email.toLowerCase()),
                      } : prev);
                    }
                    showToast(`Deleted ${deleteTarget.label}`, 'success');
                    setDeleteTarget(null);
                    await loadData();
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Delete failed', 'danger');
                  } finally {
                    setDeleteBusy(false);
                  }
                }}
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
