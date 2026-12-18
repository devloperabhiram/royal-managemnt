import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, createNotification, logAudit } from '../db/client.ts';
import { requireAuth, requireRoles } from '../middleware/auth.ts';
import { executeLocalAutomationRule, sendEmailViaResend, triggerN8nAutomation } from '../services/integrations.ts';

export const n8nRouter = Router();

function verifyWebhookAuth(req: import('express').Request): boolean {
  const secret = process.env.N8N_WEBHOOK_SECRET || '';
  const apiKey = process.env.N8N_API_KEY || '';
  const hdrKey = (req.headers['x-n8n-api-key'] as string) || '';
  const hdrSecret = (req.headers['x-webhook-secret'] as string) || '';
  const hdrSig = (req.headers['x-webhook-signature'] as string) || '';

  if (!secret && !apiKey) return true;
  if (apiKey && hdrKey && hdrKey === apiKey) return true;
  if (secret && hdrSecret && hdrSecret === secret) return true;
  if (secret && hdrSig) {
    const raw = JSON.stringify(req.body || {});
    const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(hdrSig), Buffer.from(expected));
    } catch {
      return false;
    }
  }
  return false;
}

// Built-in n8n-compatible local webhook runner (works out-of-the-box without external n8n server)
n8nRouter.post('/local-runner', (req, res) => {
  if (!verifyWebhookAuth(req)) {
    res.status(401).json({ error: 'Invalid webhook signature or API key' });
    return;
  }
  const { event, payload } = req.body as { event?: string; payload?: Record<string, unknown> };
  if (!event) {
    res.status(400).json({ error: 'Event name is required' });
    return;
  }
  const result = executeLocalAutomationRule(event, payload || {});
  res.json({
    ok: true,
    runner: 'GrandRoyale-n8n-LocalRunner-v1.0',
    event,
    ...result,
    processedAt: new Date().toISOString(),
  });
});

// Inbound webhook so external n8n workflows can push real actions back into the PMS
n8nRouter.post('/inbound', async (req, res) => {
  const started = Date.now();
  if (!verifyWebhookAuth(req)) {
    res.status(401).json({ error: 'Unauthorized n8n inbound request' });
    return;
  }

  const { action, hotelId, data } = req.body as {
    action?: string;
    hotelId?: string;
    data?: Record<string, unknown>;
  };

  if (!action) {
    res.status(400).json({ error: 'Action is required' });
    return;
  }

  let outcome: Record<string, unknown> = { ok: true };
  try {
    if (action === 'create_notification') {
      createNotification(
        hotelId || null,
        String(data?.title || 'n8n Automation Alert'),
        String(data?.description || 'Triggered by external workflow'),
        String(data?.type || 'info')
      );
      outcome = { ok: true, action: 'notification_created' };
    } else if (action === 'create_hk_task' && hotelId && data?.room_number) {
      const id = `HK-${Date.now().toString(36).toUpperCase()}`;
      db.prepare(
        `INSERT INTO housekeeping_tasks (id, hotel_id, room_number, task_type, assigned_staff, priority, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending', 'Created via n8n webhook')`
      ).run(
        id,
        hotelId,
        String(data.room_number),
        String(data.task_type || 'Automation Clean'),
        String(data.assigned_staff || 'Housekeeping Desk'),
        String(data.priority || 'High')
      );
      outcome = { ok: true, taskId: id };
    } else if (action === 'create_maintenance_ticket' && hotelId && data?.title) {
      const id = `MT-${Date.now().toString(36).toUpperCase()}`;
      db.prepare(
        `INSERT INTO maintenance_tickets (id, hotel_id, room_number, location, category, title, priority, block_room_ooo, assigned_to, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'Open')`
      ).run(
        id,
        hotelId,
        data.room_number ? String(data.room_number) : null,
        String(data.location || 'Property'),
        String(data.category || 'General'),
        String(data.title),
        String(data.priority || 'High'),
        String(data.assigned_to || 'Engineering')
      );
      outcome = { ok: true, ticketId: id };
    } else if (action === 'send_email' && data?.to && data?.subject) {
      const mailRes = await sendEmailViaResend({
        to: String(data.to),
        subject: String(data.subject),
        html: String(data.html || '<p>Automated message from Hospitality Cloud PMS</p>'),
      });
      outcome = { ok: mailRes.sent, ...mailRes };
    } else {
      res.status(400).json({ error: `Unsupported or incomplete inbound action: ${action}` });
      return;
    }

    const ms = Date.now() - started;
    db.prepare(
      `INSERT INTO automation_logs (event_name, direction, target_url, status_code, success, duration_ms, payload_json, response_json)
       VALUES (?, 'inbound', '/api/n8n/inbound', 200, 1, ?, ?, ?)`
    ).run(action, ms, JSON.stringify(req.body), JSON.stringify(outcome));

    logAudit(hotelId || null, 'n8n', 'inbound', `n8n Action: ${action}`, JSON.stringify(outcome), 'n8n Automation', 'System');
    res.json(outcome);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Inbound action failed' });
  }
});

// Authenticated management endpoints for UI
n8nRouter.get('/overview', requireAuth, requireRoles('super_admin', 'developer', 'owner', 'gm'), (_req, res) => {
  const rules = db.prepare('SELECT * FROM automation_rules ORDER BY id').all();
  const logs = db.prepare('SELECT * FROM automation_logs ORDER BY id DESC LIMIT 30').all();
  const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const webhookUrl = process.env.N8N_WEBHOOK_URL || '';

  res.json({
    configured: Boolean(webhookUrl),
    mode: webhookUrl.includes('/api/n8n/local-runner') ? 'Built-in Local n8n Runner' : webhookUrl ? 'External n8n Webhook' : 'Local Fallback',
    outboundTarget: webhookUrl || 'internal://n8n-local-runner',
    inboundEndpoint: `${appUrl}/api/n8n/inbound`,
    hmacEnabled: Boolean(process.env.N8N_WEBHOOK_SECRET),
    rules,
    logs,
  });
});

n8nRouter.patch('/rules/:id', requireAuth, requireRoles('super_admin', 'developer', 'owner', 'gm'), (req, res) => {
  const id = Number(req.params.id);
  const { enabled } = req.body as { enabled?: boolean };
  db.prepare("UPDATE automation_rules SET enabled = ?, updated_at = datetime('now') WHERE id = ?").run(enabled ? 1 : 0, id);
  const rule = db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(id);
  res.json({ rule });
});

n8nRouter.post('/trigger', requireAuth, requireRoles('super_admin', 'developer', 'owner', 'gm'), async (req, res) => {
  const { event, payload } = req.body as { event?: string; payload?: Record<string, unknown> };
  const evName = event || 'platform.diagnostic_ping';
  const result = await triggerN8nAutomation(evName, {
    hotelId: req.user!.hotel_id,
    triggeredBy: req.user!.email,
    ...(payload || {}),
  });
  res.json(result);
});

n8nRouter.get('/workflow.json', requireAuth, requireRoles('super_admin', 'developer', 'owner', 'gm'), (_req, res) => {
  const wfPath = path.join(process.cwd(), 'n8n', 'workflows', 'pms-saas-automation.json');
  if (!fs.existsSync(wfPath)) {
    res.status(404).json({ error: 'Workflow blueprint not found' });
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="pms-saas-automation-n8n.json"');
  res.sendFile(wfPath);
});
