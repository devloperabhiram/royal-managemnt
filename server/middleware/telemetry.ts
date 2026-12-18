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

export function getTelemetrySnapshot() {
  const routes = Array.from(endpointMetrics.entries()).map(([route, m]) => ({
    route,
    hits: m.hits,
    errors: m.errors,
    avgMs: m.hits > 0 ? Math.round((m.totalMs / m.hits) * 100) / 100 : 0,
  }));
  return {
    recentTraces: traceBuffer.slice(0, 80),
    routeStats: routes.sort((a, b) => b.hits - a.hits).slice(0, 40),
    cacheBuckets: { ipRateBuckets: ipRateBuckets.size, traceEntries: traceBuffer.length },
  };
}

export function purgeRuntimeCaches() {
  const clearedTraces = traceBuffer.length;
  const clearedBuckets = ipRateBuckets.size;
  traceBuffer.length = 0;
  ipRateBuckets.clear();
  endpointMetrics.clear();
  return { clearedTraces, clearedBuckets, purgedAt: new Date().toISOString() };
}

export function gatewayTelemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api')) {
    next();
    return;
  }

  const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'localhost');

  // Enforce IP blocklist & rate-limit gateway rules
  try {
    const blocked = db
      .prepare("SELECT id FROM dev_gateway_rules WHERE rule_type = 'IP_BLOCK' AND enabled = 1 AND pattern = ?")
      .get(clientIp);
    if (blocked) {
      res.status(403).json({ error: 'Request blocked by API Gateway IP policy.' });
      return;
    }

    const rateRule = db
      .prepare("SELECT limit_rpm FROM dev_gateway_rules WHERE rule_type = 'RATE_LIMIT' AND enabled = 1 ORDER BY id DESC LIMIT 1")
      .get() as { limit_rpm: number } | undefined;
    if (rateRule && rateRule.limit_rpm > 0) {
      const now = Date.now();
      const bucket = ipRateBuckets.get(clientIp);
      if (!bucket || now - bucket.windowStart > 60_000) {
        ipRateBuckets.set(clientIp, { count: 1, windowStart: now });
      } else {
        bucket.count += 1;
        if (bucket.count > rateRule.limit_rpm) {
          res.status(429).json({ error: 'API Gateway rate limit exceeded.' });
          return;
        }
      }
    }
  } catch { /* ignore pre-init */ }

  const started = performance.now();
  res.on('finish', () => {
    const ms = Math.round((performance.now() - started) * 100) / 100;
    const key = `${req.method} ${req.path}`;
    const prev = endpointMetrics.get(key) || { hits: 0, errors: 0, totalMs: 0 };
    prev.hits += 1;
    if (res.statusCode >= 400) prev.errors += 1;
    prev.totalMs += ms;
    endpointMetrics.set(key, prev);

    traceBuffer.unshift({
      id: `TRC-${Date.now().toString(36).slice(-5)}-${Math.random().toString(36).slice(2, 5)}`,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: ms,
      ip: clientIp,
      at: new Date().toISOString(),
    });
    if (traceBuffer.length > 150) traceBuffer.length = 150;

    // Increment tenant API request metering if scoped
    const hId = req.user?.hotel_id || (req.headers['x-hotel-id'] as string);
    if (hId) {
      try {
        db.prepare('INSERT OR IGNORE INTO saas_tenant_quotas (hotel_id) VALUES (?)').run(hId);
        db.prepare('UPDATE saas_tenant_quotas SET api_requests_used = api_requests_used + 1 WHERE hotel_id = ?').run(hId);
      } catch { /* ignore */ }
    }
  });

  next();
}
