import React, { useEffect, useState, useCallback } from 'react';
import { motion } from 'motion/react';
import { Cpu, Database, RefreshCw, FileJson, Trash2, Terminal, Layers } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import { getIndexedDbStats, clearIndexedDbCache, syncSnapshotToIndexedDb } from '../db/indexedDb.ts';

interface EngineTelemetry {
  nodeRuntime: string;
  python: {
    available: boolean;
    runtime?: string;
    error?: string;
    data?: {
      health: { ok: boolean; python: string; numpy?: string | null; pandas?: string | null };
      yield: {
        modelType: string;
        recommendations: Array<{
          category: string;
          occupancyPct: number;
          baseTariff: number;
          recommendedTariff: number;
          multiplier: number;
          signal: string;
        }>;
      };
      forecast: {
        sellableKeys: number;
        forecast: Array<{
          date: string;
          dayName: string;
          confirmedOccupied: number;
          projectedOccupancyPct: number;
          projectedRevenue: number;
        }>;
      };
      audit: {
        alertCount: number;
        alerts: Array<{ severity: string; domain: string; message: string }>;
      };
    };
  };
  cpp: {
    compiled: boolean;
    cppSource: string;
    cSource: string;
    cppOutput: {
      engine: string;
      executionMicros: number;
      bitmaskBenchChecks: number;
      bitmaskCollisionsDetected: number;
      occupancyPct: number;
      projectedRevPAR: number;
      gstCalculation: { baseAmount: number; roomGstRate: number; cgst: number; sgst: number; grandTotal: number };
    } | null;
    cOutput: {
      engine: string;
      dynamicRate: number;
      gst: number;
      total: number;
      checksum: string;
    } | null;
  };
  java: {
    compiled: boolean;
    runtime?: string;
    sourceDir?: string;
    note?: string;
    hub?: {
      hub: string;
      javaVersion: string;
      registeredModules: number;
      modules: Array<{ key: string; title: string; ownerDept: string; status: string }>;
    };
    handler?: {
      handler: string;
      platform: string;
      propertyCode: string;
      javaRuntime: string;
    };
  };
}

