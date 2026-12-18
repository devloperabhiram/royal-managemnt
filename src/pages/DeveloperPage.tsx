import React, { useEffect, useState, useCallback } from 'react';
import {
  ShieldAlert, Terminal, RefreshCw, Upload, Webhook, Download, Play,
  CheckCircle2, XCircle, Database, FolderCode, Package, KeyRound
} from 'lucide-react';
import { api } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

interface Diagnostics {
  runtime: { nodeVersion: string; platform: string; uptimeSec: number; memoryMb: number };
  counts: { hotelCount: number; userCount: number };
  integrations: {
    firebaseClientConfigured: boolean;
    firebaseAdminConfigured: boolean;
    firebaseRtdbConfigured: boolean;
    firebaseMeasurementConfigured: boolean;
    firestoreDatabaseId: string;
    supabaseStorageConfigured: boolean;
    resendEmailConfigured: boolean;
    n8nWebhookConfigured: boolean;
    geminiKeyConfigured: boolean;
  };
  recentScans: Array<{ id: number; engine: string; antivirus_status: string; files_scanned: number; threats_count: number; bugs_count: number; triggered_by: string; created_at: string }>;
}

interface DevOverview {
  system: {
    nodeVersion: string; platform: string; cpuModel: string; cpuCores: number;
    loadAvg1m: number; processMemoryMb: number; systemUsedMemMb: number; systemTotalMemMb: number;
    uptimeSec: number; sqliteDbSizeKb: number; tableCount: number;
  };
}

interface N8nRule { id: number; event_name: string; title: string; description: string; action_type: string; enabled: number }
interface N8nLog { id: number; event_name: string; direction: string; target_url: string; status_code: number; success: number; duration_ms: number; created_at: string }
interface N8nOverview { configured: boolean; mode: string; outboundTarget: string; inboundEndpoint: string; hmacEnabled: boolean; rules: N8nRule[]; logs: N8nLog[] }
interface ScanReport {
  overallStatus: string;
  pythonScan: { antivirusStatus: string; filesScanned?: number; bugCount?: number; bugFindings?: Array<{ rule: string; severity: string; file: string; line: number }> };
  javaScan: { antivirusStatus: string; filesScanned?: number; threatHits?: number; rulesDigestPrefix?: string; findings?: Array<{ rule: string; severity: string; file: string }> };
}

