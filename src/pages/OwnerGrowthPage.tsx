import React, { useEffect, useState, useCallback } from 'react';
import { Gift, Briefcase, Star, Megaphone, Globe, Plus, Send, Save, CheckCircle2 } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface OfferRow {
  id: number;
  code: string;
  title: string;
  discount_type: string;
  discount_value: number;
  category: string;
  min_nights: number;
  usage_limit: number;
  used_count: number;
  valid_from: string;
  valid_to: string;
  active: number;
}

interface PackageRow {
  id: number;
  name: string;
  package_type: string;
  room_category: string;
  nights: number;
  price: number;
  inclusions: string;
  active: number;
}

interface ReviewRow {
  id: number;
  guest_name: string;
  room_number: string;
  category: string;
  rating: number;
  comment: string;
  owner_reply: string;
  is_complaint: number;
  status: string;
  created_at: string;
}

interface CampaignRow {
  id: number;
  title: string;
  channel: string;
  audience: string;
  subject: string;
  message_body: string;
  status: string;
  sent_count: number;
  created_at: string;
}

export function OwnerGrowthPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'offers' | 'packages' | 'reviews' | 'campaigns' | 'website'>('offers');

  const [offers, setOffers] = useState<OfferRow[]>([]);
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);

  // Offer state
  const [code, setCode] = useState('');
  const [oTitle, setOTitle] = useState('');
  const [discType, setDiscType] = useState('Percentage');
  const [discVal, setDiscVal] = useState('15');
  const [oCat, setOCat] = useState('Seasonal Offer');
  const [minNights, setMinNights] = useState('1');
  const [usageLimit, setUsageLimit] = useState('100');

  // Package state
  const [pkgName, setPkgName] = useState('');
  const [pkgType, setPkgType] = useState('Honeymoon Package');
  const [pkgCat, setPkgCat] = useState('Suite Room');
  const [pkgNights, setPkgNights] = useState('3');
  const [pkgPrice, setPkgPrice] = useState('18000');
  const [pkgInc, setPkgInc] = useState('');

  // Review state
  const [revGuest, setRevGuest] = useState('');
  const [revRoom, setRevRoom] = useState('');
  const [revRating, setRevRating] = useState('5');
  const [revComment, setRevComment] = useState('');
  const [revComplaint, setRevComplaint] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  // Campaign state
  const [cTitle, setCTitle] = useState('');
  const [cChannel, setCChannel] = useState('Email');
  const [cAudience, setCAudience] = useState('All Guests');
  const [cSubject, setCSubject] = useState('');
  const [cBody, setCBody] = useState('');

  // Website & Policies state
  const [publicSlug, setPublicSlug] = useState('');
  const [heroTitle, setHeroTitle] = useState('');
  const [heroSub, setHeroSub] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDesc, setSeoDesc] = useState('');
  const [whatsappNo, setWhatsappNo] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [bookingEnabled, setBookingEnabled] = useState(true);
  const [cancelPolicy, setCancelPolicy] = useState('Free cancellation up to 24 hours prior to check-in.');
  const [petPolicy, setPetPolicy] = useState('Pets allowed on request.');

  const loadAll = useCallback(async () => {
    try {
      const [oRes, rRes, cRes, wRes] = await Promise.all([
        api<{ offers: OfferRow[]; packages: PackageRow[] }>('/api/owner/offers'),
        api<{ reviews: ReviewRow[] }>('/api/owner/reviews'),
        api<{ campaigns: CampaignRow[] }>('/api/owner/campaigns'),
        api<{ hotel: { hotel_name?: string; map_url?: string }; site: Record<string, unknown> | null }>('/api/owner/website-settings'),
      ]);
      setOffers(oRes.offers);
      setPackages(oRes.packages);
      setReviews(rRes.reviews);
      setCampaigns(cRes.campaigns);
      if (wRes.site) {
        setPublicSlug(String(wRes.site.public_slug || ''));
        setHeroTitle(String(wRes.site.hero_title || ''));
        setHeroSub(String(wRes.site.hero_subtitle || ''));
        setCustomDomain(String(wRes.site.custom_domain || ''));
        setSeoTitle(String(wRes.site.seo_title || ''));
        setSeoDesc(String(wRes.site.seo_description || ''));
        setWhatsappNo(String(wRes.site.whatsapp_number || ''));
        setMapsUrl(String(wRes.site.google_maps_url || wRes.hotel?.map_url || ''));
        setBookingEnabled(Boolean(wRes.site.booking_enabled));
        try {
          const pol = JSON.parse(String(wRes.site.policies_json || '{}'));
          if (pol.cancellation) setCancelPolicy(pol.cancellation);
          if (pol.pet) setPetPolicy(pol.pet);
        } catch { /* ignore */ }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load growth modules', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const addOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/offers', {
      method: 'POST',
      body: JSON.stringify({
        code, title: oTitle, discount_type: discType, discount_value: Number(discVal),
        category: oCat, min_nights: Number(minNights), usage_limit: Number(usageLimit),
      }),
    });
    showToast(`Coupon ${code.toUpperCase()} created`, 'success');
    setCode(''); setOTitle('');
    loadAll();
  };

  const addPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/packages', {
      method: 'POST',
      body: JSON.stringify({
        name: pkgName, package_type: pkgType, room_category: pkgCat,
        nights: Number(pkgNights), price: Number(pkgPrice), inclusions: pkgInc,
      }),
    });
    showToast(`Package "${pkgName}" saved`, 'success');
    setPkgName(''); setPkgInc('');
    loadAll();
  };

  const addReview = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/reviews', {
      method: 'POST',
      body: JSON.stringify({
        guest_name: revGuest, room_number: revRoom, rating: Number(revRating),
        comment: revComment, is_complaint: revComplaint,
      }),
    });
    showToast('Guest review/complaint logged', 'success');
    setRevGuest(''); setRevRoom(''); setRevComment(''); setRevComplaint(false);
    loadAll();
  };

  const replyReview = async (id: number, resolve = false) => {
    await api(`/api/owner/reviews/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ owner_reply: replyDrafts[id] || 'Thank you for your feedback.', status: resolve ? 'Resolved' : 'Replied' }),
    });
    showToast('Response saved', 'success');
    loadAll();
  };

  const sendCampaign = async (e: React.FormEvent, dispatchNow: boolean) => {
    e.preventDefault();
    await api('/api/owner/campaigns', {
      method: 'POST',
      body: JSON.stringify({
        title: cTitle, channel: cChannel, audience: cAudience, subject: cSubject, message_body: cBody, dispatchNow,
      }),
    });
    showToast(dispatchNow ? 'Campaign dispatched via connected channels!' : 'Campaign draft saved', 'success');
    setCTitle(''); setCSubject(''); setCBody('');
    loadAll();
  };

  const saveWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/owner/website-settings', {
      method: 'PUT',
      body: JSON.stringify({
        public_slug: publicSlug, hero_title: heroTitle, hero_subtitle: heroSub, custom_domain: customDomain,
        seo_title: seoTitle, seo_description: seoDesc, booking_enabled: bookingEnabled,
        whatsapp_number: whatsappNo, google_maps_url: mapsUrl,
        policies: { cancellation: cancelPolicy, pet: petPolicy },
      }),
    });
    showToast('Property Website & Booking Engine saved', 'success');
    loadAll();
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> Growth, Reputation &amp; Direct Booking</span></div>
          <h2 className="welcome-heading">Offers, Stay Packages, Reviews, Campaigns &amp; Website</h2>
          <p className="summary-subtext">Manage coupons, tour packages, guest complaints/reviews, promotional campaigns, and direct booking SEO settings.</p>
        </div>
      </section>

      <div className="channel-pills">
        {[
          { key: 'offers', label: `Coupons & Offers (${offers.length})`, icon: <Gift size={14} /> },
          { key: 'packages', label: `Packages & Tours (${packages.length})`, icon: <Briefcase size={14} /> },
          { key: 'reviews', label: `Reviews & Complaints (${reviews.length})`, icon: <Star size={14} /> },
          { key: 'campaigns', label: `Marketing (${campaigns.length})`, icon: <Megaphone size={14} /> },
          { key: 'website', label: 'Website & Policies', icon: <Globe size={14} /> },
        ].map(t => (
          <button key={t.key} className={`btn btn-sm ${tab === t.key ? 'btn-gold' : 'btn-outline'}`} onClick={() => setTab(t.key as typeof tab)}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'offers' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Gift size={15} style={{ display: 'inline', marginRight: 6 }} />Create Coupon Code / Seasonal Offer</h3></div>
            <form onSubmit={addOffer} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Coupon Code *</label><input className="form-input" required placeholder="e.g. WELCOME15" value={code} onChange={e => setCode(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Offer Title *</label><input className="form-input" required placeholder="e.g. Direct Booking Discount" value={oTitle} onChange={e => setOTitle(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Discount Type &amp; Value</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="form-select" value={discType} onChange={e => setDiscType(e.target.value)}><option>Percentage</option><option>Fixed</option></select>
                  <input type="number" className="form-input" value={discVal} onChange={e => setDiscVal(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Category &amp; Usage Limit</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="form-select" value={oCat} onChange={e => setOCat(e.target.value)}>
                    <option>Seasonal Offer</option><option>Repeat Guest</option><option>Corporate Discount</option><option>Long-Stay Discount</option>
                  </select>
                  <input type="number" className="form-input" style={{ maxWidth: 95 }} value={usageLimit} onChange={e => setUsageLimit(e.target.value)} />
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Create Offer</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Code</th><th>Offer Title</th><th>Discount</th><th>Category</th><th>Used / Limit</th><th>Status</th><th className="text-right">Action</th></tr></thead>
                <tbody>
                  {offers.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No promotional coupons created yet.</td></tr>
                  ) : offers.map(o => (
                    <tr key={o.id}>
                      <td><span className="badge-tag">{o.code}</span></td>
                      <td><strong>{o.title}</strong></td>
                      <td>{o.discount_type === 'Percentage' ? `${o.discount_value}%` : formatINR(o.discount_value)}</td>
                      <td>{o.category}</td>
                      <td>{o.used_count} / {o.usage_limit}</td>
                      <td><span className={`badge-tag ${o.active ? 'tag-success' : 'tag-warning'}`}>{o.active ? 'Active' : 'Paused'}</span></td>
                      <td className="text-right">
                        <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/owner/offers/${o.id}`, { method: 'PATCH', body: JSON.stringify({ active: !o.active }) }); loadAll(); }}>
                          {o.active ? 'Pause' : 'Activate'}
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

      {tab === 'packages' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Briefcase size={15} style={{ display: 'inline', marginRight: 6 }} />Create Stay &amp; Tour Package</h3></div>
            <form onSubmit={addPackage} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Package Name *</label><input className="form-input" required placeholder="e.g. Royal Weekend Escape" value={pkgName} onChange={e => setPkgName(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Package Type</label>
                <select className="form-select" value={pkgType} onChange={e => setPkgType(e.target.value)}>
                  <option>Honeymoon Package</option><option>Family Package</option><option>Holiday Package</option><option>Weekend Package</option><option>Adventure Package</option><option>Food &amp; Stay</option>
                </select>
              </div>
              <div className="form-group"><label className="form-label">Room Category &amp; Nights</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" value={pkgCat} onChange={e => setPkgCat(e.target.value)} />
                  <input type="number" className="form-input" style={{ maxWidth: 90 }} value={pkgNights} onChange={e => setPkgNights(e.target.value)} />
                </div>
              </div>
              <div className="form-group"><label className="form-label">Package Price (₹) &amp; Inclusions</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="number" className="form-input" style={{ maxWidth: 120 }} value={pkgPrice} onChange={e => setPkgPrice(e.target.value)} />
                  <input className="form-input" placeholder="Breakfast, Spa, Pickup" value={pkgInc} onChange={e => setPkgInc(e.target.value)} />
                </div>
              </div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Add Package</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Package</th><th>Type</th><th>Nights / Room</th><th>Price</th><th>Status</th></tr></thead>
                <tbody>
                  {packages.length === 0 ? (
                    <tr><td colSpan={5} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No stay packages added yet.</td></tr>
                  ) : packages.map(p => (
                    <tr key={p.id}>
                      <td><strong>{p.name}</strong><div className="guest-cell-sub">{p.inclusions}</div></td>
                      <td>{p.package_type}</td>
                      <td>{p.nights}N • {p.room_category}</td>
                      <td><strong>{formatINR(p.price)}</strong></td>
                      <td><span className="badge-tag tag-success">{p.active ? 'Live' : 'Hidden'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === 'reviews' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Star size={15} style={{ display: 'inline', marginRight: 6 }} />Record Guest Review / Service Complaint</h3></div>
            <form onSubmit={addReview} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Guest Name *</label><input className="form-input" required value={revGuest} onChange={e => setRevGuest(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Room # &amp; Rating (1–5)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" placeholder="Room #" value={revRoom} onChange={e => setRevRoom(e.target.value)} />
                  <select className="form-select" value={revRating} onChange={e => setRevRating(e.target.value)}>
                    <option value="5">5 Stars</option><option value="4">4 Stars</option><option value="3">3 Stars</option><option value="2">2 Stars</option><option value="1">1 Star</option>
                  </select>
                </div>
              </div>
              <div className="form-group col-span-2"><label className="form-label">Feedback / Complaint *</label><input className="form-input" required value={revComment} onChange={e => setRevComment(e.target.value)} /></div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
                  <input type="checkbox" checked={revComplaint} onChange={e => setRevComplaint(e.target.checked)} /> Flag as Complaint
                </label>
                <button type="submit" className="btn btn-gold"><Plus size={14} /> Log Feedback</button>
              </div>
            </form>
          </section>

          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <h3 className="card-title">Reputation Queue ({reviews.length})</h3>
            {reviews.length === 0 ? <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No guest reviews or complaints recorded yet.</p> : reviews.map(r => (
              <div key={r.id} className="hk-task-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <strong>{r.guest_name} ({r.rating}/5★) {r.is_complaint ? '• COMPLAINT' : ''}</strong>
                  <span className={`badge-tag ${r.status === 'Resolved' ? 'tag-success' : 'tag-warning'}`}>{r.status}</span>
                </div>
                <p style={{ fontSize: '0.82rem' }}>{r.comment}</p>
                {r.owner_reply && <p style={{ fontSize: '0.78rem', color: 'var(--gold-primary)' }}>Owner Reply: {r.owner_reply}</p>}
                {r.status !== 'Resolved' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input
                      className="form-input"
                      style={{ flex: 1, minWidth: 180 }}
                      placeholder="Write owner response..."
                      value={replyDrafts[r.id] || ''}
                      onChange={e => setReplyDrafts(prev => ({ ...prev, [r.id]: e.target.value }))}
                    />
                    <button className="btn btn-outline btn-sm" onClick={() => replyReview(r.id, false)}>Reply</button>
                    <button className="btn btn-gold btn-sm" onClick={() => replyReview(r.id, true)}><CheckCircle2 size={12} /> Resolve</button>
                  </div>
                )}
              </div>
            ))}
          </section>
        </>
      )}

      {tab === 'campaigns' && (
        <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Megaphone size={15} style={{ display: 'inline', marginRight: 6 }} />Launch Promotional Campaign (Email / SMS / WhatsApp)</h3></div>
            <form onSubmit={e => sendCampaign(e, true)} className="modal-grid-2">
              <div className="form-group"><label className="form-label">Campaign Title *</label><input className="form-input" required placeholder="e.g. Winter Holiday Offer" value={cTitle} onChange={e => setCTitle(e.target.value)} /></div>
              <div className="form-group"><label className="form-label">Channel &amp; Audience</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="form-select" value={cChannel} onChange={e => setCChannel(e.target.value)}><option>Email</option><option>WhatsApp</option><option>SMS</option></select>
                  <select className="form-select" value={cAudience} onChange={e => setCAudience(e.target.value)}><option>All Guests</option><option>VIP Patrons</option><option>Corporate Accounts</option></select>
                </div>
              </div>
              <div className="form-group col-span-2"><label className="form-label">Subject / Header</label><input className="form-input" placeholder="Email subject or announcement header" value={cSubject} onChange={e => setCSubject(e.target.value)} /></div>
              <div className="form-group col-span-2"><label className="form-label">Message Body *</label><textarea className="form-input" rows={3} required value={cBody} onChange={e => setCBody(e.target.value)} /></div>
              <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="submit" className="btn btn-gold"><Send size={14} /> Dispatch Campaign Now</button>
              </div>
            </form>
          </section>

          <section className="card">
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Campaign</th><th>Channel</th><th>Audience</th><th>Status</th><th>Sent</th><th>Date</th></tr></thead>
                <tbody>
                  {campaigns.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>No marketing campaigns sent yet.</td></tr>
                  ) : campaigns.map(c => (
                    <tr key={c.id}>
                      <td><strong>{c.title}</strong></td>
                      <td>{c.channel}</td>
                      <td>{c.audience}</td>
                      <td><span className="badge-tag tag-success">{c.status}</span></td>
                      <td>{c.sent_count}</td>
                      <td>{c.created_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === 'website' && (
        <section className="card">
          <div className="card-header"><h3 className="card-title"><Globe size={15} style={{ display: 'inline', marginRight: 6 }} />Property Public Website, SEO &amp; Policies</h3></div>
          <form onSubmit={saveWebsite} className="modal-grid-2">
            <div className="form-group"><label className="form-label">Public Booking Slug</label><input className="form-input" placeholder="royal-palace-udaipur" value={publicSlug} onChange={e => setPublicSlug(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">Custom Domain</label><input className="form-input" placeholder="bookings.yourhotel.com" value={customDomain} onChange={e => setCustomDomain(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">Hero Headline</label><input className="form-input" placeholder="Welcome to Luxury Hospitality" value={heroTitle} onChange={e => setHeroTitle(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">Hero Subtitle</label><input className="form-input" value={heroSub} onChange={e => setHeroSub(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">SEO Meta Title</label><input className="form-input" value={seoTitle} onChange={e => setSeoTitle(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">WhatsApp Booking Number</label><input className="form-input" placeholder="+91..." value={whatsappNo} onChange={e => setWhatsappNo(e.target.value)} /></div>
            <div className="form-group col-span-2"><label className="form-label">Google Maps Embed / Share URL</label><input className="form-input" value={mapsUrl} onChange={e => setMapsUrl(e.target.value)} /></div>
            <div className="form-group col-span-2"><label className="form-label">SEO Description</label><input className="form-input" value={seoDesc} onChange={e => setSeoDesc(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">Cancellation &amp; Refund Policy</label><input className="form-input" value={cancelPolicy} onChange={e => setCancelPolicy(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">Pet / Extra Guest Rules</label><input className="form-input" value={petPolicy} onChange={e => setPetPolicy(e.target.value)} /></div>
            <div className="col-span-2" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
                <input type="checkbox" checked={bookingEnabled} onChange={e => setBookingEnabled(e.target.checked)} /> Enable Direct Website Bookings
              </label>
              <button type="submit" className="btn btn-gold"><Save size={14} /> Save Website &amp; Policies</button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
