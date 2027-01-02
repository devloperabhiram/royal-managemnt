import crypto from 'node:crypto';
import express from 'express';
import dotenv from 'dotenv';
import { initDatabase } from './db/client.ts';
import { gatewayTelemetryMiddleware } from './middleware/telemetry.ts';
import { sweepAllHotelSubscriptions } from './services/subscriptionGuard.ts';
import { bootstrapPlatformAccounts } from './db/seed.ts';
import { authRouter } from './routes/auth.ts';
import { saasRouter } from './routes/saas.ts';
import { ownerRouter } from './routes/owner.ts';
import { superadminRouter } from './routes/superadmin.ts';
import { devConsoleRouter } from './routes/devConsole.ts';
import { dashboardRouter } from './routes/dashboard.ts';
import { roomsRouter } from './routes/rooms.ts';
import { guestsRouter } from './routes/guests.ts';
import { reservationsRouter } from './routes/reservations.ts';
import { housekeepingRouter } from './routes/housekeeping.ts';
import { restaurantRouter } from './routes/restaurant.ts';
import { operationsRouter } from './routes/operations.ts';
import { financeRouter } from './routes/finance.ts';
import { adminRouter } from './routes/admin.ts';
import { enginesRouter } from './routes/engines.ts';
import { n8nRouter } from './routes/n8n.ts';
import { verificationRouter } from './routes/verification.ts';

dotenv.config();

let bootDone = false;

export function ensureAppBootstrapped() {
  if (bootDone) return;
  initDatabase();
  bootstrapPlatformAccounts();
  sweepAllHotelSubscriptions();
  bootDone = true;
}

export function createApiApp() {
  ensureAppBootstrapped();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Strict CORS allowlist (never Access-Control-Allow-Origin: *)
  const allowedOrigins = new Set(
    [
      process.env.APP_URL,
      ...(process.env.ALLOWED_ORIGINS || '').split(','),
      'https://royalmanagement.vercel.app',
      ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173'] : []),
    ]
      .map(s => (s || '').trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );

  // Security Headers + CORS middleware
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    if (req.path.startsWith('/api')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://apis.google.com https://www.googletagmanager.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebasedatabase.app https://*.supabase.co https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.google-analytics.com wss://*.firebaseio.com wss://*.firebasedatabase.app; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );

    const origin = (req.headers.origin || '').trim().replace(/\/+$/, '');
    if (origin) {
      if (allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Hotel-Id,X-N8N-Api-Key,X-Webhook-Secret,X-Webhook-Signature');
        res.setHeader('Vary', 'Origin');
      } else if (req.method === 'OPTIONS' || req.path.startsWith('/api')) {
        res.status(403).json({ error: 'Cross-origin request blocked by CORS policy.' });
        return;
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '6mb' }));
  app.use(gatewayTelemetryMiddleware);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/saas', saasRouter);
  app.use('/api/superadmin', superadminRouter);
  app.use('/api/dev', devConsoleRouter);
  app.use('/api/owner', ownerRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/rooms', roomsRouter);
  app.use('/api/guests', guestsRouter);
  app.use('/api/reservations', reservationsRouter);
  app.use('/api/housekeeping', housekeepingRouter);
  app.use('/api/restaurant', restaurantRouter);
  app.use('/api/ops', operationsRouter);
  app.use('/api/finance', financeRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/engines', enginesRouter);
  app.use('/api/n8n', n8nRouter);
  app.use('/api/verify', verificationRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds 6 MB limit.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request payload.' });
      return;
    }
    const correlationId = `REQ-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    console.error(`[${correlationId}] Unhandled API error:`, err.message);
    res.status(err.status || 500).json({ error: 'An internal error occurred.', correlationId });
  });

  return app;
}
