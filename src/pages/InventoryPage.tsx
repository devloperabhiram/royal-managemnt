import React, { useEffect, useState, useCallback } from 'react';
import { Package, Plus, AlertTriangle } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface InventoryItem {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  current_stock: number;
  reorder_level: number;
  unit_cost: number;
  last_restocked: string;
}

interface StockLog {
  id: number;
  item_name: string;
  unit: string;
  change_qty: number;
  reason: string;
  logged_by: string;
  created_at: string;
}

export function InventoryPage() {
  const { showToast } = useToast();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [logs, setLogs] = useState<StockLog[]>([]);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('F&B Kitchen Provisions');
  const [unit, setUnit] = useState('Kg');
  const [stock, setStock] = useState('20');
  const [reorder, setReorder] = useState('10');
  const [cost, setCost] = useState('150');

  const loadInv = useCallback(async () => {
    try {
      const data = await api<{ items: InventoryItem[]; logs: StockLog[] }>('/api/ops/inventory');
      setItems(data.items);
      setLogs(data.logs);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load inventory', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadInv(); }, [loadInv]);

  const addSku = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/api/ops/inventory', {
      method: 'POST',
      body: JSON.stringify({ name, category, unit, current_stock: Number(stock), reorder_level: Number(reorder), unit_cost: Number(cost) }),
    });
    setName('');
    showToast('Inventory item added', 'success');
    loadInv();
  };

  const adjustStock = async (id: number, delta: number, reason: string) => {
    await api(`/api/ops/inventory/${id}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ change_qty: delta, reason }),
    });
    showToast('Stock level updated', 'success');
    loadInv();
  };

  const lowStockItems = items.filter(i => i.current_stock <= i.reorder_level);

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Stores &amp; Stock Inventory</h2>
          <p className="summary-subtext">Kitchen consumables, room amenities, linen stock, automatic KOT deductions, and reorder alerts.</p>
        </div>
        {lowStockItems.length > 0 && (
          <div className="badge-tag tag-danger" style={{ padding: '8px 14px', fontSize: '0.82rem' }}>
            <AlertTriangle size={14} style={{ display: 'inline', marginRight: 6 }} />
            {lowStockItems.length} Item(s) Below Reorder Threshold
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-header">
          <h3 className="card-title"><Package size={16} style={{ display: 'inline', marginRight: 6 }} />Add Inventory SKU</h3>
        </div>
        <form onSubmit={addSku} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="Item Name" value={name} onChange={e => setName(e.target.value)} />
          <select className="form-select" style={{ width: 200 }} value={category} onChange={e => setCategory(e.target.value)}>
            <option value="F&B Kitchen Provisions">F&amp;B Kitchen Provisions</option>
            <option value="Room Toiletries & Amenities">Room Toiletries &amp; Amenities</option>
            <option value="Linen & Housekeeping Supplies">Linen &amp; Housekeeping</option>
            <option value="Bar & Minibar Beverages">Bar &amp; Minibar</option>
          </select>
          <input className="form-input" style={{ width: 90 }} placeholder="Unit" value={unit} onChange={e => setUnit(e.target.value)} required />
          <input type="number" className="form-input" style={{ width: 90 }} placeholder="Qty" value={stock} onChange={e => setStock(e.target.value)} />
          <input type="number" className="form-input" style={{ width: 90 }} placeholder="Min" value={reorder} onChange={e => setReorder(e.target.value)} />
          <input type="number" className="form-input" style={{ width: 90 }} placeholder="Cost ₹" value={cost} onChange={e => setCost(e.target.value)} />
          <button type="submit" className="btn btn-gold btn-sm"><Plus size={14} /> Add SKU</button>
        </form>
      </section>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header"><h3 className="card-title">Current Stock Ledger</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>SKU</th><th>Item</th><th>Category</th><th>Stock</th><th>Reorder</th><th>Unit Cost</th><th className="text-right">Quick Adjust</th></tr></thead>
              <tbody>
                {items.map(it => {
                  const isLow = it.current_stock <= it.reorder_level;
                  return (
                    <tr key={it.id}>
                      <td><span className="badge-tag">{it.sku}</span></td>
                      <td><strong>{it.name}</strong></td>
                      <td>{it.category}</td>
                      <td><strong className={isLow ? 'text-danger' : 'text-success'}>{it.current_stock} {it.unit}</strong></td>
                      <td>{it.reorder_level} {it.unit}</td>
                      <td>{formatINR(it.unit_cost)}</td>
                      <td className="text-right">
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button className="btn btn-outline btn-sm" onClick={() => adjustStock(it.id, 10, 'Manual Stock-In')}>+10</button>
                          <button className="btn btn-outline btn-sm" onClick={() => adjustStock(it.id, -2, 'Kitchen / Room Issue')}>−2</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h3 className="card-title">Recent Stock Movements</h3></div>
          <div className="timeline-container">
            {logs.map(l => (
              <div className="timeline-event" key={l.id}>
                <span className="timeline-dot" />
                <span className="timeline-time">{l.created_at}</span>
                <div className="timeline-desc">{l.item_name}: <strong>{l.change_qty > 0 ? `+${l.change_qty}` : l.change_qty} {l.unit}</strong></div>
                <div className="timeline-user">{l.reason} • <em>{l.logged_by}</em></div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
