import React, { useEffect, useState, useCallback } from 'react';
import { ShieldCheck, Clock, Wallet, FileSearch, Printer, Download, Save, Plus, X } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface TeamUser {
  id: number;
  full_name: string;
  email: string;
  role: string;
  role_label: string;
  department: string;
  status: string;
}

interface PermRow {
  user_id: number;
  module_key: string;
  custom_role_name: string;
  can_view: number;
  can_create: number;
  can_edit: number;
  can_delete: number;
  can_approve: number;
}

interface AttendanceRow {
  id: number;
  staff_name: string;
  att_date: string;
  shift_name: string;
  checkin_time: string;
  checkout_time: string;
  overtime_hours: number;
  leave_status: string;
  status: string;
}

interface PayrollRow {
  id: number;
  staff_name: string;
  pay_month: string;
  basic_salary: number;
  allowances: number;
  overtime_pay: number;
  bonus: number;
  deductions: number;
  advances: number;
  net_salary: number;
  payment_status: string;
  paid_at: string | null;
}

interface LoginRow {
  id: number;
  email: string;
  ip_address: string;
  device_info: string;
  status: string;
  created_at: string;
}

interface AuditRow {
  id: number;
  module: string;
  action: string;
  title: string;
  description: string;
  user_name: string;
  user_role: string;
  created_at: string;
}

const PERM_MODULES = [
  'dashboard', 'frontdesk', 'reservations', 'rooms', 'guests', 'housekeeping',
  'restaurant', 'inventory', 'purchases', 'finance', 'staff', 'maintenance', 'reports', 'settings', 'team', 'owner-hospitality',
];

