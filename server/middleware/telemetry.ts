import type { Request, Response, NextFunction } from 'express';
import { db } from '../db/client.ts';

export interface RequestTrace {
  id: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  ip: string;
  at: string;
}

const traceBuffer: RequestTrace[] = [];
const endpointMetrics = new Map<string, { hits: number; errors: number; totalMs: number }>();
const ipRateBuckets = new Map<string, { count: number; windowStart: number }>();
const loginRateBuckets = new Map<string, { count: number; windowStart: number }>();
const resetRateBuckets = new Map<string, { count: number; windowStart: number }>();
const quotaBuffer = new Map<string, number>();

const MAX_RATE_BUCKETS = 25_000;
const GATEWAY_CACHE_TTL_MS = 10_000;
const LOGIN_RPM_LIMIT = Math.max(5, Number(process.env.LOGIN_RPM_LIMIT || 15));
const RESET_RPH_LIMIT = Math.max(1, Number(process.env.RESET_RPH_LIMIT || 3));

let gatewayRulesCachedAt = 0;
let cachedBlockedIps = new Set<string>();
let cachedGlobalRpmLimit = 0;

export function invalidateGatewayRulesCache() {
  gatewayRulesCachedAt = 0;
}

function getGatewayRulesCached() {
  const now = Date.now();
  if (now - gatewayRulesCachedAt < GATEWAY_CACHE_TTL_MS) {
    return { blockedIps: cachedBlockedIps, globalRpm: cachedGlobalRpmLimit };
  }
  try {
    const blocks = db
      .prepare("SELECT pattern FROM dev_gateway_rules WHERE rule_type = 'IP_BLOCK' AND enabled = 1")
      .all() as Array<{ pattern: string }>;
    const rateRule = db
      .prepare("SELECT limit_rpm FROM dev_gateway_rules WHERE rule_type = 'RATE_LIMIT' AND enabled = 1 ORDER BY id DESC LIMIT 1")
      .get() as { limit_rpm: number } | undefined;

    cachedBlockedIps = new Set(blocks.map(b => b.pattern));
    cachedGlobalRpmLimit = rateRule && rateRule.limit_rpm > 0 ? rateRule.limit_rpm : 0;
    gatewayRulesCachedAt = now;
  } catch {
    /* pre-init */
  }
  return { blockedIps: cachedBlockedIps, globalRpm: cachedGlobalRpmLimit };
}

function checkRateBucket(
  buckets: Map<string, { count: number; windowStart: number }>,
  key: string,
  limitPerWindow: number,
  now: number,
  windowMs = 60_000
): boolean {
  const existing = buckets.get(key);
  if (!existing || now - existing.windowStart > windowMs) {
    if (!existing && buckets.size >= MAX_RATE_BUCKETS) {
      // Evict stale buckets first, then oldest
      for (const [k, v] of buckets.entries()) {
        if (now - v.windowStart > windowMs) buckets.delete(k);
        if (buckets.size < MAX_RATE_BUCKETS * 0.85) break;
      }
      if (buckets.size >= MAX_RATE_BUCKETS) {
        const firstKey = buckets.keys().next().value;
        if (firstKey) buckets.delete(firstKey);
      }
    }
    buckets.set(key, { count: 1, windowStart: now });
    return true;
  }
  existing.count += 1;
  return existing.count <= limitPerWindow;
}

export function flushTelemetryBuffers() {
  if (quotaBuffer.size === 0) return;
  const entries = Array.from(quotaBuffer.entries());
  quotaBuffer.clear();
  try {
    db.exec('BEGIN IMMEDIATE;');
    const insStmt = db.prepare('INSERT OR IGNORE INTO saas_tenant_quotas (hotel_id) VALUES (?)');
    const updStmt = db.prepare('UPDATE saas_tenant_quotas SET api_requests_used = api_requests_used + ? WHERE hotel_id = ?');
    for (const [hotelId, hits] of entries) {
      insStmt.run(hotelId);
      updStmt.run(hits, hotelId);
    }
    db.exec('COMMIT;');
  } catch {
    try { db.exec('ROLLBACK;'); } catch { /* ignore */ }
  }
}

