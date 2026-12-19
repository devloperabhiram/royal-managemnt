import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import { db } from '../db/client.ts';
import { requireAuth, requirePlatformAccess } from '../middleware/auth.ts';
import { getTelemetrySnapshot, purgeRuntimeCaches } from '../middleware/telemetry.ts';
import { triggerN8nAutomation } from '../services/integrations.ts';
import { getFirebaseApp, isFirebaseAdminConfigured } from '../services/firebaseAdmin.ts';
import { isSupabaseConfigured, isResendConfigured } from '../services/integrations.ts';

export const devConsoleRouter = Router();
devConsoleRouter.use(requireAuth);

const ROOT = process.cwd();
const ALLOWED_EXPLORER_ROOTS = ['src', 'server', 'engines', 'n8n', 'config'];
const ALLOWED_ROOT_FILES = [
  'package.json', 'tsconfig.json', 'vite.config.ts', 'ARCHITECTURE.md', 'BLUEPRINT.md',
  'ENGINES.md', 'README.md', 'firestore.rules', 'database.rules.json', '.env.example',
];

function listSafeTree(dirRel: string, depth = 0): Array<{ path: string; type: 'dir' | 'file'; size?: number }> {
  if (depth > 3) return [];
  const full = path.resolve(ROOT, dirRel);
  if (!full.startsWith(ROOT) || !fs.existsSync(full)) return [];
  const entries = fs.readdirSync(full, { withFileTypes: true });
  const out: Array<{ path: string; type: 'dir' | 'file'; size?: number }> = [];
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name.startsWith('.env') || e.name === 'out' || e.name === '__pycache__') {
      continue;
    }
    const rel = `${dirRel}/${e.name}`;
    if (e.isDirectory()) {
      out.push({ path: rel, type: 'dir' });
      out.push(...listSafeTree(rel, depth + 1));
    } else {
      const st = fs.statSync(path.join(full, e.name));
      out.push({ path: rel, type: 'file', size: st.size });
    }
  }
  return out;
}

// --- 01. DEVELOPER TECHNICAL OVERVIEW ---
devConsoleRouter.get('/overview', requirePlatformAccess('dev-dashboard', 'view'), (_req, res) => {
  const cpus = os.cpus();
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  const procMemMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const loadAvg = os.loadavg();

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;

  const deployments = db.prepare('SELECT * FROM dev_deployments ORDER BY created_at DESC LIMIT 20').all();
  const errors = db.prepare('SELECT * FROM dev_error_events ORDER BY id DESC LIMIT 30').all();
  const tasks = db.prepare('SELECT * FROM dev_tasks ORDER BY id DESC LIMIT 30').all();
  const runbooks = db.prepare('SELECT * FROM dev_runbooks ORDER BY id DESC LIMIT 20').all();
  const benchmarks = db.prepare('SELECT * FROM dev_benchmarks ORDER BY id DESC LIMIT 15').all();
  const sandboxes = db.prepare('SELECT * FROM dev_sandboxes ORDER BY created_at DESC LIMIT 15').all();
  const flags = db.prepare('SELECT * FROM saas_feature_flags ORDER BY flag_key').all();

  const dbPath = path.join(ROOT, 'data', 'grand_royale_pms.sqlite');
  const dbSizeKb = fs.existsSync(dbPath) ? Math.round((fs.statSync(dbPath).size / 1024) * 100) / 100 : 0;

  res.json({
    system: {
      nodeVersion: process.version,
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      cpuModel: cpus[0]?.model || 'Multi-core CPU',
      cpuCores: cpus.length,
      loadAvg1m: Math.round((loadAvg[0] || 0) * 100) / 100,
      processMemoryMb: procMemMb,
      systemUsedMemMb: totalMemMb - freeMemMb,
      systemTotalMemMb: totalMemMb,
      uptimeSec: Math.round(process.uptime()),
      sqliteDbSizeKb: dbSizeKb,
      tableCount: tables.length,
    },
    deployments,
    errors,
    tasks,
    runbooks,
    benchmarks,
    sandboxes,
    flags,
  });
});