export function OwnerWorkforcePage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'permissions' | 'attendance' | 'payroll' | 'security'>('permissions');

  const [users, setUsers] = useState<TeamUser[]>([]);
  const [matrix, setMatrix] = useState<PermRow[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number>(0);
  const [customRoleName, setCustomRoleName] = useState('');

  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [payrolls, setPayrolls] = useState<PayrollRow[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [auditFilter, setAuditFilter] = useState('');
  const [payslipPreview, setPayslipPreview] = useState<PayrollRow | null>(null);

  // Attendance form
  const [attStaff, setAttStaff] = useState('');
  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));
  const [attShift, setAttShift] = useState('Morning Shift');
  const [attIn, setAttIn] = useState('09:00');
  const [attOut, setAttOut] = useState('17:30');
  const [attOt, setAttOt] = useState('0');
  const [attStatus, setAttStatus] = useState('Present');

  // Payroll form
  const [payStaff, setPayStaff] = useState('');
  const [payMonth, setPayMonth] = useState(new Date().toISOString().slice(0, 7));
  const [basicSal, setBasicSal] = useState('22000');
  const [allowances, setAllowances] = useState('3000');
  const [otPay, setOtPay] = useState('0');
  const [bonus, setBonus] = useState('0');
  const [deductions, setDeductions] = useState('0');
  const [advances, setAdvances] = useState('0');

  const loadAll = useCallback(async () => {
    try {
      const [pRes, aRes, sRes, secRes] = await Promise.all([
        api<{ users: TeamUser[]; matrix: PermRow[] }>('/api/owner/permissions'),
        api<{ records: AttendanceRow[] }>('/api/owner/attendance'),
        api<{ payrolls: PayrollRow[] }>('/api/owner/payroll'),
        api<{ loginHistory: LoginRow[]; auditLogs: AuditRow[] }>('/api/owner/security-audit'),
      ]);
      setUsers(pRes.users);
      setMatrix(pRes.matrix);
      if (!selectedUserId && pRes.users.length > 0) {
        const nonOwner = pRes.users.find(u => u.role !== 'owner') || pRes.users[0];
        setSelectedUserId(nonOwner.id);
      }
      setAttendance(aRes.records);
      setPayrolls(sRes.payrolls);
      setLoginHistory(secRes.loginHistory);
      setAuditLogs(secRes.auditLogs);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load workforce controls', 'danger');
    }
  }, [selectedUserId, showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const getPerm = (mod: string): PermRow => {
    const found = matrix.find(m => m.user_id === selectedUserId && m.module_key === mod);
    return found || {
      user_id: selectedUserId,
      module_key: mod,
      custom_role_name: customRoleName,
      can_view: 1,
      can_create: 1,
      can_edit: 1,
      can_delete: 0,
      can_approve: 0,
    };
  };

  const savePermission = async (mod: string, field: 'can_view' | 'can_create' | 'can_edit' | 'can_delete' | 'can_approve', val: boolean) => {
    if (!selectedUserId) return;
    const cur = getPerm(mod);
    const updated = {
      user_id: selectedUserId,
      module_key: mod,
      custom_role_name: customRoleName || cur.custom_role_name || '',
      can_view: field === 'can_view' ? val : Boolean(cur.can_view),
      can_create: field === 'can_create' ? val : Boolean(cur.can_create),
      can_edit: field === 'can_edit' ? val : Boolean(cur.can_edit),
      can_delete: field === 'can_delete' ? val : Boolean(cur.can_delete),
      can_approve: field === 'can_approve' ? val : Boolean(cur.can_approve),
    };
    await api('/api/owner/permissions', { method: 'PUT', body: JSON.stringify(updated) });
    showToast(`Updated "${mod}" access for user`, 'success');
    loadAll();
  };

  const addAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/attendance', {
      method: 'POST',
      body: JSON.stringify({
        staff_name: attStaff,
        att_date: attDate,
        shift_name: attShift,
        checkin_time: attIn,
        checkout_time: attOut,
        overtime_hours: Number(attOt || 0),
        status: attStatus,
      }),
    });
    showToast(`Attendance logged for ${attStaff}`, 'success');
    setAttStaff('');
    loadAll();
  };

  const addPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/payroll', {
      method: 'POST',
      body: JSON.stringify({
        staff_name: payStaff,
        pay_month: payMonth,
        basic_salary: Number(basicSal || 0),
        allowances: Number(allowances || 0),
        overtime_pay: Number(otPay || 0),
        bonus: Number(bonus || 0),
        deductions: Number(deductions || 0),
        advances: Number(advances || 0),
      }),
    });
    showToast(`Salary processed for ${payStaff}`, 'success');
    setPayStaff('');
    loadAll();
  };

  const filteredAudits = auditLogs.filter(a =>
    !auditFilter.trim() ||
    a.title.toLowerCase().includes(auditFilter.toLowerCase()) ||
    a.user_name.toLowerCase().includes(auditFilter.toLowerCase()) ||
    a.module.toLowerCase().includes(auditFilter.toLowerCase())
  );

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> Workforce &amp; Security Governance</span></div>
          <h2 className="welcome-heading">Managers, Module Permissions, Attendance, Payroll &amp; Audits</h2>
          <p className="summary-subtext">Control View/Create/Edit/Delete/Approve rights per user, manage shifts and salary slips, and audit every action.</p>
        </div>
      </section>

      <div className="channel-pills">
        {[
          { key: 'permissions', label: `Manager & Role Permissions (${users.length})`, icon: <ShieldCheck size={14} /> },
          { key: 'attendance', label: `Attendance & Shifts (${attendance.length})`, icon: <Clock size={14} /> },
          { key: 'payroll', label: `Payroll & Payslips (${payrolls.length})`, icon: <Wallet size={14} /> },
          { key: 'security', label: `Login History & Audit (${auditLogs.length})`, icon: <FileSearch size={14} /> },
        ].map(t => (
          <button
            key={t.key}
            className={`btn btn-sm ${tab === t.key ? 'btn-gold' : 'btn-outline'}`}
            onClick={() => setTab(t.key as typeof tab)}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'permissions' && (
        <section className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 className="card-title">Granular Module Permissions Matrix</h3>
              <p className="card-subtitle">Changes immediately enforce module visibility on login/session refresh.</p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="form-select"
                style={{ minWidth: 220 }}
                value={selectedUserId}
                onChange={e => setSelectedUserId(Number(e.target.value))}
              >
                {users.length === 0 ? <option value={0}>No staff accounts yet</option> : users.map(u => (
                  <option key={u.id} value={u.id}>{u.full_name} ({u.role_label})</option>
                ))}
              </select>
              <input
                className="form-input"
                style={{ maxWidth: 180 }}
                placeholder="Custom role title"
                value={customRoleName}
                onChange={e => setCustomRoleName(e.target.value)}
              />
            </div>
          </div>

          {!selectedUserId ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Create a Manager or Staff ID in Team &amp; Roles first to configure custom module permissions.</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr><th>Module</th><th>View</th><th>Create</th><th>Edit</th><th>Delete</th><th>Approve</th></tr>
                </thead>
                <tbody>
                  {PERM_MODULES.map(mod => {
                    const p = getPerm(mod);
                    return (
                      <tr key={mod}>
                        <td><strong style={{ textTransform: 'capitalize' }}>{mod.replace('-', ' ')}</strong></td>
                        {(['can_view', 'can_create', 'can_edit', 'can_delete', 'can_approve'] as const).map(f => (
                          <td key={f}>
                            <input
                              type="checkbox"
                              checked={Boolean(p[f])}
                              onChange={e => savePermission(mod, f, e.target.checked)}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'attendance' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Save size={15} style={{ display: 'inline', marginRight: 6 }} />Log Attendance, Shift &amp; Overtime</h3></div>
            <form onSubmit={addAttendance} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Employee Name *</label><input className="form-input" required placeholder="Staff full name" value={attStaff} onChange={e => setAttStaff(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Date &amp; Shift</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="date" className="form-input" value={attDate} onChange={e => setAttDate(e.target.value)} />
                  <select className="form-select" value={attShift} onChange={e => setAttShift(e.target.value)}>
                    <option>Morning Shift</option><option>Evening Shift</option><option>Night Shift</option><option>Custom Shift</option>
                  </select>
                </div>
              </div>
              <div className="form-group"><label className="form-label">Check-in / Check-out Time</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="time" className="form-input" value={attIn} onChange={e => setAttIn(e.target.value)} />
                  <input type="time" className="form-input" value={attOut} onChange={e => setAttOut(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Overtime Hours &amp; Status</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" step="0.5" className="form-input" style={{ maxWidth: 100 }} placeholder="OT hrs" value={attOt} onChange={e => setAttOt(e.target.value)} />
                  <select className="form-select" value={attStatus} onChange={e => setAttStatus(e.target.value)}>
                    <option>Present</option><option>Late</option><option>On Leave</option><option>Holiday</option><option>Absent</option>
                  </select>
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Record Attendance</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Attendance &amp; Leave Register ({attendance.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Employee</th><th>Date</th><th>Shift</th><th>In / Out</th><th>Overtime</th><th>Status</th></tr></thead>
                <tbody>
                  {attendance.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No attendance entries logged yet.</td></tr>
                  ) : attendance.map(r => (
                    <tr key={r.id}>
                      <td><strong>{r.staff_name}</strong></td>
                      <td>{r.att_date}</td>
                      <td>{r.shift_name}</td>
                      <td>{r.checkin_time} → {r.checkout_time || 'On Duty'}</td>
                      <td>{r.overtime_hours} hrs</td>
                      <td><span className={`badge-tag ${r.status === 'Present' ? 'tag-success' : 'tag-warning'}`}>{r.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === 'payroll' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Wallet size={15} style={{ display: 'inline', marginRight: 6 }} />Process Monthly Salary &amp; Payslip</h3></div>
            <form onSubmit={addPayroll} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Employee Name *</label><input className="form-input" required placeholder="Employee full name" value={payStaff} onChange={e => setPayStaff(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Salary Month</label><input type="month" className="form-input" value={payMonth} onChange={e => setPayMonth(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Basic Salary &amp; Allowances (₹)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" placeholder="Basic" value={basicSal} onChange={e => setBasicSal(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Allowances" value={allowances} onChange={e => setAllowances(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Overtime &amp; Bonus (₹)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" placeholder="Overtime" value={otPay} onChange={e => setOtPay(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Bonus" value={bonus} onChange={e => setBonus(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Deductions &amp; Salary Advances (₹)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" placeholder="Deductions" value={deductions} onChange={e => setDeductions(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Advances" value={advances} onChange={e => setAdvances(e.target.value)} />
                </div>
              </div>
              <div className="form-group" style={{ justifyContent: 'flex-end', display: 'flex', alignItems: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Generate Payslip</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Salary Payment History ({payrolls.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Employee</th><th>Month</th><th>Gross</th><th>Deductions</th><th>Net Salary</th><th>Status</th><th className="text-right">Payslip</th></tr></thead>
                <tbody>
                  {payrolls.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No salary runs processed yet.</td></tr>
                  ) : payrolls.map(p => (
                    <tr key={p.id}>
                      <td><strong>{p.staff_name}</strong></td>
                      <td>{p.pay_month}</td>
                      <td>{formatINR(p.basic_salary + p.allowances + p.overtime_pay + p.bonus)}</td>
                      <td>{formatINR(p.deductions + p.advances)}</td>
                      <td><strong>{formatINR(p.net_salary)}</strong></td>
                      <td><span className={`badge-tag ${p.payment_status === 'Paid' ? 'tag-success' : 'tag-info'}`}>{p.payment_status}</span></td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          {p.payment_status !== 'Paid' && (
                            <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/payroll/${p.id}`, { method: 'PATCH', body: JSON.stringify({ payment_status: 'Paid' }) }); loadAll(); }}>
                              Mark Paid
                            </button>
                          )}
                          <button className="btn btn-outline btn-sm" onClick={() => setPayslipPreview(p)}>
                            <Printer size={12} /> Payslip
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
      )}

      {tab === 'security' && (
        <div className="analytics-row">
          <section className="card">
            <div className="card-header"><h3 className="card-title">Login History &amp; Devices ({loginHistory.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Email</th><th>IP / Device</th><th>Status</th><th>Time</th></tr></thead>
                <tbody>
                  {loginHistory.map(l => (
                    <tr key={l.id}>
                      <td><strong>{l.email}</strong></td>
                      <td style={{ fontSize: '0.75rem' }}>{l.ip_address}<div className="guest-cell-sub">{l.device_info}</div></td>
                      <td><span className="badge-tag tag-success">{l.status}</span></td>
                      <td style={{ fontSize: '0.75rem' }}>{l.created_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h3 className="card-title">Audit Logs ({filteredAudits.length})</h3>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="table-search-input" placeholder="Search module/user..." value={auditFilter} onChange={e => setAuditFilter(e.target.value)} />
                <a className="btn btn-outline btn-sm" href="/api/owner/export/audit?format=csv" download><Download size={12} /> CSV</a>
              </div>
            </div>
            <div style={{ display: 'grid', gap: 8, maxHeight: 420, overflowY: 'auto' }}>
              {filteredAudits.map(a => (
                <div key={a.id} className="hk-task-item">
                  <div><strong>{a.title}</strong><div className="guest-cell-sub">{a.description} • {a.user_name} ({a.user_role})</div></div>
                  <span className="badge-tag">{a.module}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {payslipPreview && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3 className="modal-title">Employee Salary Payslip — {payslipPreview.pay_month}</h3>
              <button className="modal-close-btn" onClick={() => setPayslipPreview(null)}><X size={16} /></button>
            </div>
            <div className="modal-body">
              <div className="invoice-calc-summary">
                <div className="inv-summary-row"><span>Employee</span><strong>{payslipPreview.staff_name}</strong></div>
                <div className="inv-summary-row"><span>Basic Salary</span><span>{formatINR(payslipPreview.basic_salary)}</span></div>
                <div className="inv-summary-row"><span>Allowances + OT + Bonus</span><span>{formatINR(payslipPreview.allowances + payslipPreview.overtime_pay + payslipPreview.bonus)}</span></div>
                <div className="inv-summary-row"><span>Deductions + Advances</span><span>- {formatINR(payslipPreview.deductions + payslipPreview.advances)}</span></div>
                <div className="inv-summary-row total-highlight"><strong>Net Payable</strong><strong>{formatINR(payslipPreview.net_salary)}</strong></div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-outline" onClick={() => setPayslipPreview(null)}>Close</button>
              <button className="btn btn-gold" onClick={() => window.print()}><Printer size={14} /> Print Payslip</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
