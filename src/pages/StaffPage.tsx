import React, { useEffect, useState, useCallback } from 'react';
import { Users, Plus } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface StaffMember {
  id: number;
  emp_code: string;
  full_name: string;
  department: string;
  role_title: string;
  phone: string;
  zone: string;
  shift_slot: string;
  salary_monthly: number;
  today_attendance: 'Present' | 'On Leave' | 'Off Duty' | 'Late';
}

export function StaffPage() {
  const { showToast } = useToast();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [name, setName] = useState('');
  const [dept, setDept] = useState('Front Desk');
  const [roleTitle, setRoleTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [salary, setSalary] = useState('28000');

  const loadStaff = useCallback(async () => {
    try {
      const data = await api<{ staff: StaffMember[] }>('/api/admin/staff');
      setStaff(data.staff);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load staff', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadStaff(); }, [loadStaff]);

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({ full_name: name, department: dept, role_title: roleTitle, phone, salary_monthly: Number(salary) }),
      });
      setName(''); setRoleTitle(''); setPhone('');
      showToast('Staff member onboarded', 'success');
      loadStaff();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add staff', 'danger');
    }
  };

  const updateAttendance = async (id: number, today_attendance: string) => {
    await api(`/api/admin/staff/${id}/attendance`, { method: 'PATCH', body: JSON.stringify({ today_attendance }) });
    showToast('Attendance updated', 'success');
    loadStaff();
  };

  const totalPayroll = staff.reduce((s, m) => s + m.salary_monthly, 0);

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Staff Roster, Attendance &amp; Payroll</h2>
          <p className="summary-subtext">
            {staff.length} Active Employees • {staff.filter(s => s.today_attendance === 'Present').length} Present Today • Monthly Payroll: {formatINR(totalPayroll)}
          </p>
        </div>
      </section>

      <section className="card">
        <div className="card-header"><h3 className="card-title"><Users size={16} style={{ display: 'inline', marginRight: 6 }} />Add Staff Member</h3></div>
        <form onSubmit={addStaff} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="form-input" style={{ flex: 1, minWidth: 150 }} required placeholder="Full Name" value={name} onChange={e => setName(e.target.value)} />
          <select className="form-select" style={{ width: 160 }} value={dept} onChange={e => setDept(e.target.value)}>
            <option value="Front Desk">Front Desk</option>
            <option value="Housekeeping">Housekeeping</option>
            <option value="Restaurant & KOT">Restaurant &amp; KOT</option>
            <option value="Maintenance">Maintenance</option>
            <option value="Accounts">Accounts</option>
          </select>
          <input className="form-input" style={{ flex: 1, minWidth: 150 }} required placeholder="Role Title" value={roleTitle} onChange={e => setRoleTitle(e.target.value)} />
          <input className="form-input" style={{ width: 140 }} required placeholder="+91 Mobile" value={phone} onChange={e => setPhone(e.target.value)} />
          <input type="number" className="form-input" style={{ width: 110 }} placeholder="Salary ₹" value={salary} onChange={e => setSalary(e.target.value)} />
          <button type="submit" className="btn btn-gold btn-sm"><Plus size={14} /> Onboard</button>
        </form>
      </section>

      <section className="card">
        <div className="card-header"><h3 className="card-title">Employee Roster &amp; Live Attendance</h3></div>
        <div className="table-responsive">
          <table className="data-table">
            <thead><tr><th>Code</th><th>Name</th><th>Department</th><th>Shift &amp; Zone</th><th>Salary</th><th>Attendance</th></tr></thead>
            <tbody>
              {staff.map(m => (
                <tr key={m.id}>
                  <td><span className="badge-tag">{m.emp_code}</span></td>
                  <td><strong>{m.full_name}</strong><div className="guest-cell-sub">{m.role_title} • {m.phone}</div></td>
                  <td>{m.department}</td>
                  <td><div>{m.shift_slot}</div><div className="guest-cell-sub">{m.zone}</div></td>
                  <td>{formatINR(m.salary_monthly)}</td>
                  <td>
                    <select
                      className="form-select"
                      style={{ width: 130, padding: '4px 8px', fontSize: '0.78rem' }}
                      value={m.today_attendance}
                      onChange={e => updateAttendance(m.id, e.target.value)}
                    >
                      <option value="Present">Present</option>
                      <option value="Late">Late</option>
                      <option value="On Leave">On Leave</option>
                      <option value="Off Duty">Off Duty</option>
                    </select>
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
