import React, { useEffect, useState, useCallback } from 'react';
import { Settings, Shield } from 'lucide-react';
import { api } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { AuditLog } from '../types/pms.ts';

interface PropertySettings {
  hotel_name: string;
  branch_name: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  checkin_time: string;
  checkout_time: string;
  gst_low_rate: number;
  gst_high_rate: number;
  gst_threshold: number;
  business_date: string;
}

export function SettingsPage({ onRefreshShell }: { onRefreshShell: () => void }) {
  const { showToast } = useToast();
  const [settings, setSettings] = useState<PropertySettings | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [saving, setSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      const data = await api<{ settings: PropertySettings | null; auditLogs: AuditLog[] }>('/api/admin/settings');
      setSettings(data.settings);
      setAuditLogs(data.auditLogs);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load settings', 'danger');
    }
  }, [showToast]);

  useEffect(() => { loadSettings(); }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      await api('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(settings) });
      showToast('Property settings saved!', 'success');
      onRefreshShell();
      loadSettings();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', 'danger');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return <div className="card" style={{ padding: 32 }}>No property selected.</div>;

  return (
    <div className="module-view active" style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <h2 className="welcome-heading">Property Settings &amp; Audit Logs</h2>
          <p className="summary-subtext">Configure hotel metadata, Indian GST tax slabs, check-in/out policies, and review system audit logs.</p>
        </div>
      </section>

      <div className="analytics-row">
        <section className="card">
          <div className="card-header"><h3 className="card-title"><Settings size={16} style={{ display: 'inline', marginRight: 6 }} />Property &amp; GST Configuration</h3></div>
          <form onSubmit={handleSave} className="modal-grid-2">
            <div className="form-group">
              <label className="form-label">Hotel Brand Name</label>
              <input className="form-input" value={settings.hotel_name} onChange={e => setSettings({ ...settings, hotel_name: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Branch / Wing</label>
              <input className="form-input" value={settings.branch_name} onChange={e => setSettings({ ...settings, branch_name: e.target.value })} />
            </div>
            <div className="form-group col-span-2">
              <label className="form-label">Registered Address</label>
              <input className="form-input" value={settings.address} onChange={e => setSettings({ ...settings, address: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Property GSTIN</label>
              <input className="form-input" value={settings.gstin} onChange={e => setSettings({ ...settings, gstin: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Contact Phone</label>
              <input className="form-input" value={settings.phone} onChange={e => setSettings({ ...settings, phone: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Standard Check-In / Out</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="form-input" value={settings.checkin_time} onChange={e => setSettings({ ...settings, checkin_time: e.target.value })} />
                <input className="form-input" value={settings.checkout_time} onChange={e => setSettings({ ...settings, checkout_time: e.target.value })} />
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">GST Slabs (Low % / High % / Threshold ₹)</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" className="form-input" value={settings.gst_low_rate} onChange={e => setSettings({ ...settings, gst_low_rate: Number(e.target.value) })} />
                <input type="number" className="form-input" value={settings.gst_high_rate} onChange={e => setSettings({ ...settings, gst_high_rate: Number(e.target.value) })} />
                <input type="number" className="form-input" value={settings.gst_threshold} onChange={e => setSettings({ ...settings, gst_threshold: Number(e.target.value) })} />
              </div>
            </div>
            <div className="col-span-2" style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-gold" disabled={saving}>{saving ? 'Saving...' : 'Save Settings'}</button>
            </div>
          </form>
        </section>

        <section className="card">
          <div className="card-header"><h3 className="card-title"><Shield size={16} style={{ display: 'inline', marginRight: 6 }} />System Audit Trail</h3></div>
          <div className="timeline-container" style={{ maxHeight: 420, overflowY: 'auto' }}>
            {auditLogs.map(a => (
              <div className="timeline-event" key={a.id}>
                <span className="timeline-dot" />
                <span className="timeline-time">{a.created_at} • [{a.module.toUpperCase()}]</span>
                <div className="timeline-desc">{a.title}</div>
                <div className="timeline-user">{a.description} • <em>{a.user_name} ({a.user_role})</em></div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
