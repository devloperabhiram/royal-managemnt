import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  LayoutGrid, Users, Check, Sparkles, Wrench, LogIn, LogOut, IndianRupee,
  Zap, Plus, UserPlus, FileText, CreditCard, ClipboardCheck, RefreshCw
} from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import { Hotel3DTower } from '../components/Hotel3DTower.tsx';
import type { Room, Reservation, Transaction, HousekeepingTask, AuditLog, ModuleKey } from '../types/pms.ts';
import type { QuickModalType } from '../components/QuickModals.tsx';

export interface DashboardSummary {
  businessDate: string;
  kpis: {
    totalRooms: number;
    occupiedCount: number;
    availableCount: number;
    dirtyCount: number;
    cleaningCount: number;
    maintenanceCount: number;
    reservedCount: number;
    occupancyRate: number;
    adr: number;
    revpar: number;
    todayRevenue: number;
    openMaintenance: number;
  };
  deptBreakdown: Record<string, number>;
  sourceMix: Array<{ source: string; cnt: number }>;
  rooms: Room[];
  arrivals: Reservation[];
  departures: Reservation[];
  transactions: Transaction[];
  hkTasks: HousekeepingTask[];
  hkStaff: Array<{ id: number; full_name: string; zone: string; today_attendance: string }>;
  activities: AuditLog[];
  chartSeries: Array<{ date: string; label: string; revenue: number; occupancy: number }>;
}

interface Props {
  data: DashboardSummary | null;
  loading: boolean;
  onRefresh: (range?: string) => void;
  onOpenModal: (m: QuickModalType) => void;
  onOpenFolio: (resId: string) => void;
  onNavigate: (mod: ModuleKey) => void;
  userName: string;
}

