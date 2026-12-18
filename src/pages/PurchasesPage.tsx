import React, { useEffect, useState, useCallback } from 'react';
import { ShoppingCart, Plus, CheckCircle2 } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface Vendor {
  id: number;
  name: string;
  category: string;
  contact_person: string;
  phone: string;
  gstin: string;
  payment_terms: string;
}

interface PurchaseOrder {
  id: string;
  vendor_name: string;
  items_json: string;
  total_amount: number;
  status: string;
  expected_date: string;
  received_date: string | null;
}

interface InvOption {
  id: number;
  name: string;
  unit: string;
  unit_cost: number;
}

export function PurchasesPage() {
  const { showToast } = useToast();
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [invItems, setInvItems] = useState<InvOption[]>([]);

  const [vendorId, setVendorId] = useState('');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('25');

  const [vName, setVName] = useState('');
  const [vContact, setVContact] = useState('');
  const [vPhone, setVPhone] = useState('');
  const [vCat, setVCat] = useState('F&B Kitchen Provisions');

  const loadAll = useCallback(async () => {
    try {
      const [pData, iData] = await Promise.all([
        api<{ vendors: Vendor[]; orders: PurchaseOrder[] }>('/api/ops/purchases'),
        api<{ items: InvOption[] }>('/api/ops/inventory'),
      ]);
      setVendors(pData.vendors);
      setOrders(pData.orders);
      setInvItems(iData.items);
      if (pData.vendors.length > 0 && !vendorId) setVendorId(String(pData.vendors[0].id));
      if (iData.items.length > 0 && !itemId) setItemId(String(iData.items[0].id));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load purchases', 'danger');
    }
  }, [vendorId, itemId, showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const createPo = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/ops/purchases/orders', {
      method: 'POST',
      body: JSON.stringify({
        vendor_id: Number(vendorId),
        items: [{ inventory_item_id: Number(itemId), qty: Number(qty) }],
      }),
    });
    showToast('Purchase Order issued to vendor', 'success');
    loadAll();
  };

  const receiveGrn = async (id: string) => {
    await api(`/api/ops/purchases/orders/${id}/receive`, { method: 'POST' });
    showToast(`GRN received for ${id}! Inventory restocked & expense logged.`, 'success');
    loadAll();
  };

  const addVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/ops/vendors', {
      method: 'POST',
      body: JSON.stringify({ name: vName, contact_person: vContact, phone: vPhone, category: vCat }),
    });
    setVName(''); setVContact(''); setVPhone('');
    showToast('Vendor added to directory', 'success');
    loadAll();
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Purchase Management &amp; GRN Sync</h2>
          <p className="summary-subtext">Issue supplier POs and process Goods Receipt Notes (GRN) that automatically replenish Inventory &amp; Finance.</p>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h3 className="card-title"><ShoppingCart size={16} style={{ display: 'inline', marginRight: 6 }} />Create Purchase Order</h3>
        </div>
        <form onSubmit={createPo} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select className="form-select" style={{ flex: 1, minWidth: 180 }} value={vendorId} onChange={e => setVendorId(e.target.value)}>
            {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <select className="form-select" style={{ flex: 1, minWidth: 200 }} value={itemId} onChange={e => setItemId(e.target.value)}>
            {invItems.map(i => <option key={i.id} value={i.id}>{i.name} ({formatINR(i.unit_cost)}/{i.unit})</option>)}
          </select>
          <input type="number" className="form-input" style={{ width: 100 }} min={1} value={qty} onChange={e => setQty(e.target.value)} />
          <button type="submit" className="btn btn-gold btn-sm"><Plus size={14} /> Issue PO</button>
        </form>
      </section>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header"><h3 className="card-title">Purchase Orders &amp; GRN</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>PO #</th><th>Vendor</th><th>Items</th><th>Total</th><th>Status</th><th className="text-right">GRN Action</th></tr></thead>
              <tbody>
                {orders.map(po => {
                  const items = JSON.parse(po.items_json) as Array<{ name: string; qty: number }>;
                  return (
                    <tr key={po.id}>
                      <td><span className="badge-tag">{po.id}</span></td>
                      <td><strong>{po.vendor_name}</strong></td>
                      <td>{items.map(i => `${i.qty}× ${i.name}`).join(', ')}</td>
                      <td><strong>{formatINR(po.total_amount)}</strong></td>
                      <td><span className={`badge-tag ${po.status === 'Received' ? 'tag-success' : 'tag-warning'}`}>{po.status}</span></td>
                      <td className="text-right">
                        {po.status !== 'Received' ? (
                          <button className="btn btn-gold btn-sm" onClick={() => receiveGrn(po.id)}>
                            <CheckCircle2 size={13} /> Mark GRN Received
                          </button>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Received {po.received_date}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h3 className="card-title">Approved Suppliers</h3></div>
          <form onSubmit={addVendor} style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
            <input className="form-input" required placeholder="Vendor Company Name" value={vName} onChange={e => setVName(e.target.value)} />
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="form-input" required placeholder="Contact Person" value={vContact} onChange={e => setVContact(e.target.value)} />
              <input className="form-input" required placeholder="Phone" value={vPhone} onChange={e => setVPhone(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="form-input" placeholder="Category" value={vCat} onChange={e => setVCat(e.target.value)} />
              <button type="submit" className="btn btn-outline btn-sm">Add Vendor</button>
            </div>
          </form>
          <div style={{ display: 'grid', gap: 8 }}>
            {vendors.map(v => (
              <div key={v.id} style={{ border: '1px solid var(--border-subtle)', borderRadius: 8, padding: 10 }}>
                <strong>{v.name}</strong> <span className="badge-tag">{v.payment_terms}</span>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{v.contact_person} • {v.phone} • GSTIN: {v.gstin || 'N/A'}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
