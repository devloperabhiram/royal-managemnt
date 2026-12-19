import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { db, createNotification } from '../db/client.ts';

let supabaseAdmin: SupabaseClient | null = null;
let resendClient: Resend | null = null;

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeSupabaseUrl(raw?: string): string {
  return (raw || '').trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

export function isSupabaseConfigured(): boolean {
  return Boolean(sanitizeSupabaseUrl(process.env.SUPABASE_URL) && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY));
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export function isN8nConfigured(): boolean {
  return Boolean(process.env.N8N_WEBHOOK_URL);
}

function getSupabase(): SupabaseClient | null {
  if (supabaseAdmin) return supabaseAdmin;
  if (!isSupabaseConfigured()) return null;
  const url = sanitizeSupabaseUrl(process.env.SUPABASE_URL);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
  supabaseAdmin = createClient(url, key);
  return supabaseAdmin;
}

function getResend(): Resend | null {
  if (resendClient) return resendClient;
  if (!isResendConfigured()) return null;
  resendClient = new Resend(process.env.RESEND_API_KEY!);
  return resendClient;
}

export async function uploadFileToSupabase(params: {
  hotelId: string;
  folder: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}) {
  const client = getSupabase();
  if (!client) {
    return { uploaded: false as const, error: 'Storage service not configured' };
  }
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'pms-documents';
  const cleanName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `${params.hotelId}/${params.folder}/${Date.now()}_${cleanName}`;

  const { error } = await client.storage.from(bucket).upload(storagePath, params.buffer, {
    contentType: params.contentType,
    upsert: false,
  });

  if (error) {
    return { uploaded: false as const, error: error.message };
  }

  const { data: signedData } = await client.storage.from(bucket).createSignedUrl(storagePath, 3600);
  return {
    uploaded: true as const,
    bucket,
    path: storagePath,
    signedUrl: signedData?.signedUrl || null,
  };
}

export async function listSupabaseFiles(hotelId: string, folder = 'documents') {
  const client = getSupabase();
  if (!client) return { configured: false, files: [] };
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'pms-documents';
  const { data, error } = await client.storage.from(bucket).list(`${hotelId}/${folder}`, { limit: 50 });
  if (error) return { configured: true, files: [], error: error.message };
  return { configured: true, files: data || [] };
}

export async function sendEmailViaResend(params: {
  to: string;
  subject: string;
  html: string;
}) {
  const client = getResend();
  if (!client) {
    return { sent: false as const, reason: 'Email transport not configured' };
  }
  try {
    const from = process.env.RESEND_FROM_EMAIL || 'Hotel SaaS Platform <onboarding@resend.dev>';
    const result = await client.emails.send({
      from,
      to: [params.to],
      subject: params.subject,
      html: params.html,
    });
    if (result.error) {
      return { sent: false as const, reason: result.error.message };
    }
    return { sent: true as const, id: result.data?.id || 'sent' };
  } catch (err) {
    return { sent: false as const, reason: err instanceof Error ? err.message : 'Email send failure' };
  }
}

export function executeLocalAutomationRule(event: string, payload: Record<string, unknown>) {
  const rule = db
    .prepare('SELECT * FROM automation_rules WHERE event_name = ? AND enabled = 1')
    .get(event) as { event_name: string; title: string; action_type: string } | undefined;

  if (!rule) {
    return { executed: false, reason: 'No active rule for event' };
  }

  const hotelId = typeof payload.hotelId === 'string' ? payload.hotelId : null;
  if (rule.action_type === 'notify_hotel' || rule.action_type === 'notify_and_email') {
    createNotification(
      hotelId,
      `Automation: ${rule.title}`,
      `Event "${event}" processed automatically.`,
      'info'
    );
  }

  return {
    executed: true,
    rule: rule.title,
    action: rule.action_type,
  };
}

export async function triggerN8nAutomation(event: string, payload: Record<string, unknown>) {
  const started = Date.now();
  const body = JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    payload,
  });

  const webhookUrl = (process.env.N8N_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    const localResult = executeLocalAutomationRule(event, payload);
    const ms = Date.now() - started;
    db.prepare(
      `INSERT INTO automation_logs (event_name, direction, target_url, status_code, success, duration_ms, payload_json, response_json)
       VALUES (?, 'local', 'internal://n8n-local-runner', 200, 1, ?, ?, ?)`
    ).run(event, ms, body, JSON.stringify(localResult));
    return { triggered: true, mode: 'local', ...localResult };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (process.env.N8N_API_KEY) {
    headers['X-N8N-API-KEY'] = process.env.N8N_API_KEY;
  }
  if (process.env.N8N_WEBHOOK_SECRET) {
    headers['X-Webhook-Signature'] = crypto
      .createHmac('sha256', process.env.N8N_WEBHOOK_SECRET)
      .update(body)
      .digest('hex');
  }

  try {
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(6000),
    });
    const text = await resp.text().catch(() => '');
    const ms = Date.now() - started;
    db.prepare(
      `INSERT INTO automation_logs (event_name, direction, target_url, status_code, success, duration_ms, payload_json, response_json)
       VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?)`
    ).run(event, webhookUrl, resp.status, resp.ok ? 1 : 0, ms, body, text.slice(0, 1500));

    return { triggered: resp.ok, mode: 'webhook', status: resp.status, response: text.slice(0, 300) };
  } catch (err) {
    const ms = Date.now() - started;
    const errMsg = err instanceof Error ? err.message : 'Webhook unreachable';
    db.prepare(
      `INSERT INTO automation_logs (event_name, direction, target_url, status_code, success, duration_ms, payload_json, response_json)
       VALUES (?, 'outbound', ?, 502, 0, ?, ?, ?)`
    ).run(event, webhookUrl, ms, body, JSON.stringify({ error: errMsg }));
    return { triggered: false as const, mode: 'webhook', reason: errMsg };
  }
}
