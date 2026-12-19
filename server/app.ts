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
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));
  app.use(gatewayTelemetryMiddleware);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString(), runtime: process.env.VERCEL ? 'vercel' : 'node' });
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
    console.error('Unhandled API error:', err);
    res.status(err.status || 500).json({ error: 'An internal error occurred.' });
  });

  return app;
}
