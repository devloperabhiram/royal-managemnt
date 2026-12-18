import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2, BedDouble, CalendarCheck, IndianRupee, TrendingUp, Users,
  Plus, RefreshCw, Globe, GitBranch, AlertTriangle, CheckCircle2, Download, Edit3, Power, X
} from 'lucide-react';
import { api, formatINR, setActiveHotelId } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { ModuleKey } from '../types/pms.ts';

interface OwnerDashboardPayload {
  activeHotelId: string;
  properties: Array<{
    id: string;
    hotel_name: string;
    branch_name: string;
    property_type?: string;
    status: string;
    room_count: number;
    booking_count: number;
    total_revenue: number;
    total_expenses: number;
    address?: string;
    phone?: string;
    email?: string;
    gstin?: string;
    checkin_time?: string;
    checkout_time?: string;
  }>;
  kpis: Record<string, number>;
  bookingSources: Array<{ source: string; count: number }>;
  recentActivities: Array<{ id: number; title: string; description: string; user_name: string; created_at: string }>;
  notifications: Array<{ id: number; title: string; description: string; created_at: string }>;
}

interface BranchRow {
  id: string;
  branch_name: string;
  city: string;
  address: string;
  phone: string;
  manager_name: string;
  staff_count: number;
  status: string;
}

interface OtaRow {
  id: number;
  channel_name: string;
  provider_type: string;
  api_endpoint: string;
  commission_pct: number;
  rate_markup_pct: number;
  sync_availability: number;
  sync_bookings: number;
  sync_cancellations: number;
  status: string;
  last_sync_at: string | null;
}

