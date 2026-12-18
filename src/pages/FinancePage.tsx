import React, { useEffect, useState, useCallback } from 'react';
import { Wallet, Moon, Clock, Plus, FileText } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Transaction, Shift } from '../types/pms.ts';
import type { QuickModalType } from '../components/QuickModals.tsx';

interface Expense {
  id: string;
  category: string;
  vendor: string;
  amount: number;
  payment_mode: string;
  expense_date: string;
  recorded_by: string;
}

interface FolioSummary {
  id: number;
  folio_no: string;
  reservation_id: string;
  guest_name: string;
  room_number: string;
  status: string;
  subtotal: number;
  gst_total: number;
  advance_paid: number;
}

interface Props {
  onOpenModal: (m: QuickModalType) => void;
  onOpenFolio: (resId: string) => void;
  onOpenShiftModal: () => void;
  onRefreshShell: () => void;
}

export function FinancePage({ onOpenModal, onOpenFolio, onOpenShiftModal, onRefreshShell }: Props) {
  const { showToast } = useToast();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [folios, setFolios] = useState<FolioSummary[]>([]);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [totals, setTotals] = useState({ totalReceipts: 0, totalExpenses: 0, netCashflow: 0 });
  const [businessDate, setBusinessDate] = useState('');
  const [auditing, setAuditing] = useState(false);

  const loadFinance = useCallback(async () => {
    try {
      const data = await api<{
        transactions: Transaction[];
        expenses: Expense[];
        folios: FolioSummary[];
        activeShift: Shift | null;
        totals: { totalReceipts: number; totalExpenses: number; netCashflow: number };
        settings: { business_date: string };
      }>('/api/finance/overview');
      setTransactions(data.transactions);
      setExpenses(data.expenses);
      setFolios(data.folios);
      setActiveShift(data.activeShift);
      setTotals(data.totals);
      setBusinessDate(data.settings?.business_date || '');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load finance', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadFinance(); }, [loadFinance]);

  const runNightAudit = async () => {
    setAuditing(true);
    try {
      const res = await api<{ auditedDate: string; nextBusinessDate: string; postedCount: number; totalNightlyPosted: number }>(
        '/api/finance/night-audit/run',
        { method: 'POST' }
      );
      showToast(
        `Night Audit for ${res.auditedDate} complete! Posted ${res.postedCount} room charges (${formatINR(res.totalNightlyPosted)}). Date → ${res.nextBusinessDate}`,
        'success'
      );
      loadFinance();
      onRefreshShell();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Night audit failed', 'danger');
    } finally {
      setAuditing(false);
    }
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Expenses, Cashier Ledger &amp; Night Audit</h2>
          <p className="summary-subtext">Active Business Date: <strong>{businessDate}</strong> • Manage shift drawer, folios, expenses, and nightly posting.</p>
        </div>
        <div className="header-right">
          <button className="btn btn-outline" onClick={onOpenShiftModal}><Clock size={14} /> Shift Handover</button>
          <button className="btn btn-outline" onClick={() => onOpenModal('record-expense')}><Plus size={14} /> Record Expense</button>
          <button className="btn btn-gold" onClick={runNightAudit} disabled={auditing}>
            <Moon size={14} /> <span>{auditing ? 'Running Audit...' : 'Run Night Audit'}</span>
          </button>
        </div>
      </section>

      <section className="metrics-grid">
        <div className="metric-card card-accent-green">
          <div className="metric-top"><span className="metric-label">Total Receipts Settled</span><Wallet size={18} /></div>
          <div className="metric-val-wrap"><span className="metric-value text-success">{formatINR(totals.totalReceipts)}</span></div>
        </div>
        <div className="metric-card card-accent-red">
          <div className="metric-top"><span className="metric-label">Operational Expenses</span></div>
          <div className="metric-val-wrap"><span className="metric-value text-danger">{formatINR(totals.totalExpenses)}</span></div>
        </div>
        <div className="metric-card card-gold-highlight">
          <div className="metric-top"><span className="metric-label">Net Cashflow</span></div>
          <div className="metric-val-wrap"><span className="metric-value text-gold">{formatINR(totals.netCashflow)}</span></div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-label">Active Shift Drawer</span></div>
          <div className="metric-val-wrap">
            <span className="metric-value">
              {activeShift ? formatINR(activeShift.opening_float + activeShift.cash_collected - activeShift.petty_cash_out) : 'Closed'}
            </span>
          </div>
          <div className="metric-footer"><span className="metric-sub">{activeShift?.shift_name || 'No open shift'}</span></div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h3 className="card-title">Guest Folios Ledger ({folios.length})</h3>
          <button className="btn btn-outline btn-sm" onClick={() => onOpenModal('generate-invoice')}><FileText size={13} /> Quick GST Invoice</button>
        </div>
        <div className="table-responsive">
          <table className="data-table">
            <thead><tr><th>Folio #</th><th>Guest</th><th>Room</th><th>Taxable + GST</th><th>Paid</th><th>Balance</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {folios.slice(0, 15).map(f => {
                const gross = f.subtotal + f.gst_total;
                const bal = Math.max(0, gross - f.advance_paid);
                return (
                  <tr key={f.id}>
                    <td><span className="badge-tag">{f.folio_no}</span></td>
                    <td><strong>{f.guest_name}</strong></td>
                    <td>Room {f.room_number}</td>
                    <td>{formatINR(gross)}</td>
                    <td>{formatINR(f.advance_paid)}</td>
                    <td><strong className={bal > 0 ? 'text-amber' : 'text-success'}>{formatINR(bal)}</strong></td>
                    <td><span className={`badge-tag ${f.status === 'Settled' ? 'tag-success' : 'tag-warning'}`}>{f.status}</span></td>
                    <td className="text-right">
                      <button className="btn btn-outline btn-sm" onClick={() => onOpenFolio(f.reservation_id)}>Open Folio</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header"><h3 className="card-title">Cashier Transactions</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Txn ID</th><th>Guest</th><th>Mode</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody>
                {transactions.slice(0, 12).map(tx => (
                  <tr key={tx.id}>
                    <td>{tx.id}</td>
                    <td>{tx.guest_name}</td>
                    <td>{tx.method}</td>
                    <td><strong>{formatINR(tx.amount)}</strong></td>
                    <td><span className="badge-tag tag-success">{tx.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h3 className="card-title">Expense Vouchers</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>ID</th><th>Category</th><th>Vendor</th><th>Mode</th><th>Amount</th></tr></thead>
              <tbody>
                {expenses.map(ex => (
                  <tr key={ex.id}>
                    <td>{ex.id}</td>
                    <td>{ex.category}</td>
                    <td>{ex.vendor}</td>
                    <td>{ex.payment_mode}</td>
                    <td><strong className="text-danger">−{formatINR(ex.amount)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