export function EngineHubPage() {
  const { showToast } = useToast();
  const [telemetry, setTelemetry] = useState<EngineTelemetry | null>(null);
  const [idbStats, setIdbStats] = useState<{ dbName: string; rooms: number; reservations: number; transactions: number; lastSync: string | null } | null>(null);
  const [calcRate, setCalcRate] = useState('8500');
  const [calcNights, setCalcNights] = useState('3');
  const [calcFb, setCalcFb] = useState('3200');
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [eng, idb] = await Promise.all([
        api<EngineTelemetry>(`/api/engines/status?rate=${calcRate}&nights=${calcNights}&fb=${calcFb}`),
        getIndexedDbStats(),
      ]);
      setTelemetry(eng);
      setIdbStats(idb);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to query engines', 'danger');
    } finally {
      setLoading(false);
    }
  }, [calcRate, calcNights, calcFb, showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const forceIdbSync = async () => {
    const snap = await api<{ rooms: unknown[]; reservations: unknown[]; transactions: unknown[] }>('/api/engines/snapshot.json');
    const res = await syncSnapshotToIndexedDb(snap);
    setIdbStats(await getIndexedDbStats());
    showToast(`IndexedDB synced: ${res.rooms} rooms, ${res.reservations} bookings`, 'success');
  };

  const clearIdb = async () => {
    await clearIndexedDbCache();
    setIdbStats(await getIndexedDbStats());
    showToast('IndexedDB cache cleared', 'info');
  };

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <motion.section
        className="dashboard-header-panel"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
      >
        <div className="header-left">
          <div className="greeting-row">
            <span className="greeting-pill"><span className="live-pulse" /> React 19 • Vite 8 • Native Polyglot Stack</span>
            <span className="hotel-branch-tag">Zero 3rd-Party Model URLs</span>
          </div>
          <h2 className="welcome-heading">Python (Pandas/NumPy), Java, C/C++, IndexedDB &amp; JSON Hub</h2>
          <p className="summary-subtext">
            Inspect live self-coded backend engines, browser IndexedDB offline mirror, and download raw JSON system snapshots.
          </p>
        </div>
        <div className="header-right">
          <a className="btn btn-outline" href="/api/engines/snapshot.json" target="_blank" rel="noreferrer">
            <FileJson size={14} /> View JSON Snapshot
          </a>
          <button className="btn btn-gold" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'spin-anim' : ''} /> <span>Re-Run All Engines</span>
          </button>
        </div>
      </motion.section>

      {/* Engine Status Cards */}
      <section className="metrics-grid">
        <div className="metric-card card-accent-green">
          <div className="metric-top">
            <span className="metric-label">Node.js + Express + SQLite</span>
            <Terminal size={18} />
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-success">{telemetry?.nodeRuntime || '...'}</span>
            <span className="metric-unit">Primary API</span>
          </div>
          <div className="metric-footer"><span className="badge-tag tag-success">Running Live</span></div>
        </div>

        <div className="metric-card card-accent-blue">
          <div className="metric-top">
            <span className="metric-label">Python + Pandas + NumPy</span>
            <Cpu size={18} />
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value">{telemetry?.python.available ? `v${telemetry.python.data?.health.python}` : 'Offline'}</span>
            <span className="metric-unit">
              {telemetry?.python.data?.health.pandas ? `Pandas ${telemetry.python.data.health.pandas} • NumPy ${telemetry.python.data.health.numpy}` : 'Yield & Forecast'}
            </span>
          </div>
          <div className="metric-footer">
            <span className={`badge-tag ${telemetry?.python.available ? 'tag-success' : 'tag-danger'}`}>
              {telemetry?.python.available ? 'Self-Coded Active' : 'Check Python'}
            </span>
          </div>
        </div>

        <div className="metric-card card-accent-amber">
          <div className="metric-top">
            <span className="metric-label">Java Module Hub</span>
            <Layers size={18} />
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value">{telemetry?.java.compiled ? `JDK ${telemetry.java.hub?.javaVersion}` : 'Source Ready'}</span>
            <span className="metric-unit">{telemetry?.java.compiled ? `${telemetry.java.hub?.registeredModules} Modules` : 'Java 21 Hub'}</span>
          </div>
          <div className="metric-footer">
            <span className={`badge-tag ${telemetry?.java.compiled ? 'tag-success' : 'tag-warning'}`}>
              {telemetry?.java.compiled ? 'Bytecode Verified' : 'Needs JDK javac'}
            </span>
          </div>
        </div>

        <div className="metric-card card-gold-highlight">
          <div className="metric-top">
            <span className="metric-label">C / C++17 Native Kernel</span>
            <Cpu size={18} />
          </div>
          <div className="metric-val-wrap">
            <span className="metric-value text-gold">
              {telemetry?.cpp.compiled && telemetry.cpp.cppOutput ? `${telemetry.cpp.cppOutput.executionMicros} µs` : 'Source Ready'}
            </span>
            <span className="metric-unit">10k Bitmask Checks</span>
          </div>
          <div className="metric-footer">
            <span className={`badge-tag ${telemetry?.cpp.compiled ? 'tag-success' : 'tag-warning'}`}>
              {telemetry?.cpp.compiled ? 'Native .EXE Live' : 'Needs g++'}
            </span>
          </div>
        </div>
      </section>

      {/* Python Yield & Forecast */}
      {telemetry?.python.available && telemetry.python.data && (
        <div className="analytics-row">
          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Python 3.13 — Self-Coded Dynamic Yield Model</h3>
                <p className="card-subtitle">{telemetry.python.data.yield.modelType} reading live SQLite</p>
              </div>
              <span className="badge-tag tag-success">Python Live</span>
            </div>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Category</th><th>Occ %</th><th>Base Tariff</th><th>AI Recommended</th><th>Signal</th></tr></thead>
                <tbody>
                  {telemetry.python.data.yield.recommendations.map(r => (
                    <tr key={r.category}>
                      <td><strong>{r.category}</strong></td>
                      <td>{r.occupancyPct}%</td>
                      <td>{formatINR(r.baseTariff)}</td>
                      <td><strong>{formatINR(r.recommendedTariff)}</strong> ({r.multiplier}×)</td>
                      <td>
                        <span className={`badge-tag ${r.signal === 'SURGE_INCREASE' ? 'tag-warning' : 'tag-success'}`}>{r.signal}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Python 7-Day Forecast &amp; Anomaly Auditor</h3>
                <p className="card-subtitle">{telemetry.python.data.audit.alertCount} live property alerts detected</p>
              </div>
            </div>
            <div className="table-responsive" style={{ marginBottom: 12 }}>
              <table className="data-table">
                <thead><tr><th>Date</th><th>Confirmed</th><th>Proj. Occ</th><th>Proj. Revenue</th></tr></thead>
                <tbody>
                  {telemetry.python.data.forecast.forecast.map(f => (
                    <tr key={f.date}>
                      <td><strong>{f.date}</strong> ({f.dayName})</td>
                      <td>{f.confirmedOccupied} keys</td>
                      <td>{f.projectedOccupancyPct}%</td>
                      <td><strong>{formatINR(f.projectedRevenue)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {telemetry.python.data.audit.alerts.slice(0, 4).map((a, idx) => (
                <div key={idx} className="hk-task-item">
                  <span><strong>[{a.domain}]</strong> {a.message}</span>
                  <span className={`badge-tag ${a.severity === 'HIGH' ? 'tag-danger' : 'tag-warning'}`}>{a.severity}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* C/C++ + Java + IndexedDB Row */}
      <div className="analytics-row">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">C / C++17 Native Benchmark &amp; GST Kernel</h3>
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <input type="number" className="form-input" style={{ width: 110 }} value={calcRate} onChange={e => setCalcRate(e.target.value)} placeholder="Rate ₹" />
            <input type="number" className="form-input" style={{ width: 80 }} value={calcNights} onChange={e => setCalcNights(e.target.value)} placeholder="Nights" />
            <input type="number" className="form-input" style={{ width: 110 }} value={calcFb} onChange={e => setCalcFb(e.target.value)} placeholder="F&B ₹" />
            <button className="btn btn-gold btn-sm" onClick={loadAll}>Run C++ Kernel</button>
          </div>
          {telemetry?.cpp.compiled && telemetry.cpp.cppOutput ? (
            <div className="invoice-calc-summary">
              <div className="inv-summary-row"><span>Engine:</span> <strong>{telemetry.cpp.cppOutput.engine}</strong></div>
              <div className="inv-summary-row"><span>10,000 Bitmask Checks:</span> <strong>{telemetry.cpp.cppOutput.executionMicros} µs ({telemetry.cpp.cppOutput.bitmaskCollisionsDetected} collisions)</strong></div>
              <div className="inv-summary-row"><span>CGST + SGST ({telemetry.cpp.cppOutput.gstCalculation.roomGstRate}%):</span> <strong>{formatINR(telemetry.cpp.cppOutput.gstCalculation.cgst + telemetry.cpp.cppOutput.gstCalculation.sgst)}</strong></div>
              <div className="inv-summary-row total-highlight"><span>Native C++ Grand Total:</span> <strong>{formatINR(telemetry.cpp.cppOutput.gstCalculation.grandTotal)}</strong></div>
              {telemetry.cpp.cOutput && (
                <div className="inv-summary-row"><span>C99 Checksum Kernel:</span> <code>{telemetry.cpp.cOutput.checksum}</code></div>
              )}
            </div>
          ) : (
            <div className="invoice-calc-summary">
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                C++17 &amp; C99 source kernels are ready at <code>{telemetry?.cpp.cppSource}</code> and <code>{telemetry?.cpp.cSource}</code>.
              </p>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title"><Database size={16} style={{ display: 'inline', marginRight: 6 }} />Browser IndexedDB Offline Mirror</h3>
          </div>
          <div className="invoice-calc-summary" style={{ marginBottom: 12 }}>
            <div className="inv-summary-row"><span>Database Name:</span> <strong>{idbStats?.dbName || 'GrandRoyalePMS_IDB'}</strong></div>
            <div className="inv-summary-row"><span>Cached Rooms:</span> <strong>{idbStats?.rooms ?? 0}</strong></div>
            <div className="inv-summary-row"><span>Cached Reservations:</span> <strong>{idbStats?.reservations ?? 0}</strong></div>
            <div className="inv-summary-row"><span>Cached Transactions:</span> <strong>{idbStats?.transactions ?? 0}</strong></div>
            <div className="inv-summary-row"><span>Last Synced:</span> <strong>{idbStats?.lastSync || 'Not synced yet'}</strong></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-gold btn-sm" onClick={forceIdbSync}><RefreshCw size={13} /> Sync SQLite → IndexedDB</button>
            <button className="btn btn-outline btn-sm" onClick={clearIdb}><Trash2 size={13} /> Clear IndexedDB</button>
          </div>

          {telemetry?.java.compiled && telemetry.java.hub && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, marginBottom: 6 }}>
                Java Platform Web App Hub ({telemetry.java.hub.registeredModules} Registered Modules)
              </div>
              <div className="channel-pills">
                {telemetry.java.hub.modules.map(m => (
                  <span key={m.key} className="chan-pill">{m.title}: <strong>{m.status}</strong></span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