export function OwnerOverviewPage({
  onNavigate,
  onPropertyChanged,
}: {
  onNavigate: (mod: ModuleKey) => void;
  onPropertyChanged: () => void;
}) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'dashboard' | 'properties' | 'branches' | 'ota'>('dashboard');
  const [data, setData] = useState<OwnerDashboardPayload | null>(null);
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [channels, setChannels] = useState<OtaRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Add Property state
  const [pName, setPName] = useState('');
  const [pType, setPType] = useState('Hotel');
  const [pBranch, setPBranch] = useState('Main Property');
  const [pRooms, setPRooms] = useState('15');
  const [pAddress, setPAddress] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pGstin, setPGstin] = useState('');
  const [pMap, setPMap] = useState('');
  const [pFacilities, setPFacilities] = useState('');

  // Edit Property modal
  const [editProp, setEditProp] = useState<OwnerDashboardPayload['properties'][0] | null>(null);
  const [editPropName, setEditPropName] = useState('');
  const [editPropType, setEditPropType] = useState('Hotel');
  const [editPropAddr, setEditPropAddr] = useState('');
  const [editPropPhone, setEditPropPhone] = useState('');

  // Branch form
  const [bName, setBName] = useState('');
  const [bCity, setBCity] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bManager, setBManager] = useState('');
  const [bStaff, setBStaff] = useState('0');

  // OTA form
  const [oName, setOName] = useState('');
  const [oType, setOType] = useState('OTA');
  const [oEndpoint, setOEndpoint] = useState('');
  const [oComm, setOComm] = useState('15');
  const [oMarkup, setOMarkup] = useState('0');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dash, br, ota] = await Promise.all([
        api<OwnerDashboardPayload>('/api/owner/dashboard'),
        api<{ branches: BranchRow[] }>('/api/owner/branches'),
        api<{ channels: OtaRow[] }>('/api/owner/ota-channels'),
      ]);
      setData(dash);
      setBranches(br.branches);
      setChannels(ota.channels);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load owner console', 'danger');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const handleAddProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/owner/properties', {
        method: 'POST',
        body: JSON.stringify({
          hotel_name: pName,
          property_type: pType,
          branch_name: pBranch,
          total_rooms: Number(pRooms || 0),
          address: pAddress,
          phone: pPhone,
          gstin: pGstin,
          map_url: pMap,
          facilities: pFacilities.split(',').map(s => s.trim()).filter(Boolean),
        }),
      });
      showToast(`Property "${pName}" added cleanly`, 'success');
      setPName(''); setPAddress(''); setPPhone(''); setPGstin(''); setPMap(''); setPFacilities('');
      await loadAll();
      onPropertyChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add property', 'danger');
    }
  };

  const handleSavePropEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProp) return;
    try {
      await api(`/api/owner/properties/${editProp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          hotel_name: editPropName,
          property_type: editPropType,
          address: editPropAddr,
          phone: editPropPhone,
        }),
      });
      showToast('Property details updated', 'success');
      setEditProp(null);
      await loadAll();
      onPropertyChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const togglePropertyStatus = async (propId: string, current: string) => {
    const next = current === 'active' ? 'inactive' : 'active';
    try {
      await api(`/api/owner/properties/${propId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      showToast(`Property marked ${next}`, 'info');
      await loadAll();
      onPropertyChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Status update failed', 'danger');
    }
  };

  const switchIntoProperty = (propId: string) => {
    setActiveHotelId(propId);
    onPropertyChanged();
    loadAll();
    showToast('Switched active property context', 'success');
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/owner/branches', {
        method: 'POST',
        body: JSON.stringify({
          branch_name: bName,
          city: bCity,
          phone: bPhone,
          manager_name: bManager || 'Unassigned',
          staff_count: Number(bStaff || 0),
        }),
      });
      showToast(`Branch "${bName}" added`, 'success');
      setBName(''); setBCity(''); setBPhone(''); setBManager(''); setBStaff('0');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create branch', 'danger');
    }
  };

  const handleAddOta = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/owner/ota-channels', {
        method: 'POST',
        body: JSON.stringify({
          channel_name: oName,
          provider_type: oType,
          api_endpoint: oEndpoint,
          commission_pct: Number(oComm || 0),
          rate_markup_pct: Number(oMarkup || 0),
        }),
      });
      showToast(`Channel "${oName}" connected`, 'success');
      setOName(''); setOEndpoint('');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Channel connection failed', 'danger');
    }
  };

  const syncChannel = async (id: number) => {
    await api(`/api/owner/ota-channels/${id}/sync`, { method: 'POST' });
    showToast('Availability & rate sync triggered', 'success');
    loadAll();
  };

  const k = data?.kpis || {};

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row">
            <span className="greeting-pill"><span className="live-pulse" /> Owner Executive Command</span>
          </div>
          <h2 className="welcome-heading">Multi-Property Portfolio, Branches &amp; Business Control</h2>
          <p className="summary-subtext">
            Monitor real-time rooms, check-ins, revenue, ADR, RevPAR, expenses, branches, and OTA channel sync from one clean workspace.
          </p>
        </div>
        <div className="header-right">
          <button className="btn btn-outline btn-sm" onClick={loadAll}><RefreshCw size={14} /> Refresh</button>
          <button className="btn btn-gold btn-sm" onClick={() => onNavigate('reservations')}><CalendarCheck size={14} /> Bookings</button>
          <button className="btn btn-outline btn-sm" onClick={() => onNavigate('team')}><Users size={14} /> Managers &amp; Staff</button>
          <button className="btn btn-outline btn-sm" onClick={() => onNavigate('owner-governance')}><Download size={14} /> Export Data</button>
        </div>
      </section>

      <div className="channel-pills">
        {[
          { key: 'dashboard', label: 'Owner Dashboard (34 KPIs)' },
          { key: 'properties', label: `My Properties (${data?.properties.length || 0})` },
          { key: 'branches', label: `Branches (${branches.length})` },
          { key: 'ota', label: `OTA & Channels (${channels.length})` },
        ].map(t => (
          <button
            key={t.key}
            className={`btn btn-sm ${tab === t.key ? 'btn-gold' : 'btn-outline'}`}
            onClick={() => setTab(t.key as typeof tab)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <section className="card" style={{ padding: 32, textAlign: 'center' }}>Loading live owner telemetry...</section>
      ) : tab === 'dashboard' ? (
        <>
          {/* Portfolio & Room KPIs */}
          <section className="metrics-grid">
            <div className="metric-card card-accent-gold">
              <div className="metric-top"><span className="metric-label">Properties Portfolio</span><Building2 size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value text-gold">{k.totalProperties ?? 0}</span><span className="metric-unit">{k.activeProperties ?? 0} Active</span></div>
              <div className="metric-footer"><span className="metric-sub">Rooms: {k.totalRooms ?? 0} Total • {k.availableRooms ?? 0} Avail</span></div>
            </div>
            <div className="metric-card card-accent-blue">
              <div className="metric-top"><span className="metric-label">Room Live Status</span><BedDouble size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value">{k.occupiedRooms ?? 0}</span><span className="metric-unit">Occupied / {k.occupancyRate ?? 0}%</span></div>
              <div className="metric-footer"><span className="metric-sub">Reserved {k.reservedRooms ?? 0} • Maint {k.maintenanceRooms ?? 0} • Dirty {k.dirtyRooms ?? 0}</span></div>
            </div>
            <div className="metric-card card-accent-green">
              <div className="metric-top"><span className="metric-label">Total Revenue &amp; Net Profit</span><IndianRupee size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value text-success">{formatINR(k.totalRevenue)}</span></div>
              <div className="metric-footer"><span className="metric-sub">Expenses {formatINR(k.totalExpenses)} • Net {formatINR(k.netProfit)}</span></div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span className="metric-label">ADR &amp; RevPAR</span><TrendingUp size={18} /></div>
              <div className="metric-val-wrap"><span className="metric-value">{formatINR(k.adr)}</span><span className="metric-unit">RevPAR {formatINR(k.revpar)}</span></div>
              <div className="metric-footer"><span className="metric-sub">Pending Dues: {formatINR(k.outstandingAmount)} ({k.pendingPayments ?? 0})</span></div>
            </div>
          </section>

          {/* Detailed 34-Metric Breakdown Cards */}
          <div className="analytics-row">
            <section className="card">
              <div className="card-header"><h3 className="card-title">Bookings, Arrivals &amp; Guest Summary</h3></div>
              <div className="shift-summary-grid">
                <div className="shift-stat-box"><span>Today Check-ins / Outs</span><strong>{k.todayCheckins ?? 0} / {k.todayCheckouts ?? 0}</strong><small>Today Bookings: {k.todayBookings ?? 0}</small></div>
                <div className="shift-stat-box"><span>Upcoming / Pending / Cancelled</span><strong>{k.upcomingBookings ?? 0} / {k.pendingBookings ?? 0} / {k.cancelledBookings ?? 0}</strong><small>Live Reservation Pipeline</small></div>
                <div className="shift-stat-box"><span>Total / Staying Guests</span><strong>{k.totalGuests ?? 0} / {k.stayingGuests ?? 0}</strong><small>Active In-House Guests</small></div>
                <div className="shift-stat-box"><span>Today / Monthly / Yearly Rev</span><strong>{formatINR(k.todayRevenue)} / {formatINR(k.monthlyRevenue)}</strong><small>Yearly: {formatINR(k.yearlyRevenue)}</small></div>
              </div>
            </section>

            <section className="card">
              <div className="card-header"><h3 className="card-title">Operations Alerts &amp; Booking Sources</h3></div>
              <div className="shift-summary-grid">
                <div className="shift-stat-box"><span>Staff Present / Total</span><strong>{k.staffPresent ?? 0} / {k.staffTotal ?? 0}</strong><small>Active Roster</small></div>
                <div className="shift-stat-box"><span>Housekeeping / Maintenance</span><strong>{k.hkPending ?? 0} HK • {k.maintenanceAlerts ?? 0} Maint</strong><small>Open Alerts</small></div>
                <div className="shift-stat-box"><span>Open Guest Complaints</span><strong className={k.guestComplaints ? 'text-danger' : 'text-success'}>{k.guestComplaints ?? 0}</strong><small>Reputation Queue</small></div>
                <div className="shift-stat-box">
                  <span>Booking Sources</span>
                  <strong>{data?.bookingSources.length ? data.bookingSources.map(s => `${s.source} (${s.count})`).join(', ') : 'No bookings yet'}</strong>
                  <small>Direct &amp; OTA Mix</small>
                </div>
              </div>
            </section>
          </div>

          <div className="analytics-row">
            <section className="card">
              <div className="card-header"><h3 className="card-title">Recent Owner &amp; Property Activities</h3></div>
              {(!data?.recentActivities || data.recentActivities.length === 0) ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No activity logged for this property yet.</p>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {data.recentActivities.map(a => (
                    <div key={a.id} className="hk-task-item">
                      <div><strong>{a.title}</strong><div className="guest-cell-sub">{a.description} • {a.user_name}</div></div>
                      <span className="badge-tag">{a.created_at}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-header"><h3 className="card-title"><AlertTriangle size={15} style={{ display: 'inline', marginRight: 6 }} />Important Notifications</h3></div>
              {(!data?.notifications || data.notifications.length === 0) ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Zero alerts right now.</p>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {data.notifications.map(n => (
                    <div key={n.id} className="hk-task-item">
                      <div><strong>{n.title}</strong><div className="guest-cell-sub">{n.description}</div></div>
                      <span className="badge-tag tag-info">{n.created_at}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : tab === 'properties' ? (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Plus size={15} style={{ display: 'inline', marginRight: 6 }} />Add New Property (Hotel / Resort / Guest House / Hostel)</h3></div>
            <form onSubmit={handleAddProperty} className="modal-grid-2">
              <div className="form-group">
                <label className="form-label">Property Name *</label>
                <input className="form-input" required placeholder="e.g. Emerald Heritage Resort" value={pName} onChange={e => setPName(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Property Type</label>
                <select className="form-select" value={pType} onChange={e => setPType(e.target.value)}>
                  <option value="Hotel">Hotel</option>
                  <option value="Resort">Resort</option>
                  <option value="Guest House">Guest House</option>
                  <option value="Hostel">Hostel</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">City / Branch Label</label>
                <input className="form-input" value={pBranch} onChange={e => setPBranch(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Initial Clean Rooms (0–200)</label>
                <input type="number" className="form-input" min={0} max={200} value={pRooms} onChange={e => setPRooms(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Address</label>
                <input className="form-input" placeholder="Full property address" value={pAddress} onChange={e => setPAddress(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Contact Phone</label>
                <input className="form-input" placeholder="+91..." value={pPhone} onChange={e => setPPhone(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">GSTIN (optional)</label>
                <input className="form-input" value={pGstin} onChange={e => setPGstin(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Google Maps Link / Facilities (comma-separated)</label>
                <input className="form-input" placeholder="Wi-Fi, Pool, Parking" value={pFacilities} onChange={e => setPFacilities(e.target.value)} />
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Add Property</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">All My Properties ({data?.properties.length || 0})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr><th>Property</th><th>Type</th><th>Rooms</th><th>Bookings</th><th>Revenue / Net</th><th>Status</th><th className="text-right">Controls</th></tr>
                </thead>
                <tbody>
                  {(data?.properties || []).map(p => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.hotel_name}</strong>
                        <div className="guest-cell-sub">{p.branch_name} • {p.address || p.id}</div>
                      </td>
                      <td><span className="badge-tag">{p.property_type || 'Hotel'}</span></td>
                      <td>{p.room_count}</td>
                      <td>{p.booking_count}</td>
                      <td>{formatINR(p.total_revenue)} / {formatINR(p.total_revenue - p.total_expenses)}</td>
                      <td><span className={`badge-tag ${p.status === 'active' ? 'tag-success' : 'tag-danger'}`}>{p.status}</span></td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            className={`btn btn-sm ${data?.activeHotelId === p.id ? 'btn-gold' : 'btn-outline'}`}
                            onClick={() => switchIntoProperty(p.id)}
                          >
                            <CheckCircle2 size={12} /> {data?.activeHotelId === p.id ? 'Active View' : 'Manage'}
                          </button>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setEditProp(p);
                              setEditPropName(p.hotel_name);
                              setEditPropType(p.property_type || 'Hotel');
                              setEditPropAddr(p.address || '');
                              setEditPropPhone(p.phone || '');
                            }}
                          >
                            <Edit3 size={12} /> Edit
                          </button>
                          <button className="btn btn-outline btn-sm" onClick={() => togglePropertyStatus(p.id, p.status)}>
                            <Power size={12} /> {p.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : tab === 'branches' ? (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><GitBranch size={15} style={{ display: 'inline', marginRight: 6 }} />Add Branch &amp; Assign Manager</h3></div>
            <form onSubmit={handleAddBranch} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Branch Name *</label><input className="form-input" required placeholder="e.g. North Wing / Goa Annex" value={bName} onChange={e => setBName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">City</label><input className="form-input" value={bCity} onChange={e => setBCity(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Assigned Manager Name</label><input className="form-input" placeholder="Manager full name" value={bManager} onChange={e => setBManager(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Contact Phone / Staff Count</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" placeholder="Phone" value={bPhone} onChange={e => setBPhone(e.target.value)} />
                  <input type="number" className="form-input" style={{ maxWidth: 100 }} placeholder="Staff" value={bStaff} onChange={e => setBStaff(e.target.value)} />
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Create Branch</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Branches &amp; Multi-Property Performance ({branches.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Branch</th><th>City</th><th>Manager</th><th>Staff</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {branches.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No branches configured yet.</td></tr>
                  ) : branches.map(b => (
                    <tr key={b.id}>
                      <td><strong>{b.branch_name}</strong><div className="guest-cell-sub">{b.phone || b.id}</div></td>
                      <td>{b.city || '—'}</td>
                      <td>{b.manager_name}</td>
                      <td>{b.staff_count}</td>
                      <td><span className={`badge-tag ${b.status === 'active' ? 'tag-success' : 'tag-danger'}`}>{b.status}</span></td>
                      <td className="text-right">
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={async () => {
                            await api(`/api/owner/branches/${b.id}`, { method: 'PATCH', body: JSON.stringify({ status: b.status === 'active' ? 'inactive' : 'active' }) });
                            loadAll();
                          }}
                        >
                          {b.status === 'active' ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Globe size={15} style={{ display: 'inline', marginRight: 6 }} />Connect OTA / Booking Channel</h3></div>
            <form onSubmit={handleAddOta} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Channel Name *</label><input className="form-input" required placeholder="e.g. Booking.com / MakeMyTrip / Agoda" value={oName} onChange={e => setOName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Provider Type</label>
                <select className="form-select" value={oType} onChange={e => setOType(e.target.value)}>
                  <option value="OTA">OTA Portal</option>
                  <option value="Channel Manager">Channel Manager</option>
                  <option value="Direct Website">Direct Booking Engine</option>
                  <option value="Corporate">Corporate Desk</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">API / Webhook URL (optional)</label><input className="form-input" placeholder="https://..." value={oEndpoint} onChange={e => setOEndpoint(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Commission % &amp; Rate Markup %</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" placeholder="Comm %" value={oComm} onChange={e => setOComm(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Markup %" value={oMarkup} onChange={e => setOMarkup(e.target.value)} />
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Register Channel</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">OTA Connections &amp; Sync Monitor ({channels.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Channel</th><th>Commission / Markup</th><th>Sync Scope</th><th>Status</th><th>Last Sync</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {channels.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No external OTA channels registered yet.</td></tr>
                  ) : channels.map(c => (
                    <tr key={c.id}>
                      <td><strong>{c.channel_name}</strong><div className="guest-cell-sub">{c.provider_type}</div></td>
                      <td>{c.commission_pct}% / +{c.rate_markup_pct}%</td>
                      <td>Avail • Bookings • Cancel</td>
                      <td><span className={`badge-tag ${c.status === 'Connected' ? 'tag-success' : 'tag-warning'}`}>{c.status}</span></td>
                      <td>{c.last_sync_at || 'Pending'}</td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button className="btn btn-outline btn-sm" onClick={() => syncChannel(c.id)}><RefreshCw size={12} /> Sync</button>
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

      {editProp && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">Edit Property Profile</h3>
              <button className="modal-close-btn" onClick={() => setEditProp(null)}><X size={16} /></button>
            </div>
            <form onSubmit={handleSavePropEdit} className="modal-body">
              <div className="form-group"><label className="form-label">Property Name</label><input className="form-input" required value={editPropName} onChange={e => setEditPropName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Property Type</label>
                <select className="form-select" value={editPropType} onChange={e => setEditPropType(e.target.value)}>
                  <option value="Hotel">Hotel</option><option value="Resort">Resort</option><option value="Guest House">Guest House</option><option value="Hostel">Hostel</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Address</label><input className="form-input" value={editPropAddr} onChange={e => setEditPropAddr(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Contact Phone</label><input className="form-input" value={editPropPhone} onChange={e => setEditPropPhone(e.target.value)} /></div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setEditProp(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Save Property</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
