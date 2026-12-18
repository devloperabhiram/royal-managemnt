import React, { useEffect, useState, useCallback } from 'react';
import {
  Rocket, Activity, Gauge, BookOpen, Plus, RotateCcw, Code2, Sparkles, CheckCircle2
} from 'lucide-react';
import { api } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

export function DeveloperOpsPage({ initialTab, lockedTab, focusSection }: { initialTab?: string; lockedTab?: boolean; focusSection?: string } = {}) {
  const { hasPlatformPerm } = useAuth();
  const { showToast } = useToast();
  const show = (k: string) => !focusSection || focusSection === k;

  const tabs = [
    { key: 'devops', label: 'Deployments, Sandboxes & Feature Flags', icon: <Rocket size={14} />, perm: 'dev-devops' },
    { key: 'observability', label: 'Logs, Errors & Load Benchmark', icon: <Activity size={14} />, perm: 'dev-observability' },
    { key: 'engines-ui', label: 'UI Engine, JSON Formatter & Compatibility', icon: <Sparkles size={14} />, perm: 'dev-dashboard' },
    { key: 'governance', label: 'Dev Tasks, Runbooks & Recovery', icon: <BookOpen size={14} />, perm: 'dev-devops' },
  ].filter(t => hasPlatformPerm(t.perm, 'view'));

  const [tab, setTab] = useState(initialTab || tabs[0]?.key || 'devops');

  const [overview, setOverview] = useState<{
    system: Record<string, number | string>;
    deployments: Array<Record<string, unknown>>;
    errors: Array<Record<string, unknown>>;
    tasks: Array<Record<string, unknown>>;
    runbooks: Array<Record<string, unknown>>;
    benchmarks: Array<Record<string, unknown>>;
    sandboxes: Array<Record<string, unknown>>;
    flags: Array<Record<string, unknown>>;
  } | null>(null);

  const [logs, setLogs] = useState<{
    auditLogs: Array<Record<string, unknown>>;
    automationLogs: Array<Record<string, unknown>>;
    securityScans: Array<Record<string, unknown>>;
    loginHistory: Array<Record<string, unknown>>;
  } | null>(null);

  // Forms
  const [depVer, setDepVer] = useState('');
  const [depEnv, setDepEnv] = useState('Production');
  const [depStrat, setDepStrat] = useState('Rolling');
  const [sbxName, setSbxName] = useState('');
  const [sbxBranch, setSbxBranch] = useState('preview');

  const [errMsg, setErrMsg] = useState('');
  const [errLayer, setErrLayer] = useState('Backend');
  const [benchUrl, setBenchUrl] = useState('/api/health');
  const [benchRuns, setBenchRuns] = useState('10');
  const [benchRunning, setBenchRunning] = useState(false);

  const [taskTitle, setTaskTitle] = useState('');
  const [taskPrio, setTaskPrio] = useState('High');
  const [rbTitle, setRbTitle] = useState('');
  const [rbContent, setRbContent] = useState('');

  const [rawJson, setRawJson] = useState('{"platform":"Hospitality Cloud PMS","status":"healthy"}');

  const [traces, setTraces] = useState<{
    recentTraces: Array<{ id: string; method: string; path: string; status: number; durationMs: number; at: string }>;
    routeStats: Array<{ route: string; hits: number; errors: number; avgMs: number }>;
  } | null>(null);
  const [engSuite, setEngSuite] = useState<{
    drills: Array<Record<string, unknown>>;
    qaRuns: Array<Record<string, unknown>>;
    costs: Array<Record<string, unknown>>;
  } | null>(null);
  const [costSvc, setCostSvc] = useState('');
  const [costAmt, setCostAmt] = useState('0');
  const [costMetric, setCostMetric] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [ov, lg, tr, es] = await Promise.all([
        api<NonNullable<typeof overview>>('/api/dev/overview'),
        api<NonNullable<typeof logs>>('/api/dev/logs').catch(() => null),
        api<NonNullable<typeof traces>>('/api/dev/traces').catch(() => null),
        api<NonNullable<typeof engSuite>>('/api/dev/engineering-suite').catch(() => null),
      ]);
      setOverview(ov);
      if (lg) setLogs(lg);
      if (tr) setTraces(tr);
      if (es) setEngSuite(es);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load DevOps telemetry', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const runBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    setBenchRunning(true);
    try {
      const res = await api<{ endpoint: string; runs: number; okCount: number; avgMs: number; p95Ms: number }>('/api/dev/benchmark', {
        method: 'POST',
        body: JSON.stringify({ endpoint: benchUrl, runs: Number(benchRuns) }),
      });
      showToast(`${res.endpoint}: avg ${res.avgMs} ms • p95 ${res.p95Ms} ms (${res.okCount}/${res.runs} OK)`, 'success');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Benchmark failed', 'danger');
    } finally {
      setBenchRunning(false);
    }
  };

  const formatJson = () => {
    try {
      setRawJson(JSON.stringify(JSON.parse(rawJson), null, 2));
      showToast('Valid JSON formatted', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid JSON', 'danger');
    }
  };

  const uaInfo = typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown';
  const viewportInfo = typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight} (DPR ${window.devicePixelRatio})` : '—';

  useEffect(() => {
    if (lockedTab && initialTab) {
      if (tab !== initialTab) setTab(initialTab);
      return;
    }
    if (initialTab && tabs.some(t => t.key === initialTab)) setTab(initialTab);
  }, [initialTab, tabs, tab, lockedTab]);

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      {!lockedTab && (
        <>
          <section className="dashboard-header-panel">
            <div className="header-left">
              <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> DevOps, Observability &amp; Governance</span></div>
              <h2 className="welcome-heading">Deployments, Tracing, Load Testing, Runbooks &amp; Engineering Tasks</h2>
              <p className="summary-subtext">Track Blue-Green/Canary releases, sandbox environments, endpoint latency benchmarks, error logs, and sprint tasks.</p>
            </div>
          </section>

          <div className="channel-pills">
            {tabs.map(t => (
              <button key={t.key} className={`btn btn-sm ${tab === t.key ? 'btn-gold' : 'btn-outline'}`} onClick={() => setTab(t.key)}>
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'devops' && (
        <div className="analytics-row">
          {show('deployments') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header"><h3 className="card-title"><Rocket size={15} style={{ display: 'inline', marginRight: 6 }} />Release &amp; Deployment Registry ({overview?.deployments.length || 0})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/deployments', { method: 'POST', body: JSON.stringify({ version: depVer, environment: depEnv, strategy: depStrat }) });
                showToast(`Release ${depVer} logged`, 'success');
                setDepVer('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 120 }} required placeholder="Version (e.g. v2.4.0)" value={depVer} onChange={e => setDepVer(e.target.value)} />
              <select className="form-select" value={depEnv} onChange={e => setDepEnv(e.target.value)}><option>Production</option><option>Staging</option><option>Development</option></select>
              <select className="form-select" value={depStrat} onChange={e => setDepStrat(e.target.value)}><option>Rolling</option><option>Blue-Green</option><option>Canary</option></select>
              <button type="submit" className="btn btn-gold btn-sm"><Plus size={12} /> Log Release</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(overview?.deployments || []).map(d => (
                <div key={String(d.id)} className="hk-task-item">
                  <div><strong>{String(d.version)}</strong> • {String(d.environment)} ({String(d.strategy)})<div className="guest-cell-sub">{String(d.created_at)}</div></div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className={`badge-tag ${d.status === 'Healthy' ? 'tag-success' : 'tag-warning'}`}>{String(d.status)}</span>
                    {d.status === 'Healthy' && (
                      <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/dev/deployments/${d.id}/rollback`, { method: 'PATCH' }); loadAll(); }}>
                        <RotateCcw size={12} /> Rollback
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
          )}

          {show('sandboxes') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header"><h3 className="card-title">Preview Sandbox Environments ({overview?.sandboxes.length || 0})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/sandboxes', { method: 'POST', body: JSON.stringify({ name: sbxName, branch: sbxBranch }) });
                showToast('Sandbox registered', 'success');
                setSbxName('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Sandbox Name *" value={sbxName} onChange={e => setSbxName(e.target.value)} />
              <input className="form-input" style={{ maxWidth: 130 }} placeholder="Branch" value={sbxBranch} onChange={e => setSbxBranch(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Create</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(overview?.sandboxes || []).map(s => (
                <div key={String(s.id)} className="hk-task-item">
                  <span><strong>{String(s.name)}</strong> (<code>{String(s.branch)}</code>)</span>
                  <span className="badge-tag tag-success">{String(s.status)}</span>
                </div>
              ))}
            </div>
          </section>
          )}
        </div>
      )}

      {tab === 'observability' && (
        <div className="analytics-row">
          {(show('benchmarks') || show('errors')) && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            {show('benchmarks') && (
            <>
            <div className="card-header"><h3 className="card-title"><Gauge size={15} style={{ display: 'inline', marginRight: 6 }} />Live Endpoint Load &amp; Latency Benchmark</h3></div>
            <form onSubmit={runBenchmark} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input className="form-input" style={{ flex: 1, minWidth: 160 }} value={benchUrl} onChange={e => setBenchUrl(e.target.value)} />
              <input type="number" className="form-input" style={{ maxWidth: 90 }} min={3} max={30} value={benchRuns} onChange={e => setBenchRuns(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm" disabled={benchRunning}>{benchRunning ? 'Running...' : 'Run Benchmark'}</button>
            </form>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Endpoint</th><th>Runs</th><th>Avg ms</th><th>p95 ms</th><th>Result</th></tr></thead>
                <tbody>
                  {(overview?.benchmarks || []).map(b => (
                    <tr key={String(b.id)}>
                      <td><code>{String(b.endpoint)}</code></td>
                      <td>{String(b.concurrency)}</td>
                      <td>{String(b.avg_ms)} ms</td>
                      <td>{String(b.p95_ms)} ms</td>
                      <td><span className={`badge-tag ${b.status_ok ? 'tag-success' : 'tag-danger'}`}>{b.status_ok ? 'OK' : 'WARN'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
            )}

            {show('errors') && (
            <>
            <h3 className="card-title" style={{ marginTop: 8 }}>Exception &amp; Error Tracker ({overview?.errors.length || 0})</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/errors', { method: 'POST', body: JSON.stringify({ layer: errLayer, message: errMsg }) });
                setErrMsg('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <select className="form-select" value={errLayer} onChange={e => setErrLayer(e.target.value)}><option>Backend</option><option>Frontend</option><option>Database</option><option>Python Engine</option><option>Java Engine</option></select>
              <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="Log exception summary..." value={errMsg} onChange={e => setErrMsg(e.target.value)} />
              <button type="submit" className="btn btn-outline btn-sm">Log Error</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(overview?.errors || []).map(er => (
                <div key={String(er.id)} className="hk-task-item">
                  <div><strong>[{String(er.layer)}]</strong> {String(er.message)}</div>
                  {er.status !== 'Resolved' ? (
                    <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/dev/errors/${er.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Resolved' }) }); loadAll(); }}>
                      <CheckCircle2 size={12} /> Resolve
                    </button>
                  ) : <span className="badge-tag tag-success">Resolved</span>}
                </div>
              ))}
            </div>
            </>
            )}
          </section>
          )}

          {show('traces-logs') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header">
              <h3 className="card-title">Live Request Traces &amp; Cache Control ({traces?.recentTraces.length || 0})</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-outline btn-sm" onClick={async () => {
                  const res = await api<{ clearedTraces: number }>('/api/dev/cache-purge', { method: 'POST' });
                  showToast(`Purged ${res.clearedTraces} runtime cache traces`, 'info');
                  loadAll();
                }}>Purge Cache</button>
                <button className="btn btn-gold btn-sm" onClick={async () => {
                  const res = await api<{ run: { id: string; passed_checks: number; failed_checks: number } }>('/api/dev/run-qa-suite', { method: 'POST' });
                  showToast(`QA Suite ${res.run.id}: ${res.run.passed_checks} passed, ${res.run.failed_checks} failed`, 'success');
                  loadAll();
                }}>Run QA Smoke Suite</button>
              </div>
            </div>
            <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {(traces?.recentTraces || []).slice(0, 15).map(tr => (
                <div key={tr.id} className="hk-task-item">
                  <span><code>{tr.method} {tr.path}</code></span>
                  <span className={`badge-tag ${tr.status < 400 ? 'tag-success' : 'tag-danger'}`}>{tr.status} • {tr.durationMs} ms</span>
                </div>
              ))}
            </div>
            <h3 className="card-title" style={{ marginTop: 6 }}>Unified Runtime &amp; Security Logs ({logs?.auditLogs.length || 0})</h3>
            <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {(logs?.auditLogs || []).slice(0, 20).map(a => (
                <div key={String(a.id)} className="hk-task-item">
                  <div><strong>{String(a.title)}</strong><div className="guest-cell-sub">{String(a.description)} • {String(a.created_at)}</div></div>
                  <span className="badge-tag">{String(a.module)}</span>
                </div>
              ))}
            </div>
          </section>
          )}
        </div>
      )}

      {tab === 'engines-ui' && (
        <div className="analytics-row">
          {show('ui-engine') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header"><h3 className="card-title"><Sparkles size={15} style={{ display: 'inline', marginRight: 6 }} />UI Engine, Animation &amp; Compatibility Telemetry</h3></div>
            <div className="shift-summary-grid">
              <div className="shift-stat-box"><span>Viewport &amp; DPR</span><strong>{viewportInfo}</strong><small>Responsive Breakpoint Engine</small></div>
              <div className="shift-stat-box"><span>Motion / 3D / Glass Engine</span><strong>CSS 3D + Motion + Liquid Blur</strong><small>GPU Hardware Composited</small></div>
              <div className="shift-stat-box"><span>IndexedDB Offline Mirror</span><strong>Active</strong><small>Browser Persistence Cache</small></div>
              <div className="shift-stat-box"><span>Host CPU / RAM</span><strong>{overview?.system.cpuCores ?? '—'} Cores</strong><small>{overview?.system.systemUsedMemMb ?? 0} / {overview?.system.systemTotalMemMb ?? 0} MB</small></div>
            </div>
            <div className="hk-task-item"><div><strong>Client User-Agent</strong><div className="guest-cell-sub">{uaInfo}</div></div></div>
          </section>
          )}

          {show('json-tool') && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header"><h3 className="card-title"><Code2 size={15} style={{ display: 'inline', marginRight: 6 }} />JSON Formatter &amp; Validator Utility</h3></div>
            <textarea className="form-input" rows={8} value={rawJson} onChange={e => setRawJson(e.target.value)} />
            <button className="btn btn-gold btn-sm" onClick={formatJson}>Validate &amp; Pretty-Print JSON</button>
          </section>
          )}
        </div>
      )}

      {tab === 'governance' && (
        <>
        {(show('tasks') || show('runbooks')) && (
        <div className="analytics-row">
          {show('tasks') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header"><h3 className="card-title">Engineering Tasks &amp; Bug Board ({overview?.tasks.length || 0})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/tasks', { method: 'POST', body: JSON.stringify({ title: taskTitle, priority: taskPrio }) });
                setTaskTitle('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="New task / bug title *" value={taskTitle} onChange={e => setTaskTitle(e.target.value)} />
              <select className="form-select" value={taskPrio} onChange={e => setTaskPrio(e.target.value)}><option>High</option><option>Critical</option><option>Medium</option></select>
              <button type="submit" className="btn btn-gold btn-sm">Add Task</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(overview?.tasks || []).map(t => (
                <div key={String(t.id)} className="hk-task-item">
                  <span><strong>{String(t.title)}</strong> ({String(t.priority)})</span>
                  {t.status !== 'Done' ? (
                    <button className="btn btn-outline btn-sm" onClick={async () => { await api(`/api/dev/tasks/${t.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Done' }) }); loadAll(); }}>Complete</button>
                  ) : <span className="badge-tag tag-success">Done</span>}
                </div>
              ))}
            </div>
          </section>
          )}

          {show('runbooks') && (
          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header"><h3 className="card-title"><BookOpen size={15} style={{ display: 'inline', marginRight: 6 }} />Technical Knowledge Base &amp; Runbooks ({overview?.runbooks.length || 0})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/runbooks', { method: 'POST', body: JSON.stringify({ title: rbTitle, content: rbContent }) });
                setRbTitle(''); setRbContent('');
                loadAll();
              }}
              style={{ display: 'grid', gap: 8 }}
            >
              <input className="form-input" required placeholder="Runbook Title *" value={rbTitle} onChange={e => setRbTitle(e.target.value)} />
              <textarea className="form-input" rows={2} required placeholder="SOP / Recovery procedure..." value={rbContent} onChange={e => setRbContent(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Save Runbook</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(overview?.runbooks || []).map(r => (
                <div key={String(r.id)} className="hk-task-item" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                  <strong>{String(r.title)}</strong>
                  <span style={{ fontSize: '0.76rem', opacity: 0.8 }}>{String(r.content)}</span>
                </div>
              ))}
            </div>
          </section>
          )}
        </div>
        )}

        {(show('recovery') || show('costs')) && (
        <div className="analytics-row" style={{ marginTop: 18 }}>
          {show('recovery') && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header">
              <h3 className="card-title">Backup Integrity, RTO/RPO Recovery Drills &amp; QA History</h3>
              <button className="btn btn-gold btn-sm" onClick={async () => {
                const res = await api<{ drill: { id: string; integrity_status: string; sha256_prefix: string } }>('/api/dev/recovery-drill', { method: 'POST' });
                showToast(`Recovery Drill ${res.drill.id}: ${res.drill.integrity_status} (${res.drill.sha256_prefix})`, 'success');
                loadAll();
              }}>Run Integrity &amp; RTO Drill</button>
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {(engSuite?.drills || []).map(d => (
                <div key={String(d.id)} className="hk-task-item">
                  <span><strong>{String(d.id)}</strong> • SHA <code>{String(d.sha256_prefix)}</code> • RTO {String(d.rto_seconds)}s</span>
                  <span className="badge-tag tag-success">{String(d.integrity_status)}</span>
                </div>
              ))}
              {(engSuite?.qaRuns || []).map(q => (
                <div key={String(q.id)} className="hk-task-item">
                  <span><strong>{String(q.id)}</strong> • {String(q.suite_name)}</span>
                  <span className="badge-tag tag-info">{String(q.passed_checks)} passed / {String(q.failed_checks)} failed</span>
                </div>
              ))}
            </div>
          </section>
          )}

          {show('costs') && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header"><h3 className="card-title">Infrastructure Cost &amp; Resource Metering</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/costs', { method: 'POST', body: JSON.stringify({ service_name: costSvc, monthly_estimate_inr: Number(costAmt), usage_metric: costMetric }) });
                setCostSvc(''); setCostMetric('');
                loadAll();
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Service (e.g. Firebase/Resend)" value={costSvc} onChange={e => setCostSvc(e.target.value)} />
              <input type="number" className="form-input" style={{ maxWidth: 95 }} placeholder="₹/mo" value={costAmt} onChange={e => setCostAmt(e.target.value)} />
              <input className="form-input" style={{ flex: 1, minWidth: 120 }} placeholder="Usage metric" value={costMetric} onChange={e => setCostMetric(e.target.value)} />
              <button type="submit" className="btn btn-outline btn-sm">Add Entry</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {(engSuite?.costs || []).map(c => (
                <div key={String(c.id)} className="hk-task-item"><span><strong>{String(c.service_name)}</strong> ({String(c.usage_metric || 'Free Tier')})</span><span>₹{String(c.monthly_estimate_inr)}/mo</span></div>
              ))}
            </div>
          </section>
          )}
        </div>
        )}
        </>
      )}
    </div>
  );
}
