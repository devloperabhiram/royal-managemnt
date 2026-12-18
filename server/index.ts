import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

async function startServer() {
  initDatabase();
  bootstrapPlatformAccounts();
  sweepAllHotelSubscriptions();
  setInterval(sweepAllHotelSubscriptions, 60_000);

  const app = express();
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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.join(ROOT_DIR, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SaaS Hospitality Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