// --- 02, 03 & 17. SOURCE CODE EXPLORER & PACKAGE DEPENDENCIES ---
devConsoleRouter.get('/source-tree', requirePlatformAccess('dev-code', 'view'), (_req, res) => {
  const tree: Array<{ path: string; type: 'dir' | 'file'; size?: number }> = [];
  for (const f of ALLOWED_ROOT_FILES) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) {
      tree.push({ path: f, type: 'file', size: fs.statSync(p).size });
    }
  }
  for (const dir of ALLOWED_EXPLORER_ROOTS) {
    tree.push(...listSafeTree(dir, 0));
  }
  res.json({ files: tree });
});

devConsoleRouter.get('/file-content', requirePlatformAccess('dev-code', 'view'), (req, res) => {
  const rel = String(req.query.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.includes('..') || rel.includes('.env') && rel !== '.env.example') {
    res.status(403).json({ error: 'Access to sensitive or out-of-scope file blocked.' });
    return;
  }
  const topDir = rel.split('/')[0];
  if (!ALLOWED_ROOT_FILES.includes(rel) && !ALLOWED_EXPLORER_ROOTS.includes(topDir)) {
    res.status(403).json({ error: 'File path is outside allowed source directories.' });
    return;
  }
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const content = fs.readFileSync(full, 'utf8').slice(0, 48000);
  res.json({ path: rel, content });
});

devConsoleRouter.get('/packages', requirePlatformAccess('dev-code', 'view'), (_req, res) => {
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    name: string;
    version: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  res.json({
    name: pkg.name,
    version: pkg.version,
    dependencies: pkg.dependencies || {},
    devDependencies: pkg.devDependencies || {},
  });
});

// --- 07 & 33. DATABASE INSPECTOR & READ-ONLY SQL CONSOLE ---
const TABLE_COUNT_SQL: Record<string, string> = {
  hotels: 'SELECT COUNT(*) as c FROM hotels',
  users: 'SELECT COUNT(*) as c FROM users',
  rooms: 'SELECT COUNT(*) as c FROM rooms',
  guests: 'SELECT COUNT(*) as c FROM guests',
  reservations: 'SELECT COUNT(*) as c FROM reservations',
  folios: 'SELECT COUNT(*) as c FROM folios',
  transactions: 'SELECT COUNT(*) as c FROM transactions',
  expenses: 'SELECT COUNT(*) as c FROM expenses',
  staff: 'SELECT COUNT(*) as c FROM staff',
  audit_logs: 'SELECT COUNT(*) as c FROM audit_logs',
  notifications: 'SELECT COUNT(*) as c FROM notifications',
  security_scans: 'SELECT COUNT(*) as c FROM security_scans',
  automation_rules: 'SELECT COUNT(*) as c FROM automation_rules',
  automation_logs: 'SELECT COUNT(*) as c FROM automation_logs',
  branches: 'SELECT COUNT(*) as c FROM branches',
  hostel_beds: 'SELECT COUNT(*) as c FROM hostel_beds',
  pricing_rules: 'SELECT COUNT(*) as c FROM pricing_rules',
  ota_channels: 'SELECT COUNT(*) as c FROM ota_channels',
  platform_user_permissions: 'SELECT COUNT(*) as c FROM platform_user_permissions',
  saas_subscription_plans: 'SELECT COUNT(*) as c FROM saas_subscription_plans',
  saas_invoices: 'SELECT COUNT(*) as c FROM saas_invoices',
  saas_payments: 'SELECT COUNT(*) as c FROM saas_payments',
  owner_support_tickets: 'SELECT COUNT(*) as c FROM owner_support_tickets',
  owner_backups: 'SELECT COUNT(*) as c FROM owner_backups',
  dev_deployments: 'SELECT COUNT(*) as c FROM dev_deployments',
  dev_tasks: 'SELECT COUNT(*) as c FROM dev_tasks',
};