setInterval(() => {
  flushTelemetryBuffers();
}, 5_000).unref();

export function getTelemetrySnapshot() {
  const routes = Array.from(endpointMetrics.entries()).map(([route, m]) => ({
    route,
    hits: m.hits,
    errors: m.errors,
    avgMs: m.hits > 0 ? Math.round((m.totalMs / m.hits) * 100) / 100 : 0,
  }));
  return {
    recentTraces: traceBuffer.slice(-80).reverse(),
    routeStats: routes.sort((a, b) => b.hits - a.hits).slice(0, 40),
    cacheBuckets: { ipRateBuckets: ipRateBuckets.size, loginRateBuckets: loginRateBuckets.size, traceEntries: traceBuffer.length },
  };
}

export function purgeRuntimeCaches() {
  const clearedTraces = traceBuffer.length;
  const clearedBuckets = ipRateBuckets.size + loginRateBuckets.size + resetRateBuckets.size;
  traceBuffer.length = 0;
  ipRateBuckets.clear();
  loginRateBuckets.clear();
  resetRateBuckets.clear();
  endpointMetrics.clear();
  invalidateGatewayRulesCache();
  flushTelemetryBuffers();
  return { clearedTraces, clearedBuckets, purgedAt: new Date().toISOString() };
}

export function gatewayTelemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api')) {
    next();
    return;
  }

  const rawFwd = String(req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || 'localhost');
  const clientIp = rawFwd.split(',')[0].trim() || 'localhost';
  const now = Date.now();

  // Enforce IP blocklist & rate-limit gateway rules using cached snapshots
  const { blockedIps, globalRpm } = getGatewayRulesCached();
  if (blockedIps.has(clientIp)) {
    res.status(403).json({ error: 'Request blocked by API Gateway IP policy.' });
    return;
  }

  if (globalRpm > 0 && !checkRateBucket(ipRateBuckets, clientIp, globalRpm, now)) {
    res.status(429).json({ error: 'API Gateway rate limit exceeded.' });
    return;
  }

  if (req.method === 'POST' && req.path === '/api/auth/login') {
    if (!checkRateBucket(loginRateBuckets, clientIp, LOGIN_RPM_LIMIT, now, 60_000)) {
      res.status(429).json({ error: 'Too many authentication attempts from this IP. Please retry in a minute.' });
      return;
    }
  }

  if (
    req.method === 'POST' &&
    (req.path === '/api/auth/forgot-password' ||
      req.path === '/api/auth/send-verification' ||
      req.path === '/api/auth/profile/request-email-change')
  ) {
    if (!checkRateBucket(resetRateBuckets, clientIp, RESET_RPH_LIMIT, now, 3_600_000)) {
      res.status(429).json({ error: 'Too many password reset or verification requests. Please retry after an hour.' });
      return;
    }
  }

  const started = performance.now();
  res.on('finish', () => {
    const ms = Math.round((performance.now() - started) * 100) / 100;
    const key = `${req.method} ${req.path}`;
    const prev = endpointMetrics.get(key) || { hits: 0, errors: 0, totalMs: 0 };
    prev.hits += 1;
    if (res.statusCode >= 400) prev.errors += 1;
    prev.totalMs += ms;
    endpointMetrics.set(key, prev);

    traceBuffer.push({
      id: `TRC-${Date.now().toString(36).slice(-5)}-${Math.random().toString(36).slice(2, 5)}`,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: ms,
      ip: clientIp,
      at: new Date().toISOString(),
    });
    if (traceBuffer.length > 300) {
      traceBuffer.splice(0, traceBuffer.length - 150);
    }

    // Buffer tenant API request metering and flush every 5s in batched SQLite txn
    const hId = req.user?.hotel_id || (req.headers['x-hotel-id'] as string);
    if (hId) {
      quotaBuffer.set(hId, (quotaBuffer.get(hId) || 0) + 1);
    }
  });

  next();
}
