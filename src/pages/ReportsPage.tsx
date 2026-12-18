import React, { useEffect, useState, useCallback } from 'react';
import { BarChart3, Download, Printer } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';

interface ReportSummary {
  categoryStats: Record<string, { total: number; occupied: number; revenuePotential: number }>;
  revenueByMethod: Array<{ method: string; total: number; count: number }>;
  expensesByCategory: Array<{ category: string; total: number; count: number }>;
  gstSummary: Array<{ gst_rate: number; taxable_value: number; tax_collected: number }>;
  bookingSources: Array<{ source: string; bookings: number; gross_value: number }>;
}

export function ReportsPage() {
  const { showToast } = useToast();
  const [report, setReport] = useState<ReportSummary | null>(null);

  const loadReport = useCallback(async () => {
    try {
      const data = await api<ReportSummary>('/api/admin/reports/summary');
      setReport(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load reports', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadReport(); }, [loadReport]);

  if (!report) return <div className="card" style={{ padding: 32 }}>Generating analytics...</div>;

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Business Reports &amp; GST Tax Register</h2>
          <p className="summary-subtext">Live yield by room category, collection modes, expense breakdown, and Indian GST slab liability.</p>
        </div>
        <div className="header-right no-print">
          <button className="btn btn-outline" onClick={() => window.print()}><Printer size={14} /> Print Report</button>
          <a className="btn btn-gold" href="/api/admin/reports/export/transactions.csv">
            <Download size={14} /> Export Ledger CSV
          </a>
        </div>
      </section>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header"><h3 className="card-title"><BarChart3 size={16} style={{ display: 'inline', marginRight: 6 }} />Room Category Yield</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Category</th><th>Occupied / Total</th><th>Occ %</th><th>Nightly Realized</th></tr></thead>
              <tbody>
                {Object.entries(report.categoryStats).map(([cat, st]) => (
                  <tr key={cat}>
                    <td><strong>{cat}</strong></td>
                    <td>{st.occupied} / {st.total}</td>
                    <td><span className="badge-tag">{Math.round((st.occupied / Math.max(1, st.total)) * 100)}%</span></td>
                    <td><strong>{formatINR(st.revenuePotential)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h3 className="card-title">GST Tax Liability Breakdown</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>GST Slab</th><th>Taxable Value</th><th>CGST + SGST Collected</th></tr></thead>
              <tbody>
                {report.gstSummary.map(g => (
                  <tr key={g.gst_rate}>
                    <td><span className="badge-tag">{g.gst_rate}% GST</span></td>
                    <td>{formatINR(g.taxable_value)}</td>
                    <td><strong>{formatINR(g.tax_collected)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header"><h3 className="card-title">Collections by Payment Mode</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Mode</th><th>Transactions</th><th>Total Settled</th></tr></thead>
              <tbody>
                {report.revenueByMethod.map(r => (
                  <tr key={r.method}><td><strong>{r.method}</strong></td><td>{r.count}</td><td>{formatINR(r.total)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h3 className="card-title">Expenses &amp; Booking Channel Value</h3></div>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>Channel / Source</th><th>Bookings</th><th>Gross Stay Value</th></tr></thead>
              <tbody>
                {report.bookingSources.map(s => (
                  <tr key={s.source}><td><strong>{s.source}</strong></td><td>{s.bookings}</td><td>{formatINR(s.gross_value)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