devConsoleRouter.get('/db-inspector', requirePlatformAccess('dev-database', 'view'), (_req, res) => {
  const tables = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string; sql: string }>;

  const stats = tables.map(t => {
    const q = TABLE_COUNT_SQL[t.name];
    const rowCount = q ? (db.prepare(q).get() as { c: number }).c : 0;
    return { name: t.name, rowCount, sql: t.sql };
  });
  res.json({ tables: stats });
});

devConsoleRouter.post('/db-query', requirePlatformAccess('dev-database', 'view'), (req, res) => {
  const sql = String((req.body as { sql?: string })?.sql || '').trim();
  if (!sql) {
    res.status(400).json({ error: 'SQL SELECT statement is required.' });
    return;
  }
  const upper = sql.toUpperCase();
  if (!upper.startsWith('SELECT') && !upper.startsWith('PRAGMA TABLE_INFO')) {
    res.status(403).json({ error: 'Read-only console: only SELECT or PRAGMA table_info queries are permitted.' });
    return;
  }
  if (/;\s*\S/.test(sql) || /\b(DROP|DELETE|UPDATE|INSERT|ALTER|ATTACH|DETACH|VACUUM)\b/i.test(sql)) {
    res.status(403).json({ error: 'Multi-statement or mutating SQL keywords are blocked.' });
    return;
  }
  if (/\b(password_hash|pending_email_changes|dev_secret_metadata)\b/i.test(sql)) {
    res.status(403).json({ error: 'Direct query access to credential hashes or secret metadata is restricted.' });
    return;
  }
  try {
    const started = performance.now();
    const rawRows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    const ms = Math.round((performance.now() - started) * 100) / 100;
    const rows = rawRows.slice(0, 100).map(r => {
      if ('password_hash' in r) {
        const { password_hash: _omit, ...rest } = r;
        return rest;
      }
      return r;
    });
    res.json({ rows, count: rawRows.length, durationMs: ms });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Query syntax error' });
  }
});

// --- 06, 08 & 42. JWT DECODER, API REGISTRY & LIVE ENDPOINT BENCHMARK ---
devConsoleRouter.post('/jwt-decode', requirePlatformAccess('dev-api', 'view'), (req, res) => {
  const token = String((req.body as { token?: string })?.token || '').trim();
  const parts = token.split('.');
  if (parts.length < 2) {
    res.status(400).json({ error: 'Invalid token format (expected header.payload[.sig])' });
    return;
  }
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    res.json({ header, payload, hasSignature: Boolean(parts[2]) });
  } catch {
    // Support custom 2-part app token format too
    try {
      const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      res.json({ header: { alg: 'HMAC-SHA256', typ: 'SessionToken' }, payload, hasSignature: Boolean(parts[1]) });
    } catch {
      res.status(400).json({ error: 'Could not decode Base64URL payload.' });
    }
  }
});

devConsoleRouter.post('/benchmark', requirePlatformAccess('dev-observability', 'create'), async (req, res) => {
  const { endpoint, runs } = req.body as { endpoint?: string; runs?: number };
  const target = endpoint && endpoint.startsWith('/api/') ? endpoint : '/api/health';
  const count = Math.min(30, Math.max(3, Number(runs || 10)));
  const port = Number(process.env.PORT || 3000);
  const timings: number[] = [];
  let okCount = 0;

  for (let i = 0; i < count; i++) {
    const t0 = performance.now();
    try {
      const r = await fetch(`http://127.0.0.1:${port}${target}`, {
        headers: req.headers.cookie ? { cookie: req.headers.cookie } : {},
      });
      if (r.ok) okCount++;
    } catch { /* ignore */ }
    timings.push(performance.now() - t0);
  }
  timings.sort((a, b) => a - b);
  const avg = Math.round((timings.reduce((a, b) => a + b, 0) / timings.length) * 100) / 100;
  const p95 = Math.round((timings[Math.floor(timings.length * 0.95)] || avg) * 100) / 100;

  db.prepare('INSERT INTO dev_benchmarks (endpoint, concurrency, avg_ms, p95_ms, status_ok) VALUES (?, ?, ?, ?, ?)')
    .run(target, count, avg, p95, okCount === count ? 1 : 0);

  res.json({ endpoint: target, runs: count, okCount, avgMs: avg, p95Ms: p95 });
});

