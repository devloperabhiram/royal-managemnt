import React, { useEffect, useState, useCallback } from 'react';
import { UtensilsCrossed, Plus, CheckCircle, Receipt } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface DiningTable {
  table_no: string;
  zone: string;
  capacity: number;
  status: string;
  current_kot_id: string | null;
}

interface MenuItem {
  id: number;
  name: string;
  category: string;
  price: number;
  is_veg: number;
}

interface KotOrder {
  id: string;
  order_type: 'Dine-In' | 'Room Service';
  table_no: string | null;
  room_number: string | null;
  guest_name: string;
  items_json: string;
  subtotal: number;
  gst_amount: number;
  total_amount: number;
  status: string;
  payment_status: string;
  created_at: string;
}

interface InHouseRoom {
  number: string;
  folio_id: number;
  guest_name: string;
}

export function RestaurantPage() {
  const { showToast } = useToast();
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<KotOrder[]>([]);
  const [inHouse, setInHouse] = useState<InHouseRoom[]>([]);

  // KOT Builder State
  const [orderType, setOrderType] = useState<'Dine-In' | 'Room Service'>('Dine-In');
  const [tableNo, setTableNo] = useState('T-02');
  const [roomNum, setRoomNum] = useState('');
  const [guestName, setGuestName] = useState('');
  const [cart, setCart] = useState<Record<number, number>>({});
  const [postRoomMap, setPostRoomMap] = useState<Record<string, string>>({});

  const loadPos = useCallback(async () => {
    try {
      const data = await api<{ tables: DiningTable[]; menu: MenuItem[]; orders: KotOrder[]; inHouseRooms: InHouseRoom[] }>('/api/restaurant');
      setTables(data.tables);
      setMenu(data.menu);
      setOrders(data.orders);
      setInHouse(data.inHouseRooms);
      if (data.inHouseRooms.length > 0 && !roomNum) setRoomNum(data.inHouseRooms[0].number);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load POS', 'danger');
    }
  }, [roomNum, showToast]);

  useEffect(() => { loadPos(); }, [loadPos]);

  const addToCart = (id: number) => {
    setCart(prev => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  };

  const cartEntries = Object.entries(cart)
    .filter(([, qty]) => qty > 0)
    .map(([id, qty]) => ({ item: menu.find(m => m.id === Number(id))!, qty }))
    .filter(e => Boolean(e.item));

  const cartSub = cartEntries.reduce((s, e) => s + e.item.price * e.qty, 0);
  const cartGst = Math.round(cartSub * 0.05);

  const submitKot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cartEntries.length === 0) {
      showToast('Add at least one dish to create a KOT', 'danger');
      return;
    }
    try {
      await api('/api/restaurant/kot', {
        method: 'POST',
        body: JSON.stringify({
          order_type: orderType,
          table_no: orderType === 'Dine-In' ? tableNo : undefined,
          room_number: orderType === 'Room Service' ? roomNum : undefined,
          guest_name: guestName,
          items: cartEntries.map(e => ({ menu_item_id: e.item.id, qty: e.qty })),
        }),
      });
      setCart({});
      setGuestName('');
      showToast('KOT sent to The Courtyard Kitchen!', 'success');
      loadPos();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not place KOT', 'danger');
    }
  };

  const advanceKot = async (id: string, status: string) => {
    await api(`/api/restaurant/kot/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
    loadPos();
  };

  const postToFolio = async (kot: KotOrder) => {
    const targetRoom = postRoomMap[kot.id] || kot.room_number || inHouse[0]?.number;
    if (!targetRoom) {
      showToast('Select a Checked-In room first', 'danger');
      return;
    }
    try {
      await api(`/api/restaurant/kot/${kot.id}/post-to-folio`, {
        method: 'POST',
        body: JSON.stringify({ room_number: targetRoom }),
      });
      showToast(`${kot.id} posted to Room ${targetRoom} Folio!`, 'success');
      loadPos();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Post to folio failed', 'danger');
    }
  };

  const settleDirect = async (kot: KotOrder, method: string) => {
    try {
      await api(`/api/restaurant/kot/${kot.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({ payment_method: method }),
      });
      showToast(`${kot.id} settled via ${method}!`, 'success');
      loadPos();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Settlement failed', 'danger');
    }
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">The Courtyard — Restaurant POS &amp; KOT</h2>
          <p className="summary-subtext">Dining table map, Room Service KOT dispatch, inventory auto-deduction, and instant Folio cross-posting.</p>
        </div>
      </section>

      {/* Table Map */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title"><UtensilsCrossed size={16} style={{ display: 'inline', marginRight: 6 }} />Dining Floor Map</h3>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12 }}>
          {tables.map(tb => (
            <div
              key={tb.table_no}
              className={`room-tile ${tb.status === 'Occupied' ? 'status-occupied' : tb.status === 'Reserved' ? 'status-reserved' : 'status-available'}`}
              style={{ padding: 12, cursor: 'pointer' }}
              onClick={() => { setOrderType('Dine-In'); setTableNo(tb.table_no); }}
            >
              <div className="room-tile-top">
                <span className="room-num">{tb.table_no}</span>
                <span className="badge-tag">{tb.capacity} Pax</span>
              </div>
              <div className="room-type-short">{tb.zone}</div>
              <div className="room-guest-tiny">{tb.current_kot_id || tb.status}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Order Builder + Live KOT Board */}
      <div className="analytics-row">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">New Kitchen Order Ticket (KOT)</h3>
            <div className="segmented-control">
              <button className={`seg-btn ${orderType === 'Dine-In' ? 'active' : ''}`} onClick={() => setOrderType('Dine-In')}>Dine-In</button>
              <button className={`seg-btn ${orderType === 'Room Service' ? 'active' : ''}`} onClick={() => setOrderType('Room Service')}>Room Service</button>
            </div>
          </div>

          <form onSubmit={submitKot} style={{ display: 'grid', gap: 12 }}>
            <div className="modal-grid-2">
              {orderType === 'Dine-In' ? (
                <div className="form-group">
                  <label className="form-label">Table #</label>
                  <select className="form-select" value={tableNo} onChange={e => setTableNo(e.target.value)}>
                    {tables.map(t => <option key={t.table_no} value={t.table_no}>{t.table_no} ({t.zone})</option>)}
                  </select>
                </div>
              ) : (
                <div className="form-group">
                  <label className="form-label">In-House Room</label>
                  <select className="form-select" value={roomNum} onChange={e => setRoomNum(e.target.value)}>
                    {inHouse.map(r => <option key={r.number} value={r.number}>Rm {r.number} - {r.guest_name}</option>)}
                  </select>
                </div>
              )}
              <div className="form-group">
                <label className="form-label">Guest / Party Label</label>
                <input className="form-input" placeholder="Optional guest name" value={guestName} onChange={e => setGuestName(e.target.value)} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
              {menu.map(m => (
                <button
                  key={m.id}
                  type="button"
                  className="btn btn-outline"
                  style={{ justifyContent: 'space-between', textAlign: 'left', padding: '8px 10px' }}
                  onClick={() => addToCart(m.id)}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.8rem' }}>{m.is_veg ? '🟢' : '🔴'} {m.name}</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{m.category}</div>
                  </div>
                  <strong>{formatINR(m.price)}</strong>
                </button>
              ))}
            </div>

            {cartEntries.length > 0 && (
              <div className="invoice-calc-summary">
                {cartEntries.map(({ item, qty }) => (
                  <div className="inv-summary-row" key={item.id}>
                    <span>{item.name} × {qty}</span>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <strong>{formatINR(item.price * qty)}</strong>
                      <button type="button" className="link-btn-sm" onClick={() => setCart(p => ({ ...p, [item.id]: Math.max(0, qty - 1) }))}>−</button>
                    </div>
                  </div>
                ))}
                <div className="inv-summary-row total-highlight">
                  <span>KOT Total (incl. 5% GST):</span>
                  <strong>{formatINR(cartSub + cartGst)}</strong>
                </div>
              </div>
            )}

            <button type="submit" className="btn btn-gold"><Plus size={14} /> Fire KOT to Kitchen</button>
          </form>
        </section>

        {/* Active KOTs */}
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">Live Kitchen &amp; Billing Queue</h3>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {orders.map(o => {
              const items = JSON.parse(o.items_json) as Array<{ name: string; qty: number; price: number }>;
              return (
                <div key={o.id} style={{ border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                    <div>
                      <strong>{o.id}</strong> • <span className="badge-tag">{o.order_type === 'Dine-In' ? o.table_no : `Rm ${o.room_number}`}</span>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{o.guest_name}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <strong>{formatINR(o.total_amount)}</strong>
                      <div><span className={`badge-tag ${o.payment_status === 'Open' ? 'tag-warning' : 'tag-success'}`}>{o.status} • {o.payment_status}</span></div>
                    </div>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
                    {items.map(i => `${i.qty}× ${i.name}`).join(', ')}
                  </div>

                  {o.payment_status === 'Open' && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      {o.status === 'New' && <button className="btn btn-outline btn-sm" onClick={() => advanceKot(o.id, 'Preparing')}>Prepare</button>}
                      {o.status === 'Preparing' && <button className="btn btn-outline btn-sm" onClick={() => advanceKot(o.id, 'Ready')}>Mark Ready</button>}
                      {o.status === 'Ready' && <button className="btn btn-outline btn-sm" onClick={() => advanceKot(o.id, 'Served')}>Serve</button>}

                      <select
                        className="form-select"
                        style={{ width: 130, padding: '4px 8px', fontSize: '0.75rem' }}
                        value={postRoomMap[o.id] || o.room_number || inHouse[0]?.number || ''}
                        onChange={e => setPostRoomMap(p => ({ ...p, [o.id]: e.target.value }))}
                      >
                        {inHouse.map(r => <option key={r.number} value={r.number}>Rm {r.number}</option>)}
                      </select>
                      <button className="btn btn-outline btn-sm" onClick={() => postToFolio(o)}>
                        <Receipt size={13} /> Post to Room
                      </button>
                      <button className="btn btn-gold btn-sm" onClick={() => settleDirect(o, 'UPI')}>
                        <CheckCircle size={13} /> Settle UPI
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
