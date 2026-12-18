import { Router } from 'express';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/client.ts';
import { requireAuth, requireRoles, resolveHotelId } from '../middleware/auth.ts';

export const enginesRouter = Router();
enginesRouter.use(requireAuth);

const ROOT = process.cwd();

function resolvePythonBin(): string {
  const localPy = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python313', 'python.exe');
  if (fs.existsSync(localPy)) return localPy;
  return 'python';
}

function resolveJavaBin(): string | null {
  const devTools = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'dev_tools');
  if (fs.existsSync(devTools)) {
    for (const entry of fs.readdirSync(devTools)) {
      const candidate = path.join(devTools, entry, 'bin', 'java.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

enginesRouter.get('/status', requireRoles('super_admin', 'developer', 'owner', 'gm', 'accounts'), (req, res) => {
  const hotelId = resolveHotelId(req);
  const rate = Number(req.query.rate || 8500);
  const nights = Number(req.query.nights || 3);
  const fb = Number(req.query.fb || 3200);

  let python: Record<string, unknown> = { available: false };
  const pyBin = resolvePythonBin();
  const pyScript = path.join(ROOT, 'engines', 'python', 'pms_engine.py');
  if (fs.existsSync(pyScript)) {
    try {
      const out = execFileSync(pyBin, [pyScript, '--cli', 'all'], { encoding: 'utf8', timeout: 8000 });
      python = { available: true, runtime: pyBin, data: JSON.parse(out) };
    } catch (err) {
      python = { available: false, error: err instanceof Error ? err.message : 'Python error' };
    }
  }

  const exePath = path.join(ROOT, 'engines', 'cpp', 'native_pms_engine.exe');
  const cExePath = path.join(ROOT, 'engines', 'c', 'fast_tariff_calc.exe');
  const roomsTotal = hotelId ? (db.prepare('SELECT COUNT(*) as c FROM rooms WHERE hotel_id = ?').get(hotelId) as { c: number }).c : 0;
  const roomsOcc = hotelId ? (db.prepare("SELECT COUNT(*) as c FROM rooms WHERE hotel_id = ? AND status = 'occupied'").get(hotelId) as { c: number }).c : 0;

  let cppOutput = null;
  let cOutput = null;
  let compiled = false;
  if (fs.existsSync(exePath)) {
    try {
      cppOutput = JSON.parse(execFileSync(exePath, [String(rate), String(nights), String(fb), String(roomsOcc), String(roomsTotal)], { encoding: 'utf8', timeout: 5000 }));
      compiled = true;
    } catch { cppOutput = null; }
  }
  if (fs.existsSync(cExePath)) {
    try {
      cOutput = JSON.parse(execFileSync(cExePath, [String(rate), '1.15', 'GR-SYS'], { encoding: 'utf8', timeout: 5000 }));
    } catch { cOutput = null; }
  }

  let java: Record<string, unknown> = { compiled: false };
  const javaBin = resolveJavaBin();
  const classesDir = path.join(ROOT, 'engines', 'java', 'out');
  if (javaBin && fs.existsSync(path.join(classesDir, 'com', 'grandroyale', 'hub', 'JavaModuleHub.class'))) {
    try {
      const hubOut = execFileSync(javaBin, ['-cp', classesDir, 'com.grandroyale.hub.JavaModuleHub', '--cli'], { encoding: 'utf8', timeout: 6000 });
      const handlerOut = execFileSync(javaBin, ['-cp', classesDir, 'com.grandroyale.hub.PlatformWebAppHandler'], { encoding: 'utf8', timeout: 6000 });
      java = { compiled: true, runtime: javaBin, hub: JSON.parse(hubOut), handler: JSON.parse(handlerOut) };
    } catch { java = { compiled: false }; }
  }

  res.json({
    nodeRuntime: process.version,
    python,
    cpp: { compiled, cppOutput, cOutput },
    java,
  });
});

enginesRouter.get('/snapshot.json', (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) { res.json({ exportedAt: new Date().toISOString(), hotel: null, rooms: [], reservations: [], transactions: [] }); return; }
  const settings = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
  const rooms = db.prepare('SELECT * FROM rooms WHERE hotel_id = ? ORDER BY number').all(hotelId);
  const reservations = db.prepare('SELECT * FROM reservations WHERE hotel_id = ? ORDER BY checkin_date DESC LIMIT 100').all(hotelId);
  const transactions = db.prepare('SELECT * FROM transactions WHERE hotel_id = ? ORDER BY created_at DESC LIMIT 100').all(hotelId);

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json({
    exportedAt: new Date().toISOString(),
    hotel: settings,
    rooms,
    reservations,
    transactions,
  });
});
