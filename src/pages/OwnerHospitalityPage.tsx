import React, { useEffect, useState, useCallback } from 'react';
import { Bed, Tag, BellRing, Sparkles, PartyPopper, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface HostelBed {
  id: number;
  dorm_name: string;
  bed_number: string;
  sharing_type: string;
  resident_name: string;
  resident_phone: string;
  plan_type: string;
  meal_plan: string;
  monthly_rent: number;
  status: string;
}

interface PricingRule {
  id: number;
  name: string;
  rule_type: string;
  room_category: string;
  rate_mode: string;
  adjustment_value: number;
  extra_bed_charge: number;
  child_charge: number;
  early_checkin_fee: number;
  late_checkout_fee: number;
  min_stay: number;
  max_stay: number;
  cutoff_hours: number;
  start_date: string;
  end_date: string;
  active: number;
}

interface ServiceReq {
  id: string;
  room_number: string;
  guest_name: string;
  service_type: string;
  assigned_staff: string;
  priority: string;
  status: string;
  notes: string;
}

interface FacilityRow {
  id: number;
  facility_type: string;
  facility_name: string;
  guest_name: string;
  booking_date: string;
  slot_time: string;
  price: number;
  instructor_staff: string;
  status: string;
}

interface BanquetEvent {
  id: string;
  hall_name: string;
  event_type: string;
  event_title: string;
  client_name: string;
  client_phone: string;
  event_date: string;
  guest_count: number;
  package_name: string;
  package_price: number;
  advance_paid: number;
  status: string;
}

export function OwnerHospitalityPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'hostel' | 'pricing' | 'services' | 'banquets'>('hostel');

  const [beds, setBeds] = useState<HostelBed[]>([]);
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [services, setServices] = useState<ServiceReq[]>([]);
  const [facilities, setFacilities] = useState<FacilityRow[]>([]);
  const [events, setEvents] = useState<BanquetEvent[]>([]);

  // Hostel form
  const [dormName, setDormName] = useState('');
  const [bedNum, setBedNum] = useState('');
  const [sharingType, setSharingType] = useState('4-Sharing');
  const [residentName, setResidentName] = useState('');
  const [planType, setPlanType] = useState('Monthly');
  const [mealPlan, setMealPlan] = useState('Breakfast + Dinner');
  const [monthlyRent, setMonthlyRent] = useState('6500');

  // Pricing form
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState('Seasonal');
  const [roomCat, setRoomCat] = useState('All Categories');
  const [rateMode, setRateMode] = useState('Daily');
  const [adjVal, setAdjVal] = useState('15');
  const [extraBed, setExtraBed] = useState('800');
  const [childFee, setChildFee] = useState('500');
  const [earlyFee, setEarlyFee] = useState('500');
  const [lateFee, setLateFee] = useState('500');
  const [minStay, setMinStay] = useState('1');
  const [maxStay, setMaxStay] = useState('30');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Guest Service form
  const [svcGuest, setSvcGuest] = useState('');
  const [svcRoom, setSvcRoom] = useState('');
  const [svcType, setSvcType] = useState('Room Service');
  const [svcStaff, setSvcStaff] = useState('');
  const [svcPriority, setSvcPriority] = useState('Normal');
  const [svcNotes, setSvcNotes] = useState('');

  // Facility form
  const [facType, setFacType] = useState('Swimming Pool');
  const [facName, setFacName] = useState('');
  const [facGuest, setFacGuest] = useState('');
  const [facDate, setFacDate] = useState(new Date().toISOString().slice(0, 10));
  const [facSlot, setFacSlot] = useState('04:00 PM');
  const [facPrice, setFacPrice] = useState('500');

  // Banquet form
  const [hallName, setHallName] = useState('');
  const [evtType, setEvtType] = useState('Wedding');
  const [evtTitle, setEvtTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [evtDate, setEvtDate] = useState(new Date().toISOString().slice(0, 10));
  const [guestCnt, setGuestCnt] = useState('100');
  const [pkgPrice, setPkgPrice] = useState('85000');
  const [advPaid, setAdvPaid] = useState('25000');

  const loadAll = useCallback(async () => {
    try {
      const [bRes, pRes, sRes, fRes, eRes] = await Promise.all([
        api<{ beds: HostelBed[] }>('/api/owner/hostel-beds'),
        api<{ rules: PricingRule[] }>('/api/owner/pricing-rules'),
        api<{ requests: ServiceReq[] }>('/api/owner/guest-services'),
        api<{ bookings: FacilityRow[] }>('/api/owner/facilities'),
        api<{ events: BanquetEvent[] }>('/api/owner/banquets'),
      ]);
      setBeds(bRes.beds);
      setRules(pRes.rules);
      setServices(sRes.requests);
      setFacilities(fRes.bookings);
      setEvents(eRes.events);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load hospitality modules', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const addBed = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/hostel-beds', {
      method: 'POST',
      body: JSON.stringify({
        dorm_name: dormName,
        bed_number: bedNum,
        sharing_type: sharingType,
        resident_name: residentName,
        plan_type: planType,
        meal_plan: mealPlan,
        monthly_rent: Number(monthlyRent || 0),
      }),
    });
    showToast(`Bed ${bedNum} added to ${dormName}`, 'success');
    setDormName(''); setBedNum(''); setResidentName('');
    loadAll();
  };

  const addPricingRule = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/pricing-rules', {
      method: 'POST',
      body: JSON.stringify({
        name: ruleName,
        rule_type: ruleType,
        room_category: roomCat,
        rate_mode: rateMode,
        adjustment_value: Number(adjVal || 0),
        extra_bed_charge: Number(extraBed || 0),
        child_charge: Number(childFee || 0),
        early_checkin_fee: Number(earlyFee || 0),
        late_checkout_fee: Number(lateFee || 0),
        min_stay: Number(minStay || 1),
        max_stay: Number(maxStay || 30),
        start_date: startDate,
        end_date: endDate,
      }),
    });
    showToast(`Rate & calendar rule "${ruleName}" saved`, 'success');
    setRuleName('');
    loadAll();
  };

  const addService = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/guest-services', {
      method: 'POST',
      body: JSON.stringify({
        guest_name: svcGuest,
        room_number: svcRoom,
        service_type: svcType,
        assigned_staff: svcStaff || 'Concierge Desk',
        priority: svcPriority,
        notes: svcNotes,
      }),
    });
    showToast('Guest service request logged', 'success');
    setSvcGuest(''); setSvcRoom(''); setSvcNotes('');
    loadAll();
  };

  const addFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/facilities', {
      method: 'POST',
      body: JSON.stringify({
        facility_type: facType,
        facility_name: facName || facType,
        guest_name: facGuest,
        booking_date: facDate,
        slot_time: facSlot,
        price: Number(facPrice || 0),
      }),
    });
    showToast('Facility booking confirmed', 'success');
    setFacName(''); setFacGuest('');
    loadAll();
  };

  const addBanquet = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/banquets', {
      method: 'POST',
      body: JSON.stringify({
        hall_name: hallName,
        event_type: evtType,
        event_title: evtTitle,
        client_name: clientName,
        client_phone: clientPhone,
        event_date: evtDate,
        guest_count: Number(guestCnt || 50),
        package_price: Number(pkgPrice || 0),
        advance_paid: Number(advPaid || 0),
      }),
    });
    showToast(`Event "${evtTitle}" booked in ${hallName}`, 'success');
    setHallName(''); setEvtTitle(''); setClientName(''); setClientPhone('');
    loadAll();
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> Operations Suite</span></div>
          <h2 className="welcome-heading">Hostel Beds, Dynamic Rates, Guest Services &amp; Banquets</h2>
          <p className="summary-subtext">Complete operational control over dormitories, seasonal/hourly pricing, guest requests, pool/spa facilities, and event halls.</p>
        </div>
      </section>

      <div className="channel-pills">
        {[
          { key: 'hostel', label: `Hostel & Beds (${beds.length})`, icon: <Bed size={14} /> },
          { key: 'pricing', label: `Rates & Restrictions (${rules.length})`, icon: <Tag size={14} /> },
          { key: 'services', label: `Guest Services & Facilities (${services.length + facilities.length})`, icon: <BellRing size={14} /> },
          { key: 'banquets', label: `Banquets & Events (${events.length})`, icon: <PartyPopper size={14} /> },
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

      {tab === 'hostel' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Plus size={15} style={{ display: 'inline', marginRight: 6 }} />Add Dormitory Bed / Allocate Resident</h3></div>
            <form onSubmit={addBed} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Dormitory / Wing *</label><input className="form-input" required placeholder="e.g. Dorm A" value={dormName} onChange={e => setDormName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Bed Number *</label><input className="form-input" required placeholder="e.g. B-101" value={bedNum} onChange={e => setBedNum(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Sharing Configuration</label>
                <select className="form-select" value={sharingType} onChange={e => setSharingType(e.target.value)}>
                  <option>2-Sharing</option><option>4-Sharing</option><option>6-Sharing</option><option>8-Sharing</option><option>Private Pod</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Stay Plan &amp; Meal Plan</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="form-select" value={planType} onChange={e => setPlanType(e.target.value)}>
                    <option>Monthly</option><option>Weekly</option><option>Daily</option>
                  </select>
                  <select className="form-select" value={mealPlan} onChange={e => setMealPlan(e.target.value)}>
                    <option>Breakfast + Dinner</option><option>Full Mess (3 Meals)</option><option>Room Only</option>
                  </select>
                </div>
              </div>
              <div className="form-group"><label className="form-label">Resident Name (leave blank if Vacant)</label><input className="form-input" placeholder="Student / Resident" value={residentName} onChange={e => setResidentName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Monthly / Plan Rent (₹)</label><input type="number" className="form-input" value={monthlyRent} onChange={e => setMonthlyRent(e.target.value)} /></div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Save Bed</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Dormitory Beds ({beds.length} Total • {beds.filter(b => b.status === 'Vacant').length} Vacant)</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Dorm &amp; Bed</th><th>Sharing</th><th>Plan &amp; Mess</th><th>Resident</th><th>Rent</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {beds.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No hostel beds configured yet.</td></tr>
                  ) : beds.map(b => (
                    <tr key={b.id}>
                      <td><strong>{b.dorm_name}</strong> · Bed {b.bed_number}</td>
                      <td>{b.sharing_type}</td>
                      <td>{b.plan_type} • {b.meal_plan}</td>
                      <td>{b.resident_name || '—'}</td>
                      <td>{formatINR(b.monthly_rent)}</td>
                      <td><span className={`badge-tag ${b.status === 'Vacant' ? 'tag-success' : 'tag-warning'}`}>{b.status}</span></td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          {b.status !== 'Vacant' && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={async () => {
                                await api(`/api/owner/hostel-beds/${b.id}`, { method: 'PATCH', body: JSON.stringify({ resident_name: '', status: 'Vacant' }) });
                                loadAll();
                              }}
                            >
                              Check-out
                            </button>
                          )}
                          <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/hostel-beds/${b.id}`, { method: 'DELETE' }); loadAll(); }}>
                            <Trash2 size={12} />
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

      {tab === 'pricing' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Tag size={15} style={{ display: 'inline', marginRight: 6 }} />Add Rate Plan, Extra Charges &amp; Stay Restrictions</h3></div>
            <form onSubmit={addPricingRule} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Rule / Plan Name *</label><input className="form-input" required placeholder="e.g. Diwali Peak Surge" value={ruleName} onChange={e => setRuleName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Pricing Type</label>
                <select className="form-select" value={ruleType} onChange={e => setRuleType(e.target.value)}>
                  <option>Seasonal</option><option>Weekend</option><option>Weekday</option><option>Peak Season</option>
                  <option>Off-Season</option><option>Holiday</option><option>Special Event</option><option>Hourly</option><option>Weekly</option><option>Monthly</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Room Category</label>
                <select className="form-select" value={roomCat} onChange={e => setRoomCat(e.target.value)}>
                  <option>All Categories</option><option>Standard</option><option>Deluxe</option><option>Super Deluxe</option><option>Executive</option><option>Suite</option><option>Family Room</option><option>Dormitory</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Rate Adjustment (%) &amp; Extra Bed / Child Fee (₹)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="number" className="form-input" placeholder="+/- %" value={adjVal} onChange={e => setAdjVal(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Extra Bed ₹" value={extraBed} onChange={e => setExtraBed(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Child ₹" value={childFee} onChange={e => setChildFee(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Early Check-in / Late Check-out Fees (₹)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" placeholder="Early ₹" value={earlyFee} onChange={e => setEarlyFee(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Late ₹" value={lateFee} onChange={e => setLateFee(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Min / Max Stay &amp; Date Window</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="number" className="form-input" style={{ maxWidth: 80 }} placeholder="Min" value={minStay} onChange={e => setMinStay(e.target.value)} />
                  <input type="number" className="form-input" style={{ maxWidth: 80 }} placeholder="Max" value={maxStay} onChange={e => setMaxStay(e.target.value)} />
                  <input type="date" className="form-input" value={startDate} onChange={e => setStartDate(e.target.value)} />
                  <input type="date" className="form-input" value={endDate} onChange={e => setEndDate(e.target.value)} />
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Save Pricing Rule</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Configured Rate Plans &amp; Restrictions ({rules.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Rule Name</th><th>Type / Category</th><th>Rate Adj</th><th>Extra Bed / Child</th><th>Min–Max Stay</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {rules.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No pricing or stay restriction rules added yet.</td></tr>
                  ) : rules.map(r => (
                    <tr key={r.id}>
                      <td><strong>{r.name}</strong><div className="guest-cell-sub">{r.start_date || 'Anytime'} {r.end_date ? `→ ${r.end_date}` : ''}</div></td>
                      <td>{r.rule_type} • {r.room_category}</td>
                      <td>{r.adjustment_value >= 0 ? `+${r.adjustment_value}%` : `${r.adjustment_value}%`}</td>
                      <td>{formatINR(r.extra_bed_charge)} / {formatINR(r.child_charge)}</td>
                      <td>{r.min_stay}–{r.max_stay} nights</td>
                      <td><span className={`badge-tag ${r.active ? 'tag-success' : 'tag-warning'}`}>{r.active ? 'Active' : 'Paused'}</span></td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/pricing-rules/${r.id}`, { method: 'PATCH', body: JSON.stringify({ active: !r.active }) }); loadAll(); }}>
                            {r.active ? 'Pause' : 'Enable'}
                          </button>
                          <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/pricing-rules/${r.id}`, { method: 'DELETE' }); loadAll(); }}><Trash2 size={12} /></button>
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

      {tab === 'services' && (
        <div className="analytics-row">
          <section className="card">
            <div className="card-header"><h3 className="card-title"><BellRing size={15} style={{ display: 'inline', marginRight: 6 }} />Guest Service &amp; Concierge Desk</h3></div>
            <form onSubmit={addService} style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
              <div className="modal-grid-2">
                <input className="form-input" required placeholder="Guest Name *" value={svcGuest} onChange={e => setSvcGuest(e.target.value)} />
                <input className="form-input" placeholder="Room #" value={svcRoom} onChange={e => setSvcRoom(e.target.value)} />
                <select className="form-select" value={svcType} onChange={e => setSvcType(e.target.value)}>
                  <option>Room Service</option><option>Housekeeping Request</option><option>Laundry Request</option><option>Extra Bed</option>
                  <option>Airport Transport</option><option>Concierge</option><option>Wake-up Call</option>
                </select>
                <select className="form-select" value={svcPriority} onChange={e => setSvcPriority(e.target.value)}>
                  <option>Normal</option><option>High</option><option>Urgent</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="form-input" placeholder="Assign Staff / Notes" value={svcNotes} onChange={e => setSvcNotes(e.target.value)} />
                <button type="submit" className="btn btn-gold btn-sm">Add</button>
              </div>
            </form>
            <div style={{ display: 'grid', gap: 8 }}>
              {services.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No guest service requests open.</p> : services.map(s => (
                <div key={s.id} className="hk-task-item">
                  <div>
                    <strong>{s.service_type} — {s.guest_name}</strong> {s.room_number ? `(Rm ${s.room_number})` : ''}
                    <div className="guest-cell-sub">{s.priority} • {s.notes || 'Standard SLA'}</div>
                  </div>
                  {s.status !== 'Completed' ? (
                    <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/guest-services/${s.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Completed' }) }); loadAll(); }}>
                      <CheckCircle2 size={12} /> Complete
                    </button>
                  ) : <span className="badge-tag tag-success">Completed</span>}
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title"><Sparkles size={15} style={{ display: 'inline', marginRight: 6 }} />Facilities &amp; Activities (Pool, Spa, Gym, Conf)</h3></div>
            <form onSubmit={addFacility} style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
              <div className="modal-grid-2">
                <select className="form-select" value={facType} onChange={e => setFacType(e.target.value)}>
                  <option>Swimming Pool</option><option>Gym &amp; Fitness</option><option>Spa &amp; Wellness</option><option>Conference Room</option><option>Sports &amp; Activity</option>
                </select>
                <input className="form-input" required placeholder="Guest Name *" value={facGuest} onChange={e => setFacGuest(e.target.value)} />
                <input type="date" className="form-input" value={facDate} onChange={e => setFacDate(e.target.value)} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" placeholder="Slot" value={facSlot} onChange={e => setFacSlot(e.target.value)} />
                  <input type="number" className="form-input" style={{ maxWidth: 95 }} placeholder="₹" value={facPrice} onChange={e => setFacPrice(e.target.value)} />
                </div>
              </div>
              <button type="submit" className="btn btn-gold btn-sm">Book Facility Slot</button>
            </form>
            <div style={{ display: 'grid', gap: 8 }}>
              {facilities.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No facility bookings recorded yet.</p> : facilities.map(f => (
                <div key={f.id} className="hk-task-item">
                  <div><strong>{f.facility_name}</strong> — {f.guest_name}<div className="guest-cell-sub">{f.booking_date} • {f.slot_time} • {formatINR(f.price)}</div></div>
                  <span className="badge-tag tag-success">{f.status}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'banquets' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><PartyPopper size={15} style={{ display: 'inline', marginRight: 6 }} />Book Banquet Hall / Wedding / Corporate Event</h3></div>
            <form onSubmit={addBanquet} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Banquet / Conference Hall *</label><input className="form-input" required placeholder="e.g. Grand Ballroom" value={hallName} onChange={e => setHallName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Event Type</label>
                <select className="form-select" value={evtType} onChange={e => setEvtType(e.target.value)}>
                  <option>Wedding</option><option>Corporate Event</option><option>Conference</option><option>Birthday</option><option>Private Gala</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Event Title *</label><input className="form-input" required placeholder="e.g. Annual Tech Summit" value={evtTitle} onChange={e => setEvtTitle(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Client Name &amp; Phone *</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" required placeholder="Client Name" value={clientName} onChange={e => setClientName(e.target.value)} />
                  <input className="form-input" placeholder="Phone" value={clientPhone} onChange={e => setClientPhone(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Event Date &amp; Guest Count</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="date" className="form-input" value={evtDate} onChange={e => setEvtDate(e.target.value)} />
                  <input type="number" className="form-input" style={{ maxWidth: 110 }} placeholder="Pax" value={guestCnt} onChange={e => setGuestCnt(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Package Price &amp; Advance (₹)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" placeholder="Total ₹" value={pkgPrice} onChange={e => setPkgPrice(e.target.value)} />
                  <input type="number" className="form-input" placeholder="Advance ₹" value={advPaid} onChange={e => setAdvPaid(e.target.value)} />
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Confirm Event Booking</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="card-header"><h3 className="card-title">Banquet &amp; Event Schedule ({events.length})</h3></div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Event &amp; Hall</th><th>Client</th><th>Date &amp; Pax</th><th>Package / Advance</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {events.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No banquet events scheduled yet.</td></tr>
                  ) : events.map(ev => (
                    <tr key={ev.id}>
                      <td><strong>{ev.event_title}</strong><div className="guest-cell-sub">{ev.hall_name} • {ev.event_type}</div></td>
                      <td>{ev.client_name}<div className="guest-cell-sub">{ev.client_phone}</div></td>
                      <td>{ev.event_date}<div className="guest-cell-sub">{ev.guest_count} Guests</div></td>
                      <td>{formatINR(ev.package_price)} / Adv {formatINR(ev.advance_paid)}</td>
                      <td><span className={`badge-tag ${ev.status === 'Completed' ? 'tag-success' : 'tag-info'}`}>{ev.status}</span></td>
                      <td className="text-right">
                        {ev.status === 'Booked' && (
                          <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/banquets/${ev.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Completed' }) }); loadAll(); }}>
                            Mark Completed
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