export function DashboardPage({ data, loading, onRefresh, onOpenModal, onOpenFolio, onNavigate, userName }: Props) {
  const { showToast } = useToast();
  const [chartMetric, setChartMetric] = useState<'revenue' | 'occupancy'>('revenue');
  const [chartRange, setChartRange] = useState<'7d' | '30d'>('7d');
  const [activeFloor, setActiveFloor] = useState<string>('all');
  const [activeStatus, setActiveStatus] = useState<string>('all');
  const [roomSearch, setRoomSearch] = useState('');
  const [arrTab, setArrTab] = useState<'arrivals' | 'departures'>('arrivals');
  const [arrSearch, setArrSearch] = useState('');
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!data) {
    return (
      <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
        Loading live Grand Royale PMS data...
      </div>
    );
  }

  const { kpis, rooms, arrivals, departures, transactions, hkTasks, hkStaff, activities, chartSeries, deptBreakdown, sourceMix } = data;

  const filteredRooms = rooms.filter(r => {
    if (activeFloor !== 'all' && r.floor !== activeFloor) return false;
    if (activeStatus !== 'all' && r.status !== activeStatus) return false;
    if (roomSearch.trim()) {
      const q = roomSearch.toLowerCase();
      if (!r.number.toLowerCase().includes(q) && !r.type.toLowerCase().includes(q) && !(r.guest || '').toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  });

  const activeList = (arrTab === 'arrivals' ? arrivals : departures).filter(item => {
    if (!arrSearch.trim()) return true;
    const q = arrSearch.toLowerCase();
    return item.guest_name.toLowerCase().includes(q) || item.room_number.includes(q) || item.id.toLowerCase().includes(q);
  });

  const handleRoomStatusChange = async (roomNumber: string, status: string) => {
    try {
      await api(`/api/rooms/${roomNumber}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      showToast(`Room ${roomNumber} updated to ${status}`, 'success');
      setSelectedRoom(null);
      onRefresh(chartRange);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update room', 'danger');
    }
  };

  const handleQuickCheckIn = async (resId: string) => {
    try {
      await api(`/api/reservations/${resId}/checkin`, { method: 'POST', body: JSON.stringify({}) });
      showToast(`Guest checked in (${resId})`, 'success');
      onRefresh(chartRange);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check-in failed', 'danger');
    }
  };

  const handleMarkTaskDone = async (taskId: string) => {
    try {
      await api(`/api/housekeeping/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ status: 'Completed' }) });
      showToast('Room cleaned & certified ready!', 'success');
      onRefresh(chartRange);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  // Dept totals
  const rawTotalDept = Object.values(deptBreakdown).reduce((a, b) => a + b, 0);
  const totalDept = rawTotalDept || 1;
  const totalSources = sourceMix.reduce((s, i) => s + i.cnt, 0) || 1;

  // Chart calculations
  const maxVal = chartMetric === 'revenue'
    ? Math.max(100000, ...chartSeries.map(c => c.revenue)) * 1.1
    : 100;
  const chartW = 760;
  const chartH = 190;
  const padL = 50;
  const padT = 16;

  const points = chartSeries.map((pt, i) => {
    const x = padL + (i * (chartW - padL - 20)) / Math.max(1, chartSeries.length - 1);
    const val = chartMetric === 'revenue' ? pt.revenue : pt.occupancy;
    const y = padT + chartH - (val / maxVal) * chartH;
    return { x, y, ...pt, val };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = points.length > 0
    ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${padT + chartH} L ${points[0].x.toFixed(1)} ${padT + chartH} Z`
    : '';

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  return (
    <div id="dashboard-view" className="module-view active">
      {/* Header Panel */}
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row">
            <span className="greeting-pill"><span className="live-pulse" /> Live Hotel Operations</span>
            <span className="hotel-branch-tag">Business Date: {data.businessDate}</span>
          </div>
          <h2 className="welcome-heading">{greeting}, {userName}</h2>
          <p className="summary-subtext">
            Current property occupancy is at <strong className="highlight-text">{kpis.occupancyRate}%</strong> with{' '}
            <strong>{arrivals.length} arrivals</strong> and <strong>{departures.length} departures</strong> scheduled for today.
          </p>
        </div>

        <div className="header-right">
          <button className="btn btn-outline btn-icon" onClick={() => onRefresh(chartRange)} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin-anim' : ''} />
            <span>Refresh</span>
          </button>
          <button className="btn btn-gold" onClick={() => onOpenModal('walkin-checkin')}>
            <UserPlus size={15} />
            <span>Walk-in Check-in</span>
          </button>
        </div>
      </section>

      {/* 8 KPI Cards with Motion & 3D Hover */}
      <motion.section
        className="metrics-grid"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Total Rooms</span>
            <span className="metric-icon-box bg-slate-subtle"><LayoutGrid size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value">{kpis.totalRooms}</span>
            <span className="metric-unit">Keys</span>
          </div>
          <div className="metric-footer">
            <span className="badge-tag">Across 4 Floors</span>
            <button className="link-btn-sm" onClick={() => onNavigate('rooms')}>Manage</button>
          </div>
        </div>

        <div className="metric-card card-accent-blue">
          <div className="metric-top">
            <span className="metric-label">Occupied Rooms</span>
            <span className="metric-icon-box bg-blue-subtle"><Users size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value">{kpis.occupiedCount}</span>
            <span className="metric-badge badge-green">{kpis.occupancyRate}% Occupancy</span>
          </div>
          <div className="progress-bar-wrap">
            <div className="progress-bar-fill" style={{ width: `${kpis.occupancyRate}%` }} />
          </div>
        </div>

        <div className="metric-card card-accent-green">
          <div className="metric-top">
            <span className="metric-label">Available Clean</span>
            <span className="metric-icon-box bg-green-subtle"><Check size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-success">{kpis.availableCount}</span>
            <span className="metric-unit">Ready to Sell</span>
          </div>
          <div className="metric-footer">
            <span className="trend-up">{((kpis.availableCount / kpis.totalRooms) * 100).toFixed(1)}% free</span>
            <button className="link-btn-sm" onClick={() => setActiveStatus('available')}>Filter Rack</button>
          </div>
        </div>

        <div className="metric-card card-accent-amber">
          <div className="metric-top">
            <span className="metric-label">Dirty / Turnover</span>
            <span className="metric-icon-box bg-amber-subtle"><Sparkles size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-amber">{kpis.dirtyCount}</span>
            <span className="metric-unit">Awaiting Service</span>
          </div>
          <div className="metric-footer">
            <span className="badge-tag tag-warning">{kpis.cleaningCount} Cleaning</span>
            <button className="link-btn-sm" onClick={() => onOpenModal('create-task')}>Assign Clean</button>
          </div>
        </div>

        <div className="metric-card card-accent-red">
          <div className="metric-top">
            <span className="metric-label">Maintenance (OOO)</span>
            <span className="metric-icon-box bg-red-subtle"><Wrench size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-danger">{kpis.maintenanceCount}</span>
            <span className="metric-unit">Out of Order</span>
          </div>
          <div className="metric-footer">
            <span className="badge-tag tag-danger">{kpis.openMaintenance} Open Tickets</span>
            <button className="link-btn-sm" onClick={() => onNavigate('maintenance')}>View Desk</button>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Today's Check-ins</span>
            <span className="metric-icon-box bg-teal-subtle"><LogIn size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-teal">{arrivals.length}</span>
            <span className="metric-sub">
              {arrivals.filter(a => a.status === 'Checked In').length} Arrived • {arrivals.filter(a => a.status === 'Confirmed').length} Due
            </span>
          </div>
          <div className="metric-footer">
            <span className="badge-tag">Check-in 14:00 IST</span>
            <button className="link-btn-sm" onClick={() => onNavigate('frontdesk')}>Front Desk</button>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Today's Check-outs</span>
            <span className="metric-icon-box bg-purple-subtle"><LogOut size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-purple">{departures.length}</span>
            <span className="metric-sub">
              {departures.filter(d => d.status === 'Checked Out').length} Departed • {departures.filter(d => d.status === 'Checked In').length} Due
            </span>
          </div>
          <div className="metric-footer">
            <span className="badge-tag">Check-out 11:00 IST</span>
            <button className="link-btn-sm" onClick={() => setArrTab('departures')}>Process</button>
          </div>
        </div>

        <div className="metric-card card-gold-highlight">
          <div className="metric-top">
            <span className="metric-label">Today's Revenue</span>
            <span className="metric-icon-box bg-gold-subtle"><IndianRupee size={18} /></span>
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-gold">{formatINR(kpis.todayRevenue)}</span>
            <span className="trend-up-gold">Live Settled</span>
          </div>
          <div className="metric-footer">
            <span className="metric-sub">ADR {formatINR(kpis.adr)} • RevPAR {formatINR(kpis.revpar)}</span>
            <button className="link-btn-sm" onClick={() => onNavigate('finance')}>Ledger</button>
          </div>
        </div>
      </motion.section>

      {/* Interactive 3D Heritage Property Tower */}
      <Hotel3DTower rooms={rooms} onSelectFloor={(fl) => setActiveFloor(fl)} />

      {/* Quick Actions Bar */}
      <section className="quick-actions-bar">
        <span className="quick-actions-title"><Zap size={16} /> Quick Front Desk Actions</span>
        <div className="action-buttons-wrap">
          <button className="btn btn-action" onClick={() => onOpenModal('new-reservation')}><Plus size={14} /><span>New Reservation</span></button>
          <button className="btn btn-action" onClick={() => onOpenModal('walkin-checkin')}><UserPlus size={14} /><span>Walk-in Check-in</span></button>
          <button className="btn btn-action" onClick={() => onOpenModal('add-guest')}><Users size={14} /><span>Add Guest Profile</span></button>
          <button className="btn btn-action" onClick={() => onOpenModal('generate-invoice')}><FileText size={14} /><span>Generate Invoice</span></button>
          <button className="btn btn-action" onClick={() => onOpenModal('record-expense')}><CreditCard size={14} /><span>Record Expense</span></button>
          <button className="btn btn-action" onClick={() => onOpenModal('create-task')}><ClipboardCheck size={14} /><span>Housekeeping Task</span></button>
        </div>
      </section>

      {/* Analytics Row */}
      <section className="analytics-row">
        <div className="card chart-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Revenue &amp; Occupancy Performance</h3>
              <p className="card-subtitle">Real-time property yield &amp; historical trend</p>
            </div>
            <div className="card-header-controls">
              <div className="segmented-control">
                <button className={`seg-btn ${chartMetric === 'revenue' ? 'active' : ''}`} onClick={() => setChartMetric('revenue')}>Revenue (₹)</button>
                <button className={`seg-btn ${chartMetric === 'occupancy' ? 'active' : ''}`} onClick={() => setChartMetric('occupancy')}>Occupancy (%)</button>
              </div>
              <div className="segmented-control">
                <button className={`seg-btn ${chartRange === '7d' ? 'active' : ''}`} onClick={() => { setChartRange('7d'); onRefresh('7d'); }}>7 Days</button>
                <button className={`seg-btn ${chartRange === '30d' ? 'active' : ''}`} onClick={() => { setChartRange('30d'); onRefresh('30d'); }}>30 Days</button>
              </div>
            </div>
          </div>

          <div className="kpi-mini-bar">
            <div className="kpi-item">
              <span className="kpi-label">ADR (Average Daily Rate)</span>
              <span className="kpi-value">{formatINR(kpis.adr)}</span>
              <span className="kpi-trend trend-up">Live In-House</span>
            </div>
            <div className="kpi-divider" />
            <div className="kpi-item">
              <span className="kpi-label">RevPAR (Per Available Key)</span>
              <span className="kpi-value">{formatINR(kpis.revpar)}</span>
              <span className="kpi-trend trend-up">{kpis.occupancyRate}% Occ</span>
            </div>
            <div className="kpi-divider" />
            <div className="kpi-item">
              <span className="kpi-label">Active Folio Ledger</span>
              <span className="kpi-value">{formatINR(rawTotalDept)}</span>
              <span className="badge-subtle">Rooms + F&amp;B</span>
            </div>
          </div>

          <div className="chart-canvas-wrapper" style={{ position: 'relative' }}>
            <svg className="analytics-chart-svg" viewBox="0 0 800 240" preserveAspectRatio="none">
              <defs>
                <linearGradient id="goldArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#C5A880" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#C5A880" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
                const y = padT + chartH - t * chartH;
                const label = chartMetric === 'revenue' ? `₹${Math.round((maxVal * t) / 1000)}k` : `${Math.round(t * 100)}%`;
                return (
                  <g key={idx}>
                    <line x1={padL} y1={y} x2={chartW} y2={y} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                    <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">{label}</text>
                  </g>
                );
              })}
              {areaPath && <path d={areaPath} fill="url(#goldArea)" />}
              {linePath && <path d={linePath} fill="none" stroke={chartMetric === 'revenue' ? '#C5A880' : '#3B82F6'} strokeWidth="2.5" />}
              {points.map((p, i) => (
                <g key={p.date} onMouseEnter={() => setHoveredIdx(i)} onMouseLeave={() => setHoveredIdx(null)} style={{ cursor: 'pointer' }}>
                  <circle cx={p.x} cy={p.y} r={hoveredIdx === i ? 6 : 4} fill={chartMetric === 'revenue' ? '#C5A880' : '#3B82F6'} stroke="#fff" strokeWidth="1.5" />
                  {(chartSeries.length <= 10 || i % 4 === 0 || i === chartSeries.length - 1) && (
                    <text x={p.x} y={padT + chartH + 18} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{p.label}</text>
                  )}
                </g>
              ))}
            </svg>
            {hoveredIdx !== null && points[hoveredIdx] && (
              <div className="chart-tooltip" style={{ left: `${(points[hoveredIdx].x / 800) * 100}%`, top: 12 }}>
                <strong>{points[hoveredIdx].date}</strong>: {chartMetric === 'revenue' ? formatINR(points[hoveredIdx].revenue) : `${points[hoveredIdx].occupancy}%`}
              </div>
            )}
          </div>
        </div>

        {/* Dept Breakdown */}
        <div className="card distribution-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Revenue by Department</h3>
              <p className="card-subtitle">Active folio charge distribution</p>
            </div>
            <span className="badge-tag tag-success">Live SQL</span>
          </div>
          <div className="dept-breakdown-list">
            {[
              { label: 'Room Tariff', val: deptBreakdown.room || 0, cls: 'fill-gold' },
              { label: 'The Courtyard (F&B)', val: deptBreakdown.fb || 0, cls: 'fill-blue' },
              { label: 'Laundry & Services', val: (deptBreakdown.laundry || 0) + (deptBreakdown.misc || 0), cls: 'fill-teal' },
              { label: 'Spa & Minibar', val: (deptBreakdown.spa || 0) + (deptBreakdown.minibar || 0), cls: 'fill-purple' },
            ].map(d => {
              const pct = ((d.val / totalDept) * 100).toFixed(1);
              return (
                <div className="dept-row" key={d.label}>
                  <div className="dept-info">
                    <span className="dept-name">{d.label}</span>
                    <span className="dept-amount">{formatINR(d.val)} ({pct}%)</span>
                  </div>
                  <div className="mini-progress-bar"><div className={`mini-fill ${d.cls}`} style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
          </div>
          <div className="channel-summary-box">
            <div className="channel-box-header">Active Booking Sources</div>
            <div className="channel-pills">
              {sourceMix.map(s => (
                <span className="chan-pill" key={s.source}>
                  {s.source}: <strong>{Math.round((s.cnt / totalSources) * 100)}%</strong>
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Live Room Rack */}
      <section className="card room-rack-section">
        <div className="card-header room-rack-header">
          <div>
            <div className="section-title-wrap">
              <h3 className="card-title">Live Room Status Rack</h3>
              <span className="total-rooms-badge">{filteredRooms.length} / {rooms.length} Rooms</span>
            </div>
            <p className="card-subtitle">Click any room tile to inspect resident, change status, or open guest folio</p>
          </div>
          <div className="rack-controls">
            <div className="rack-search-wrap">
              <input type="text" placeholder="Search room (e.g. 204, Royal)..." value={roomSearch} onChange={e => setRoomSearch(e.target.value)} />
            </div>
            <select className="form-select rack-filter-select" value={activeStatus} onChange={e => setActiveStatus(e.target.value)}>
              <option value="all">All Statuses ({rooms.length})</option>
              <option value="available">Available Clean ({kpis.availableCount})</option>
              <option value="occupied">Occupied ({kpis.occupiedCount})</option>
              <option value="reserved">Reserved ({kpis.reservedCount})</option>
              <option value="dirty">Dirty ({kpis.dirtyCount})</option>
              <option value="cleaning">Cleaning ({kpis.cleaningCount})</option>
              <option value="maintenance">Maintenance OOO ({kpis.maintenanceCount})</option>
            </select>
          </div>
        </div>

        <div className="floor-tabs-bar">
          {[
            { key: 'all', label: 'All Floors', cnt: rooms.length },
            { key: 'ground', label: 'Ground Floor', cnt: rooms.filter(r => r.floor === 'ground').length },
            { key: 'first', label: 'First Floor', cnt: rooms.filter(r => r.floor === 'first').length },
            { key: 'second', label: 'Second Floor', cnt: rooms.filter(r => r.floor === 'second').length },
            { key: 'third', label: 'Third Floor', cnt: rooms.filter(r => r.floor === 'third').length },
          ].map(f => (
            <button key={f.key} className={`floor-tab ${activeFloor === f.key ? 'active' : ''}`} onClick={() => setActiveFloor(f.key)}>
              {f.label} <span className="tab-count">({f.cnt})</span>
            </button>
          ))}
        </div>

        <div className="room-grid">
          {filteredRooms.map(r => (
            <div key={r.number} className={`room-tile status-${r.status}`} onClick={() => setSelectedRoom(r)}>
              <div className="room-tile-top">
                <span className="room-num">{r.number}</span>
                <span className="room-status-dot" />
              </div>
              <div className="room-type-short">{r.type.replace('Maharaja ', '').replace(' Heritage', '')}</div>
              <div className="room-guest-tiny">{r.guest || formatINR(r.tariff)}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Arrivals & Departures Table */}
      <section className="card table-section">
        <div className="card-header flex-wrap-mobile">
          <div className="table-tabs">
            <button className={`table-tab ${arrTab === 'arrivals' ? 'active' : ''}`} onClick={() => setArrTab('arrivals')}>
              <LogIn size={15} />
              <span>Today's Arrivals</span>
              <span className="tab-badge">{arrivals.length}</span>
            </button>
            <button className={`table-tab ${arrTab === 'departures' ? 'active' : ''}`} onClick={() => setArrTab('departures')}>
              <LogOut size={15} />
              <span>Today's Departures</span>
              <span className="tab-badge">{departures.length}</span>
            </button>
          </div>
          <div className="table-header-actions">
            <input
              type="text"
              className="table-search-input"
              placeholder="Filter guest or room..."
              value={arrSearch}
              onChange={e => setArrSearch(e.target.value)}
            />
            <button className="btn btn-gold btn-sm" onClick={() => onOpenModal('new-reservation')}>
              <Plus size={14} /> <span>Add Arrival</span>
            </button>
          </div>
        </div>

        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Guest Details</th>
                <th>Booking Ref</th>
                <th>Room &amp; Category</th>
                <th>Schedule</th>
                <th>Billing</th>
                <th>Source</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {activeList.map(item => (
                <tr key={item.id}>
                  <td>
                    <div className="guest-cell-name">{item.guest_name}</div>
                    <div className="guest-cell-sub">{item.guest_phone}</div>
                  </td>
                  <td><span className="badge-tag">{item.id}</span></td>
                  <td>
                    <strong>Room {item.room_number}</strong>
                    <div className="guest-cell-sub">{item.room_type}</div>
                  </td>
                  <td>
                    <div>{item.checkin_date} → {item.checkout_date}</div>
                    <div className="guest-cell-sub">{item.nights} Night(s) • {item.arrival_time}</div>
                  </td>
                  <td>
                    <div><strong>{formatINR(item.bill_total || item.nightly_rate * item.nights)}</strong></div>
                    <span className={`badge-tag ${item.payment_status === 'Paid' ? 'tag-success' : 'tag-warning'}`}>
                      {item.payment_status}
                    </span>
                  </td>
                  <td><span className="badge-subtle">{item.source}</span></td>
                  <td className="text-right">
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      {item.status === 'Confirmed' && (
                        <button className="btn btn-gold btn-sm" onClick={() => handleQuickCheckIn(item.id)}>Check In</button>
                      )}
                      {item.status === 'Checked In' && (
                        <button className="btn btn-outline btn-sm" onClick={() => onOpenFolio(item.id)}>Folio / Checkout</button>
                      )}
                      {item.status === 'Checked Out' && (
                        <button className="btn btn-outline btn-sm" onClick={() => onOpenFolio(item.id)}>View Invoice</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Triple Grid: Housekeeping, Transactions, Timeline */}
      <div className="dashboard-triple-grid">
        <section className="card housekeeping-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Housekeeping Operations</h3>
              <p className="card-subtitle">Active attendants &amp; priority tasks</p>
            </div>
            <button className="btn btn-outline btn-sm" onClick={() => onNavigate('housekeeping')}>Open Desk</button>
          </div>
          <div className="hk-roster-section">
            <div className="roster-header">Floor Attendants On Duty</div>
            <div className="roster-list">
              {hkStaff.slice(0, 4).map(s => (
                <div className="roster-item" key={s.id}>
                  <div><strong>{s.full_name}</strong><div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{s.zone}</div></div>
                  <span className="badge-tag tag-success">{s.today_attendance}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="hk-tasks-section">
            <div className="roster-header">Priority Cleaning Queue</div>
            <div className="hk-task-items">
              {hkTasks.filter(t => t.status !== 'Completed').slice(0, 4).map(t => (
                <div className="hk-task-item" key={t.id}>
                  <div>
                    <strong>Room {t.room_number}</strong> • <span style={{ color: 'var(--text-muted)' }}>{t.task_type}</span>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{t.assigned_staff} • {t.status}</div>
                  </div>
                  <button className="link-btn-sm" onClick={() => handleMarkTaskDone(t.id)}>Mark Clean</button>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="card transactions-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Recent Transactions</h3>
              <p className="card-subtitle">Live cashier receipts &amp; room charges</p>
            </div>
            <button className="text-link-btn" onClick={() => onOpenModal('generate-invoice')}>New Bill</button>
          </div>
          <div className="transactions-list-wrap">
            {transactions.slice(0, 6).map(tx => (
              <div className="tx-item" key={tx.id}>
                <div className="tx-left">
                  <div className="tx-icon">{tx.method.slice(0, 3).toUpperCase()}</div>
                  <div>
                    <div className="tx-guest">{tx.guest_name}</div>
                    <div className="tx-meta">{tx.id} • {tx.method} • {tx.ref_code}</div>
                  </div>
                </div>
                <div className="tx-right">
                  <div className="tx-amount">+{formatINR(tx.amount)}</div>
                  <span className="badge-tag tag-success">{tx.status}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="card-footer-action">
            <span className="footer-summary-text">Live SQL Cashier Ledger</span>
            <a className="btn btn-outline btn-sm" href="/api/admin/reports/export/transactions.csv">Export CSV</a>
          </div>
        </section>

        <section className="card timeline-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Live Operational Timeline</h3>
              <p className="card-subtitle">Immutable property audit trail</p>
            </div>
            <span className="live-dot-pulse" />
          </div>
          <div className="timeline-container">
            {activities.slice(0, 7).map(act => (
              <div className="timeline-event" key={act.id}>
                <span className="timeline-dot" />
                <span className="timeline-time">{act.created_at}</span>
                <div className="timeline-desc">{act.title}</div>
                <div className="timeline-user">{act.description} • <em>{act.user_name}</em></div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Room Detail Quick Modal */}
      {selectedRoom && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <div className="modal-title-group">
                <span className="modal-badge-room">Room {selectedRoom.number}</span>
                <h3 className="modal-title">{selectedRoom.type}</h3>
              </div>
              <button className="modal-close-btn" onClick={() => setSelectedRoom(null)}>✕</button>
            </div>
            <div className="modal-body" style={{ display: 'grid', gap: 10 }}>
              <div><strong>Floor:</strong> {selectedRoom.floor.toUpperCase()} • <strong>Tariff:</strong> {formatINR(selectedRoom.tariff)}/night</div>
              <div><strong>Status:</strong> <span className="badge-tag">{selectedRoom.status.toUpperCase()}</span> ({selectedRoom.hk_status})</div>
              {selectedRoom.guest && <div><strong>Guest / Note:</strong> {selectedRoom.guest}</div>}
              {selectedRoom.checkout && <div><strong>Expected Checkout:</strong> {selectedRoom.checkout}</div>}
              {selectedRoom.reservation_id && (
                <button className="btn btn-gold" onClick={() => { const id = selectedRoom.reservation_id!; setSelectedRoom(null); onOpenFolio(id); }}>
                  Open Guest Folio &amp; Checkout Invoice
                </button>
              )}
            </div>
            <div className="modal-footer" style={{ flexWrap: 'wrap' }}>
              {selectedRoom.status !== 'occupied' && (
                <>
                  <button className="btn btn-outline btn-sm" onClick={() => handleRoomStatusChange(selectedRoom.number, 'available')}>Mark Clean Available</button>
                  <button className="btn btn-outline btn-sm" onClick={() => handleRoomStatusChange(selectedRoom.number, 'dirty')}>Mark Dirty</button>
                  <button className="btn btn-outline btn-sm" onClick={() => handleRoomStatusChange(selectedRoom.number, 'maintenance')}>Block OOO</button>
                </>
              )}
              <button className="btn btn-outline btn-sm" onClick={() => setSelectedRoom(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