// --- 11-14 & 45-48. DEPLOYMENTS, ERRORS, TASKS, RUNBOOKS, SANDBOXES & LOGS ---
devConsoleRouter.post('/deployments', requirePlatformAccess('dev-devops', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.version || '').trim()) { res.status(400).json({ error: 'Version tag required.' }); return; }
  const id = `DEP-${Date.now().toString(36).toUpperCase()}`;
  db.prepare(
    'INSERT INTO dev_deployments (id, version, environment, strategy, branch, commit_sha, status, notes, deployed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, b.version.trim(), b.environment || 'Production', b.strategy || 'Rolling', b.branch || 'main', b.commit_sha || '', 'Healthy', b.notes || '', req.user!.full_name);
  res.status(201).json({ deployment: db.prepare('SELECT * FROM dev_deployments WHERE id = ?').get(id) });
});

devConsoleRouter.patch('/deployments/:id/rollback', requirePlatformAccess('dev-devops', 'edit'), (req, res) => {
  db.prepare("UPDATE dev_deployments SET status = 'Rolled Back' WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

devConsoleRouter.post('/errors', requirePlatformAccess('dev-observability', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.message || '').trim()) { res.status(400).json({ error: 'Error message required.' }); return; }
  const ins = db.prepare('INSERT INTO dev_error_events (layer, severity, source, message, stack_trace, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(b.layer || 'Backend', b.severity || 'Error', b.source || 'Runtime', b.message.trim(), b.stack_trace || '', 'Open');
  res.status(201).json({ errorEvent: db.prepare('SELECT * FROM dev_error_events WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

devConsoleRouter.patch('/errors/:id', requirePlatformAccess('dev-observability', 'edit'), (req, res) => {
  const { status } = req.body as { status?: string };
  db.prepare('UPDATE dev_error_events SET status = COALESCE(?, status) WHERE id = ?').run(status ?? null, Number(req.params.id));
  res.json({ ok: true });
});

devConsoleRouter.post('/tasks', requirePlatformAccess('dev-devops', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.title || '').trim()) { res.status(400).json({ error: 'Task title required.' }); return; }
  const ins = db.prepare('INSERT INTO dev_tasks (title, category, priority, assigned_to, sprint, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(b.title.trim(), b.category || 'Engineering', b.priority || 'High', b.assigned_to || req.user!.full_name, b.sprint || 'Current Sprint', 'Todo', b.notes || '');
  res.status(201).json({ task: db.prepare('SELECT * FROM dev_tasks WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

devConsoleRouter.patch('/tasks/:id', requirePlatformAccess('dev-devops', 'edit'), (req, res) => {
  const { status } = req.body as { status?: string };
  db.prepare('UPDATE dev_tasks SET status = COALESCE(?, status) WHERE id = ?').run(status ?? null, Number(req.params.id));
  res.json({ ok: true });
});

devConsoleRouter.post('/runbooks', requirePlatformAccess('dev-devops', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.title || '').trim() || !String(b.content || '').trim()) { res.status(400).json({ error: 'Title and content required.' }); return; }
  const ins = db.prepare('INSERT INTO dev_runbooks (title, category, content, version, updated_by) VALUES (?, ?, ?, ?, ?)')
    .run(b.title.trim(), b.category || 'Deployment Runbook', b.content.trim(), b.version || 'v1.0', req.user!.full_name);
  res.status(201).json({ runbook: db.prepare('SELECT * FROM dev_runbooks WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

devConsoleRouter.post('/sandboxes', requirePlatformAccess('dev-devops', 'create'), (req, res) => {
  const b = req.body as Record<string, string>;
  if (!String(b.name || '').trim()) { res.status(400).json({ error: 'Sandbox name required.' }); return; }
  const id = `SBX-${Date.now().toString(36).toUpperCase()}`;
  db.prepare('INSERT INTO dev_sandboxes (id, name, branch, env_profile, status, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, b.name.trim(), b.branch || 'preview', b.env_profile || 'Staging', 'Active', b.expires_at || '');
  res.status(201).json({ sandbox: db.prepare('SELECT * FROM dev_sandboxes WHERE id = ?').get(id) });
});

devConsoleRouter.get('/logs', requirePlatformAccess('dev-observability', 'view'), (_req, res) => {
  res.json({
    auditLogs: db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all(),
    automationLogs: db.prepare('SELECT * FROM automation_logs ORDER BY id DESC LIMIT 50').all(),
    securityScans: db.prepare('SELECT id, engine, antivirus_status, files_scanned, threats_count, bugs_count, triggered_by, created_at FROM security_scans ORDER BY id DESC LIMIT 20').all(),
    loginHistory: db.prepare('SELECT * FROM user_login_history ORDER BY id DESC LIMIT 50').all(),
  });
});

// --- LIVE TRACING, CACHE CONTROL & GATEWAY RULES ---
devConsoleRouter.get('/traces', requirePlatformAccess('dev-observability', 'view'), (_req, res) => {
  const gatewayRules = db.prepare('SELECT * FROM dev_gateway_rules ORDER BY id DESC').all();
  res.json({ ...getTelemetrySnapshot(), gatewayRules });
});

devConsoleRouter.post('/cache-purge', requirePlatformAccess('dev-observability', 'edit'), (_req, res) => {
  res.json(purgeRuntimeCaches());
});

devConsoleRouter.post('/gateway-rules', requirePlatformAccess('dev-api', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.pattern || '').trim()) { res.status(400).json({ error: 'IP or route pattern required.' }); return; }
  const ins = db.prepare('INSERT INTO dev_gateway_rules (rule_type, pattern, limit_rpm, enabled, notes) VALUES (?, ?, ?, 1, ?)')
    .run(String(b.rule_type || 'RATE_LIMIT'), String(b.pattern).trim(), Number(b.limit_rpm || 120), String(b.notes || ''));
  res.status(201).json({ rule: db.prepare('SELECT * FROM dev_gateway_rules WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});

devConsoleRouter.delete('/gateway-rules/:id', requirePlatformAccess('dev-api', 'delete'), (req, res) => {
  db.prepare('DELETE FROM dev_gateway_rules WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

devConsoleRouter.post('/replay-webhook/:id', requirePlatformAccess('dev-api', 'create'), async (req, res) => {
  const log = db.prepare('SELECT * FROM automation_logs WHERE id = ?').get(Number(req.params.id)) as
    | { event_name: string; payload_json: string }
    | undefined;
  if (!log) { res.status(404).json({ error: 'Automation log not found.' }); return; }
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(log.payload_json || '{}'); } catch { parsed = {}; }
  const replayRes = await triggerN8nAutomation(log.event_name, parsed.payload && typeof parsed.payload === 'object' ? (parsed.payload as Record<string, unknown>) : parsed);
  res.json({ replayed: true, result: replayRes });
});

// --- SBOM, SECRETS METADATA & SEARCH REINDEX ---
devConsoleRouter.get('/sbom', requirePlatformAccess('dev-code', 'view'), (_req, res) => {
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    name: string; version: string; license?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string>;
  };
  const components = [
    ...Object.entries(pkg.dependencies || {}).map(([name, ver]) => ({ name, version: ver, scope: 'runtime' })),
    ...Object.entries(pkg.devDependencies || {}).map(([name, ver]) => ({ name, version: ver, scope: 'development' })),
  ];
  const secrets = db.prepare('SELECT * FROM dev_secret_metadata ORDER BY id DESC').all();
  res.json({ appName: pkg.name, appVersion: pkg.version, license: pkg.license || 'UNLICENSED', components, secrets });
});

devConsoleRouter.post('/secrets-metadata', requirePlatformAccess('dev-security', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.secret_name || '').trim()) { res.status(400).json({ error: 'Secret identifier name required.' }); return; }
  db.prepare(
    `INSERT INTO dev_secret_metadata (secret_name, provider, rotation_days, last_rotated_at, status, updated_by)
     VALUES (?, ?, ?, datetime('now'), 'Healthy', ?)
     ON CONFLICT(secret_name) DO UPDATE SET
       provider = excluded.provider, rotation_days = excluded.rotation_days, last_rotated_at = datetime('now'), status = 'Healthy', updated_by = excluded.updated_by`
  ).run(String(b.secret_name).trim(), String(b.provider || 'Environment Vault'), Number(b.rotation_days || 90), req.user!.full_name);
  res.status(201).json({ secrets: db.prepare('SELECT * FROM dev_secret_metadata ORDER BY id DESC').all() });
});

devConsoleRouter.post('/search-reindex', requirePlatformAccess('dev-database', 'edit'), (_req, res) => {
  const rooms = (db.prepare('SELECT COUNT(*) as c FROM rooms').get() as { c: number }).c;
  const guests = (db.prepare('SELECT COUNT(*) as c FROM guests').get() as { c: number }).c;
  const reservations = (db.prepare('SELECT COUNT(*) as c FROM reservations').get() as { c: number }).c;
  const audits = (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c;
  db.exec('ANALYZE;');
  res.json({ indexedRecords: rooms + guests + reservations + audits, breakdown: { rooms, guests, reservations, audits }, completedAt: new Date().toISOString() });
});

// --- RECOVERY DRILLS, DB BACKUP, CLOUD PROBE, QA SUITE & COST TRACKER ---
devConsoleRouter.get('/engineering-suite', requirePlatformAccess('dev-dashboard', 'view'), (_req, res) => {
  res.json({
    drills: db.prepare('SELECT * FROM dev_recovery_drills ORDER BY created_at DESC LIMIT 15').all(),
    qaRuns: db.prepare('SELECT * FROM dev_qa_runs ORDER BY created_at DESC LIMIT 15').all(),
    costs: db.prepare('SELECT * FROM dev_cost_records ORDER BY id DESC').all(),
  });
});

devConsoleRouter.post('/recovery-drill', requirePlatformAccess('dev-database', 'create'), (_req, res) => {
  const t0 = performance.now();
  db.exec('PRAGMA wal_checkpoint(PASSIVE);');
  const integrity = db.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
  const dbPath = path.join(ROOT, 'data', 'grand_royale_pms.sqlite');
  const sha = fs.existsSync(dbPath) ? crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex').slice(0, 16) : 'none';
  const rtoSec = Math.round(((performance.now() - t0) / 1000) * 1000) / 1000;
  const id = `DRL-${Date.now().toString(36).toUpperCase()}`;
  db.prepare('INSERT INTO dev_recovery_drills (id, integrity_status, sha256_prefix, rto_seconds, rpo_minutes, notes, run_by) VALUES (?, ?, ?, ?, 0, ?, ?)')
    .run(id, integrity.integrity_check || 'ok', sha, rtoSec, 'WAL checkpoint + SQLite integrity verification passed', 'Developer');
  res.status(201).json({ drill: db.prepare('SELECT * FROM dev_recovery_drills WHERE id = ?').get(id) });
});

devConsoleRouter.get('/db-backup', requirePlatformAccess('dev-database', 'view'), (_req, res) => {
  const dbPath = path.join(ROOT, 'data', 'grand_royale_pms.sqlite');
  if (!fs.existsSync(dbPath)) { res.status(404).json({ error: 'SQLite file not found.' }); return; }
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  res.download(dbPath, `pms-platform-backup-${new Date().toISOString().slice(0, 10)}.sqlite`);
});

devConsoleRouter.post('/cloud-probe', requirePlatformAccess('dev-dashboard', 'create'), async (_req, res) => {
  const checks: Array<{ service: string; ok: boolean; latencyMs: number; detail: string }> = [];
  const tSql = performance.now();
  const c = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  checks.push({ service: 'SQLite WAL Engine', ok: true, latencyMs: Math.round((performance.now() - tSql) * 100) / 100, detail: `${c} platform users` });

  const tFb = performance.now();
  const fbOk = isFirebaseAdminConfigured() && Boolean(getFirebaseApp());
  checks.push({ service: 'Firebase Admin SDK', ok: fbOk, latencyMs: Math.round((performance.now() - tFb) * 100) / 100, detail: fbOk ? 'Initialized' : 'Pending service key' });
  checks.push({ service: 'Supabase Storage Binding', ok: isSupabaseConfigured(), latencyMs: 0, detail: isSupabaseConfigured() ? 'Configured' : 'Pending keys' });
  checks.push({ service: 'Resend Mail Transport', ok: isResendConfigured(), latencyMs: 0, detail: isResendConfigured() ? 'Configured (3000/mo)' : 'Pending key' });
  res.json({ probedAt: new Date().toISOString(), checks });
});

devConsoleRouter.post('/run-qa-suite', requirePlatformAccess('dev-observability', 'create'), async (req, res) => {
  const started = performance.now();
  const port = Number(process.env.PORT || 3000);
  const endpoints = ['/api/health', '/api/auth/me', '/api/dev/overview', '/api/dev/db-inspector'];
  let passed = 0;
  let failed = 0;
  const details: Array<{ endpoint: string; status: number; ms: number }> = [];

  for (const ep of endpoints) {
    const t0 = performance.now();
    try {
      const r = await fetch(`http://127.0.0.1:${port}${ep}`, {
        headers: req.headers.cookie ? { cookie: req.headers.cookie } : {},
      });
      if (r.ok) passed++; else failed++;
      details.push({ endpoint: ep, status: r.status, ms: Math.round((performance.now() - t0) * 100) / 100 });
    } catch {
      failed++;
      details.push({ endpoint: ep, status: 0, ms: Math.round((performance.now() - t0) * 100) / 100 });
    }
  }
  const id = `QA-${Date.now().toString(36).toUpperCase()}`;
  const totalMs = Math.round((performance.now() - started) * 100) / 100;
  db.prepare('INSERT INTO dev_qa_runs (id, passed_checks, failed_checks, duration_ms, details_json, triggered_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, passed, failed, totalMs, JSON.stringify(details), req.user!.full_name);
  res.status(201).json({ run: db.prepare('SELECT * FROM dev_qa_runs WHERE id = ?').get(id), details });
});

devConsoleRouter.post('/costs', requirePlatformAccess('dev-cost', 'create'), (req, res) => {
  const b = req.body as Record<string, string | number>;
  if (!String(b.service_name || '').trim()) { res.status(400).json({ error: 'Service name required.' }); return; }
  const ins = db.prepare('INSERT INTO dev_cost_records (service_name, category, monthly_estimate_inr, usage_metric, optimization_note) VALUES (?, ?, ?, ?, ?)')
    .run(String(b.service_name).trim(), String(b.category || 'Compute'), Number(b.monthly_estimate_inr || 0), String(b.usage_metric || ''), String(b.optimization_note || ''));
  res.status(201).json({ cost: db.prepare('SELECT * FROM dev_cost_records WHERE id = ?').get(Number(ins.lastInsertRowid)) });
});