export function DeveloperPage({ initialTab, lockedTab, focusSection }: { initialTab?: string; lockedTab?: boolean; focusSection?: string } = {}) {
  const { hasPlatformPerm } = useAuth();
  const { showToast } = useToast();
  const show = (k: string) => !focusSection || focusSection === k;

  const tabs = [
    { key: 'health', label: 'System Health & Security', icon: <ShieldAlert size={14} />, perm: 'dev-dashboard' },
    { key: 'code', label: 'Source Explorer & Packages', icon: <FolderCode size={14} />, perm: 'dev-code' },
    { key: 'api', label: 'API Console, JWT & n8n', icon: <Webhook size={14} />, perm: 'dev-api' },
    { key: 'database', label: 'Database & Rules Inspector', icon: <Database size={14} />, perm: 'dev-database' },
  ].filter(t => hasPlatformPerm(t.perm, 'view'));

  const [tab, setTab] = useState(initialTab || tabs[0]?.key || 'health');
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [devInfo, setDevInfo] = useState<DevOverview | null>(null);
  const [n8n, setN8n] = useState<N8nOverview | null>(null);
  const [selectedEvent, setSelectedEvent] = useState('platform.diagnostic_ping');
  const [triggeringN8n, setTriggeringN8n] = useState(false);
  const [scanResult, setScanResult] = useState<ScanReport | null>(null);
  const [scanning, setScanning] = useState(false);

  // Source Explorer & Packages
  const [files, setFiles] = useState<Array<{ path: string; type: 'dir' | 'file'; size?: number }>>([]);
  const [selectedFile, setSelectedFile] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [packages, setPackages] = useState<{ name: string; version: string; dependencies: Record<string, string>; devDependencies: Record<string, string> } | null>(null);

  // Database Inspector & Read-Only Query
  const [tables, setTables] = useState<Array<{ name: string; rowCount: number; sql: string }>>([]);
  const [sqlInput, setSqlInput] = useState('SELECT id, email, role, status FROM users LIMIT 10');
  const [queryOut, setQueryOut] = useState<{ rows: Array<Record<string, unknown>>; durationMs: number } | null>(null);

  // API Tester & JWT Decoder
  const [apiMethod, setApiMethod] = useState('GET');
  const [apiPath, setApiPath] = useState('/api/health');
  const [apiBody, setApiBody] = useState('{}');
  const [apiResponse, setApiResponse] = useState('');
  const [jwtInput, setJwtInput] = useState('');
  const [jwtDecoded, setJwtDecoded] = useState('');

  // Cloud Probe, SBOM/Secrets, Gateway Rules
  const [probeRes, setProbeRes] = useState<Array<{ service: string; ok: boolean; latencyMs: number; detail: string }> | null>(null);
  const [sbomData, setSbomData] = useState<{ license: string; components: Array<{ name: string; version: string; scope: string }>; secrets: Array<Record<string, unknown>> } | null>(null);
  const [secName, setSecName] = useState('');
  const [secProv, setSecProv] = useState('Environment Vault');
  const [gatewayRules, setGatewayRules] = useState<Array<Record<string, unknown>>>([]);
  const [gwType, setGwType] = useState('RATE_LIMIT');
  const [gwPat, setGwPat] = useState('');
  const [gwRpm, setGwRpm] = useState('120');

  const loadDiag = useCallback(async () => {
    try {
      const [data, n8nData, ov] = await Promise.all([
        api<Diagnostics>('/api/saas/developer/diagnostics'),
        api<N8nOverview>('/api/n8n/overview').catch(() => null),
        api<DevOverview>('/api/dev/overview').catch(() => null),
      ]);
      setDiag(data);
      if (n8nData) setN8n(n8nData);
      if (ov) setDevInfo(ov);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load diagnostics', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadDiag(); }, [loadDiag]);

  useEffect(() => {
    if (tab === 'code' && files.length === 0) {
      Promise.all([
        api<{ files: typeof files }>('/api/dev/source-tree').then(r => setFiles(r.files)).catch(() => {}),
        api<NonNullable<typeof packages>>('/api/dev/packages').then(setPackages).catch(() => {}),
        api<NonNullable<typeof sbomData>>('/api/dev/sbom').then(setSbomData).catch(() => {}),
      ]);
    }
    if (tab === 'api') {
      api<{ gatewayRules: Array<Record<string, unknown>> }>('/api/dev/traces').then(r => setGatewayRules(r.gatewayRules || [])).catch(() => {});
    }
    if (tab === 'database' && tables.length === 0) {
      api<{ tables: typeof tables }>('/api/dev/db-inspector').then(r => setTables(r.tables)).catch(() => {});
    }
  }, [tab, files.length, tables.length]);

  const openSourceFile = async (p: string) => {
    try {
      const res = await api<{ path: string; content: string }>(`/api/dev/file-content?path=${encodeURIComponent(p)}`);
      setSelectedFile(res.path);
      setFileContent(res.content);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cannot read file', 'danger');
    }
  };

  const runSecurityScan = async () => {
    setScanning(true);
    try {
      const res = await api<ScanReport>('/api/saas/developer/security-scan', { method: 'POST' });
      setScanResult(res);
      showToast(`Antivirus & Bug Scan complete: ${res.overallStatus}`, res.overallStatus === 'CLEAN' ? 'success' : 'danger');
      loadDiag();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Security scan failed', 'danger');
    } finally {
      setScanning(false);
    }
  };

  const pingN8n = async () => {
    setTriggeringN8n(true);
    try {
      const res = await api<{ triggered: boolean; mode?: string; statusCode?: number; reason?: string }>('/api/n8n/trigger', {
        method: 'POST',
        body: JSON.stringify({ event: selectedEvent, payload: { source: 'DeveloperConsole', timestamp: new Date().toISOString() } }),
      });
      showToast(
        res.triggered ? `n8n "${selectedEvent}" succeeded (${res.mode || 'ok'} • HTTP ${res.statusCode || 200})` : `n8n status: ${res.reason || 'completed locally'}`,
        res.triggered ? 'success' : 'info'
      );
      await loadDiag();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'n8n trigger failed', 'danger');
    } finally {
      setTriggeringN8n(false);
    }
  };

  const toggleRule = async (rule: N8nRule) => {
    await api(`/api/n8n/rules/${rule.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !rule.enabled }) });
    showToast(`Automation "${rule.title}" ${!rule.enabled ? 'enabled' : 'paused'}`, 'info');
    loadDiag();
  };

  const downloadWorkflowJson = async () => {
    const res = await fetch('/api/n8n/workflow.json', { credentials: 'include' });
    if (!res.ok) { showToast('Workflow download failed', 'danger'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pms-saas-automation-n8n.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const runApiConsoleTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiPath.startsWith('/api/')) {
      showToast('Endpoint must start with /api/', 'danger');
      return;
    }
    try {
      const t0 = performance.now();
      const res = await fetch(apiPath, {
        method: apiMethod,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...(apiMethod !== 'GET' ? { body: apiBody } : {}),
      });
      const text = await res.text();
      const ms = Math.round(performance.now() - t0);
      setApiResponse(`HTTP ${res.status} (${ms} ms)\n\n${text}`);
    } catch (err) {
      setApiResponse(String(err));
    }
  };

  const handleUploadSample = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result || '').split(',')[1] || '';
      const out = await api<{ uploaded: boolean; path?: string; error?: string }>('/api/saas/storage/upload', {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, contentType: file.type, base64Content: b64, folder: 'dev-tests' }),
      });
      showToast(out.uploaded ? `Uploaded to storage: ${out.path}` : out.error || 'Storage not configured', out.uploaded ? 'success' : 'info');
    };
    reader.readAsDataURL(file);
  };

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
              <div className="greeting-row"><span className="greeting-pill"><span className="live-pulse" /> Developer &amp; Security Operations</span></div>
              <h2 className="welcome-heading">Engineering Console, Source, API, Database &amp; Antivirus</h2>
              <p className="summary-subtext">
                Monitor Node/Python/Java/C++ engines, browse architecture &amp; rules, run REST API &amp; SQL checks, and manage n8n automations.
              </p>
            </div>
            <div className="header-right">
              <button className="btn btn-outline btn-sm" onClick={loadDiag}><RefreshCw size={14} /> Refresh</button>
              <button className="btn btn-gold btn-sm" onClick={runSecurityScan} disabled={scanning}>
                <ShieldAlert size={14} /> <span>{scanning ? 'Scanning...' : 'Run Java+Python Antivirus'}</span>
              </button>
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

      {tab === 'health' && (
        <>
          {show('health') && diag && (
            <section className="metrics-grid">
              <div className="metric-card card-accent-green">
                <div className="metric-top"><span className="metric-label">Node &amp; Process RAM</span><Terminal size={18} /></div>
                <div className="metric-val-wrap"><span className="metric-value text-success">{diag.runtime.nodeVersion}</span></div>
                <div className="metric-footer"><span className="metric-sub">RSS {diag.runtime.memoryMb} MB • Up {diag.runtime.uptimeSec}s</span></div>
              </div>
              <div className="metric-card card-accent-blue">
                <div className="metric-top"><span className="metric-label">CPU &amp; SQLite Engine</span></div>
                <div className="metric-val-wrap"><span className="metric-value">{devInfo?.system.cpuCores ?? '—'}</span><span className="metric-unit">Cores • {devInfo?.system.sqliteDbSizeKb ?? 0} KB</span></div>
                <div className="metric-footer"><span className="metric-sub">{devInfo?.system.tableCount ?? 0} Tables • Tenants {diag.counts.hotelCount}</span></div>
              </div>
              <div className="metric-card">
                <div className="metric-top"><span className="metric-label">Latest Antivirus Status</span></div>
                <div className="metric-val-wrap"><span className="metric-value text-success">{diag.recentScans[0]?.antivirus_status || 'READY'}</span></div>
                <div className="metric-footer"><span className="metric-sub">Files {diag.recentScans[0]?.files_scanned ?? 0} • Bugs {diag.recentScans[0]?.bugs_count ?? 0}</span></div>
              </div>
            </section>
          )}

          {show('cloud-probe') && diag && (
            <section className="card">
              <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h3 className="card-title">Connected Infrastructure &amp; Environment Services</h3>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer' }}>
                    <Upload size={13} /> Test Supabase Upload
                    <input type="file" style={{ display: 'none' }} onChange={handleUploadSample} />
                  </label>
                  <button className="btn btn-gold btn-sm" onClick={async () => {
                    const out = await api<{ checks: NonNullable<typeof probeRes> }>('/api/dev/cloud-probe', { method: 'POST' });
                    setProbeRes(out.checks);
                    showToast('Live infrastructure connectivity probe completed', 'success');
                  }}>Run Cloud &amp; DB Probe</button>
                </div>
              </div>
              <div className="channel-pills">
                {[
                  { label: 'React 19 + Vite 8 + Tailwind v4', ok: true },
                  { label: 'Express + Node.js SQLite WAL', ok: true },
                  { label: 'Python (NumPy & Pandas)', ok: true },
                  { label: 'Java 21 & C++17 Native Engines', ok: true },
                  { label: 'Firebase Client Auth', ok: diag.integrations.firebaseClientConfigured },
                  { label: 'Firebase Admin & Firestore', ok: diag.integrations.firebaseAdminConfigured },
                  { label: 'Firebase Realtime DB', ok: diag.integrations.firebaseRtdbConfigured },
                  { label: 'Firebase Measurement ID', ok: diag.integrations.firebaseMeasurementConfigured },
                  { label: 'Supabase Storage', ok: diag.integrations.supabaseStorageConfigured },
                  { label: 'Resend Email (3000/mo)', ok: diag.integrations.resendEmailConfigured },
                  { label: 'n8n Webhook Runner', ok: diag.integrations.n8nWebhookConfigured },
                  { label: 'Gemini API', ok: diag.integrations.geminiKeyConfigured },
                ].map(item => (
                  <span key={item.label} className={`badge-tag ${item.ok ? 'tag-success' : 'tag-warning'}`} style={{ padding: '6px 12px' }}>
                    {item.label}: {item.ok ? 'Active' : 'Pending Key'}
                  </span>
                ))}
              </div>
              {probeRes && (
                <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
                  {probeRes.map(p => (
                    <div key={p.service} className="hk-task-item">
                      <span><strong>{p.service}</strong> — {p.detail}</span>
                      <span className={`badge-tag ${p.ok ? 'tag-success' : 'tag-warning'}`}>{p.ok ? `OK (${p.latencyMs} ms)` : 'Pending'}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {show('antivirus') && (
            <section className="card" style={{ display: 'grid', gap: 14 }}>
              <div className="card-header">
                <h3 className="card-title">Java + Python Antivirus &amp; Static Security Scanner</h3>
                <button className="btn btn-gold btn-sm" onClick={runSecurityScan} disabled={scanning}>
                  <ShieldAlert size={14} /> <span>{scanning ? 'Scanning...' : 'Run Security Scan'}</span>
                </button>
              </div>
              {diag && (
                <p style={{ fontSize: '0.82rem', margin: 0 }}>
                  Latest DB Scan Status: <strong>{diag.recentScans[0]?.antivirus_status || 'READY'}</strong> • Files: <strong>{diag.recentScans[0]?.files_scanned ?? 0}</strong> • Findings: <strong>{diag.recentScans[0]?.bugs_count ?? 0}</strong>
                </p>
              )}
              {scanResult && (
                <div className="analytics-row">
                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Python Antivirus &amp; AST Bug Scanner</h3>
                      <span className={`badge-tag ${scanResult.pythonScan.antivirusStatus === 'CLEAN' ? 'tag-success' : 'tag-danger'}`}>{scanResult.pythonScan.antivirusStatus}</span>
                    </div>
                    <p style={{ fontSize: '0.82rem' }}>Scanned <strong>{scanResult.pythonScan.filesScanned || 0}</strong> files • Alerts: <strong>{scanResult.pythonScan.bugCount || 0}</strong></p>
                  </section>
                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Java SHA-256 Integrity &amp; Bug Finder</h3>
                      <span className={`badge-tag ${scanResult.javaScan.antivirusStatus === 'CLEAN' ? 'tag-success' : 'tag-danger'}`}>{scanResult.javaScan.antivirusStatus}</span>
                    </div>
                    <p style={{ fontSize: '0.82rem' }}>Scanned <strong>{scanResult.javaScan.filesScanned || 0}</strong> files • Rules Hash: <code>{scanResult.javaScan.rulesDigestPrefix || 'N/A'}</code></p>
                  </section>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {tab === 'code' && (
        <div className="analytics-row">
          {show('source') && (
          <>
          <section className="card">
            <div className="card-header"><h3 className="card-title"><FolderCode size={15} style={{ display: 'inline', marginRight: 6 }} />Source Explorer ({files.length} items)</h3></div>
            <div style={{ display: 'grid', gap: 4, maxHeight: 420, overflowY: 'auto' }}>
              {files.map(f => (
                <button
                  key={f.path}
                  className={`hk-task-item ${selectedFile === f.path ? 'active' : ''}`}
                  style={{ textAlign: 'left', cursor: f.type === 'file' ? 'pointer' : 'default', background: selectedFile === f.path ? 'rgba(197,168,128,0.16)' : undefined }}
                  onClick={() => f.type === 'file' && openSourceFile(f.path)}
                >
                  <code>{f.path}</code>
                  <span className="badge-tag">{f.type === 'dir' ? 'dir' : `${f.size || 0} B`}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="card" style={{ display: 'grid', gap: 12 }}>
            <div className="card-header">
              <h3 className="card-title">{selectedFile || 'Select a file to inspect (read-only, .env blocked)'}</h3>
            </div>
            <pre style={{ background: 'rgba(0,0,0,0.35)', padding: 12, borderRadius: 10, maxHeight: 360, overflow: 'auto', fontSize: '0.75rem', whiteSpace: 'pre-wrap' }}>
              {fileContent || 'Click any file in Source Explorer on the left to view source code, architecture docs, or Firebase security rules.'}
            </pre>
          </section>
          </>
          )}

          {show('packages') && (
          <section className="card" style={{ display: 'grid', gap: 14 }}>
            {packages && (
              <div>
                <h4 style={{ fontSize: '0.88rem', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Package size={15} /> Dependencies ({Object.keys(packages.dependencies).length} runtime / {Object.keys(packages.devDependencies).length} dev)
                </h4>
                <div className="channel-pills">
                  {Object.entries(packages.dependencies).map(([k, v]) => (
                    <span key={k} className="badge-tag">{k}@{v}</span>
                  ))}
                </div>
              </div>
            )}

            {sbomData && (
              <div>
                <h4 style={{ fontSize: '0.88rem', marginBottom: 8 }}>Secrets Rotation &amp; SBOM Vault ({sbomData.components.length} packages)</h4>
                <form
                  onSubmit={async e => {
                    e.preventDefault();
                    const res = await api<{ secrets: Array<Record<string, unknown>> }>('/api/dev/secrets-metadata', {
                      method: 'POST',
                      body: JSON.stringify({ secret_name: secName, provider: secProv }),
                    });
                    setSbomData(prev => prev ? { ...prev, secrets: res.secrets } : prev);
                    setSecName('');
                    showToast('Secret rotation metadata recorded', 'success');
                  }}
                  style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}
                >
                  <input className="form-input" style={{ flex: 1, minWidth: 140 }} required placeholder="Secret Name (e.g. SESSION_SECRET)" value={secName} onChange={e => setSecName(e.target.value)} />
                  <input className="form-input" style={{ flex: 1, minWidth: 130 }} value={secProv} onChange={e => setSecProv(e.target.value)} />
                  <button type="submit" className="btn btn-gold btn-sm">Log Rotation</button>
                </form>
                <div style={{ display: 'grid', gap: 6 }}>
                  {sbomData.secrets.map(s => (
                    <div key={String(s.id)} className="hk-task-item"><span><strong>{String(s.secret_name)}</strong> ({String(s.provider)})</span><span className="badge-tag tag-success">Rotated {String(s.last_rotated_at)}</span></div>
                  ))}
                </div>
              </div>
            )}
          </section>
          )}
        </div>
      )}

      {tab === 'api' && (
        <>
          {(show('api-tester') || show('jwt')) && (
          <div className="analytics-row">
            {show('api-tester') && (
            <section className="card" style={{ display: 'grid', gap: 10 }}>
              <div className="card-header"><h3 className="card-title">Interactive REST API Testing Console</h3></div>
              <form onSubmit={runApiConsoleTest} style={{ display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <select className="form-select" style={{ maxWidth: 110 }} value={apiMethod} onChange={e => setApiMethod(e.target.value)}>
                    <option>GET</option><option>POST</option><option>PATCH</option><option>PUT</option>
                  </select>
                  <input className="form-input" style={{ flex: 1, minWidth: 180 }} value={apiPath} onChange={e => setApiPath(e.target.value)} placeholder="/api/health" />
                  <button type="submit" className="btn btn-gold btn-sm"><Play size={13} /> Send</button>
                </div>
                {apiMethod !== 'GET' && <textarea className="form-input" rows={3} value={apiBody} onChange={e => setApiBody(e.target.value)} />}
              </form>
              <pre style={{ background: 'rgba(0,0,0,0.35)', padding: 10, borderRadius: 8, maxHeight: 240, overflow: 'auto', fontSize: '0.74rem' }}>
                {apiResponse || 'Response output will appear here...'}
              </pre>
            </section>
            )}

            {show('jwt') && (
            <section className="card" style={{ display: 'grid', gap: 10 }}>
              <div className="card-header"><h3 className="card-title"><KeyRound size={15} style={{ display: 'inline', marginRight: 6 }} />JWT / Session Token Decoder</h3></div>
              <textarea className="form-input" rows={3} placeholder="Paste JWT or signed session token..." value={jwtInput} onChange={e => setJwtInput(e.target.value)} />
              <button
                className="btn btn-outline btn-sm"
                onClick={async () => {
                  try {
                    const out = await api('/api/dev/jwt-decode', { method: 'POST', body: JSON.stringify({ token: jwtInput }) });
                    setJwtDecoded(JSON.stringify(out, null, 2));
                  } catch (err) {
                    setJwtDecoded(err instanceof Error ? err.message : 'Invalid token');
                  }
                }}
              >
                Decode Payload
              </button>
              <pre style={{ background: 'rgba(0,0,0,0.35)', padding: 10, borderRadius: 8, maxHeight: 200, overflow: 'auto', fontSize: '0.74rem' }}>
                {jwtDecoded || 'Decoded header & claims appear here.'}
              </pre>
            </section>
            )}
          </div>
          )}

          {show('n8n') && n8n && (
            <section className="card" style={{ display: 'grid', gap: 16 }}>
              <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Webhook size={16} /> n8n Automation &amp; Webhook Engine
                  </h3>
                  <p className="summary-subtext" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                    Mode: <strong>{n8n.mode}</strong> • Outbound: <code>{n8n.outboundTarget}</code> • Inbound Callback: <code>{n8n.inboundEndpoint}</code>
                  </p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span className={`badge-tag ${n8n.hmacEnabled ? 'tag-success' : 'tag-warning'}`}>HMAC SHA-256: {n8n.hmacEnabled ? 'Active' : 'Off'}</span>
                  <button className="btn btn-outline btn-sm" onClick={downloadWorkflowJson}><Download size={13} /> Export n8n Workflow JSON</button>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <select className="form-select" style={{ maxWidth: 260 }} value={selectedEvent} onChange={e => setSelectedEvent(e.target.value)}>
                  <option value="platform.diagnostic_ping">platform.diagnostic_ping</option>
                  <option value="hotel.created">hotel.created</option>
                  <option value="booking.created">booking.created</option>
                  <option value="guest.checkout">guest.checkout</option>
                  <option value="maintenance.created">maintenance.created</option>
                </select>
                <button className="btn btn-gold btn-sm" onClick={pingN8n} disabled={triggeringN8n}><Play size={13} /> {triggeringN8n ? 'Running...' : 'Trigger Workflow Event'}</button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 10 }}>
                {n8n.rules.map(rule => (
                  <div key={rule.id} className="hk-task-item" style={{ alignItems: 'flex-start', padding: '12px 14px' }}>
                    <div style={{ display: 'grid', gap: 4 }}>
                      <strong>{rule.title}</strong>
                      <code style={{ fontSize: '0.72rem' }}>{rule.event_name}</code>
                      <span style={{ fontSize: '0.76rem', opacity: 0.78 }}>{rule.description}</span>
                    </div>
                    <button className={`btn btn-sm ${rule.enabled ? 'btn-gold' : 'btn-outline'}`} onClick={() => toggleRule(rule)}>
                      {rule.enabled ? 'Active' : 'Paused'}
                    </button>
                  </div>
                ))}
              </div>

              <div className="table-responsive">
                <table className="data-table">
                  <thead><tr><th>Event</th><th>Direction</th><th>Status</th><th>Latency</th><th>Time</th><th className="text-right">Replay</th></tr></thead>
                  <tbody>
                    {n8n.logs.length === 0 ? <tr><td colSpan={6} style={{ textAlign: 'center', padding: 14, color: 'var(--text-muted)' }}>No n8n webhook runs yet.</td></tr> : n8n.logs.slice(0, 10).map(log => (
                      <tr key={log.id}>
                        <td><code>{log.event_name}</code></td>
                        <td><span className="badge-tag tag-info">{log.direction}</span></td>
                        <td><span className={`badge-tag ${log.success ? 'tag-success' : 'tag-danger'}`}>{log.success ? <CheckCircle2 size={12} /> : <XCircle size={12} />} HTTP {log.status_code}</span></td>
                        <td>{log.duration_ms} ms</td>
                        <td>{log.created_at}</td>
                        <td className="text-right">
                          <button className="btn btn-outline btn-sm" onClick={async () => {
                            await api(`/api/dev/replay-webhook/${log.id}`, { method: 'POST' });
                            showToast(`Replayed "${log.event_name}"`, 'success');
                            loadDiag();
                          }}>Replay</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {show('gateway') && (
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header"><h3 className="card-title">API Gateway IP Blocklist &amp; Rate-Limit Rules ({gatewayRules.length})</h3></div>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await api('/api/dev/gateway-rules', { method: 'POST', body: JSON.stringify({ rule_type: gwType, pattern: gwPat, limit_rpm: Number(gwRpm) }) });
                showToast('Gateway rule active', 'success');
                setGwPat('');
                const res = await api<{ gatewayRules: Array<Record<string, unknown>> }>('/api/dev/traces');
                setGatewayRules(res.gatewayRules || []);
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <select className="form-select" value={gwType} onChange={e => setGwType(e.target.value)}>
                <option value="RATE_LIMIT">Rate Limit (RPM)</option>
                <option value="IP_BLOCK">IP Blocklist</option>
                <option value="IP_ALLOW">IP Allowlist</option>
              </select>
              <input className="form-input" style={{ flex: 1, minWidth: 160 }} required placeholder="IP address or * global" value={gwPat} onChange={e => setGwPat(e.target.value)} />
              <input type="number" className="form-input" style={{ maxWidth: 95 }} value={gwRpm} onChange={e => setGwRpm(e.target.value)} />
              <button type="submit" className="btn btn-gold btn-sm">Add Rule</button>
            </form>
            <div style={{ display: 'grid', gap: 6 }}>
              {gatewayRules.map(gr => (
                <div key={String(gr.id)} className="hk-task-item">
                  <span><strong>{String(gr.rule_type)}</strong> — <code>{String(gr.pattern)}</code> ({String(gr.limit_rpm)} rpm)</span>
                  <button className="btn btn-outline btn-sm" onClick={async () => {
                    await api(`/api/dev/gateway-rules/${gr.id}`, { method: 'DELETE' });
                    setGatewayRules(prev => prev.filter(x => x.id !== gr.id));
                  }}>Remove</button>
                </div>
              ))}
            </div>
          </section>
          )}
        </>
      )}

      {tab === 'database' && (
        <div className="analytics-row">
          <section className="card">
            <div className="card-header"><h3 className="card-title"><Database size={15} style={{ display: 'inline', marginRight: 6 }} />SQLite Schema &amp; Row Counts ({tables.length} Tables)</h3></div>
            <div className="table-responsive" style={{ maxHeight: 420, overflowY: 'auto' }}>
              <table className="data-table">
                <thead><tr><th>Table Name</th><th>Rows</th><th>Inspect</th></tr></thead>
                <tbody>
                  {tables.map(t => (
                    <tr key={t.name}>
                      <td><code>{t.name}</code></td>
                      <td><strong>{t.rowCount}</strong></td>
                      <td><button className="btn btn-outline btn-sm" onClick={() => setSqlInput(`SELECT * FROM ${t.name} LIMIT 15`)}>Query</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="card-header"><h3 className="card-title">Read-Only SQL Query Console (SELECT only)</h3></div>
            <textarea className="form-input" rows={3} value={sqlInput} onChange={e => setSqlInput(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-gold btn-sm"
                onClick={async () => {
                  try {
                    const out = await api<{ rows: Array<Record<string, unknown>>; durationMs: number }>('/api/dev/db-query', {
                      method: 'POST',
                      body: JSON.stringify({ sql: sqlInput }),
                    });
                    setQueryOut(out);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Query error', 'danger');
                  }
                }}
              >
                <Play size={13} /> Run SELECT Query
              </button>
              <button className="btn btn-outline btn-sm" onClick={() => { setTab('code'); openSourceFile('firestore.rules'); }}>View firestore.rules</button>
              <button className="btn btn-outline btn-sm" onClick={() => { setTab('code'); openSourceFile('database.rules.json'); }}>View database.rules.json</button>
              <button className="btn btn-outline btn-sm" onClick={async () => {
                const res = await api<{ indexedRecords: number }>('/api/dev/search-reindex', { method: 'POST' });
                showToast(`Search index & SQLite ANALYZE rebuilt (${res.indexedRecords} records)`, 'success');
              }}>Rebuild Search Index</button>
              <a className="btn btn-outline btn-sm" href="/api/dev/db-backup" download><Download size={12} /> Download .sqlite Backup</a>
            </div>
            {queryOut && (
              <pre style={{ background: 'rgba(0,0,0,0.35)', padding: 10, borderRadius: 8, maxHeight: 260, overflow: 'auto', fontSize: '0.74rem' }}>
                {`// ${queryOut.rows.length} rows in ${queryOut.durationMs} ms\n` + JSON.stringify(queryOut.rows, null, 2)}
              </pre>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
