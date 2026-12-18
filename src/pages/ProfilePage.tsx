import React, { useEffect, useState, useCallback } from 'react';
import {
  User as UserIcon,
  Mail,
  Phone,
  ShieldCheck,
  Lock,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type { UserRole } from '../types/pms.ts';

interface ProfileRecord {
  id: number;
  email: string;
  full_name: string;
  phone: string;
  role: UserRole;
  role_label?: string;
  department?: string;
  status: string;
  email_verified: number;
  hotel_id: string | null;
  hotel_name: string | null;
  created_at: string;
}

interface LoginHistoryItem {
  id: number;
  ip_address?: string;
  user_agent?: string;
  status?: string;
  created_at: string;
}

export function ProfilePage() {
  const { refreshSession } = useAuth();
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [recentLogins, setRecentLogins] = useState<LoginHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Update Name & Phone
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [detailsCurrentPassword, setDetailsCurrentPassword] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  // Update Email
  const [newEmail, setNewEmail] = useState('');
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailConfirmUrl, setEmailConfirmUrl] = useState<string | null>(null);

  // Change Password
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNew, setPwdNew] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  // One-click Forgot Password
  const [sendingReset, setSendingReset] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ profile: ProfileRecord; logins?: LoginHistoryItem[] }>('/api/auth/profile');
      setProfile(res.profile);
      setRecentLogins(res.logins || []);
      setFullName(res.profile.full_name || '');
      setPhone(res.profile.phone || '');
    } catch (e) {
      setBanner({ type: 'err', text: e instanceof Error ? e.message : 'Unable to load profile.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setSavingDetails(true);
    try {
      const res = await api<{ ok: boolean; full_name?: string; phone?: string }>('/api/auth/profile/details', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: fullName.trim(),
          phone: phone.trim(),
          currentPassword: detailsCurrentPassword,
        }),
      });
      setDetailsCurrentPassword('');
      setBanner({ type: 'ok', text: 'Profile details updated successfully.' });
      await Promise.all([loadProfile(), refreshSession()]);
      void res;
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update profile details.' });
    } finally {
      setSavingDetails(false);
    }
  };

  const handleRequestEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setEmailConfirmUrl(null);
    setSavingEmail(true);
    try {
      const res = await api<{ ok: boolean; message: string; confirmUrl?: string; deliveryMode?: string }>(
        '/api/auth/profile/request-email-change',
        {
          method: 'POST',
          body: JSON.stringify({
            newEmail: newEmail.trim(),
            currentPassword: emailCurrentPassword,
          }),
        }
      );
      setEmailCurrentPassword('');
      setNewEmail('');
      if (res.confirmUrl) setEmailConfirmUrl(res.confirmUrl);
      setBanner({ type: 'ok', text: res.message });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Failed to request email change.' });
    } finally {
      setSavingEmail(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (pwdNew !== pwdConfirm) {
      setBanner({ type: 'err', text: 'New password and confirm password do not match.' });
      return;
    }
    setSavingPwd(true);
    try {
      const res = await api<{ ok: boolean; message: string }>('/api/auth/profile/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: pwdCurrent,
          newPassword: pwdNew,
          confirmNewPassword: pwdConfirm,
        }),
      });
      setPwdCurrent('');
      setPwdNew('');
      setPwdConfirm('');
      setBanner({ type: 'ok', text: res.message || 'Password updated successfully.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Failed to change password.' });
    } finally {
      setSavingPwd(false);
    }
  };

  const handleOneClickForgotPassword = async () => {
    setBanner(null);
    setSendingReset(true);
    try {
      const res = await api<{ ok: boolean; message: string }>('/api/auth/profile/one-click-forgot-password', {
        method: 'POST',
      });
      setBanner({ type: 'ok', text: res.message || 'Password reset email triggered.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Failed to trigger reset email.' });
    } finally {
      setSendingReset(false);
    }
  };

  if (loading && !profile) {
    return (
      <div className="card" style={{ padding: '32px', textAlign: 'center' }}>
        <RefreshCw className="spin" size={24} style={{ margin: '0 auto 10px' }} />
        <div>Loading your profile details...</div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header Summary */}
      <div className="card" style={{ padding: '22px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '14px',
                background: 'linear-gradient(135deg, rgba(212,175,55,0.22), rgba(14,165,233,0.18))',
                border: '1px solid rgba(212,175,55,0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#d4af37',
              }}
            >
              <UserIcon size={26} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700 }}>
                {profile?.full_name || 'My Profile'}
              </h2>
              <div style={{ fontSize: '13px', opacity: 0.78, marginTop: '3px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                <span>{profile?.email}</span>
                <span>•</span>
                <span>{profile?.role_label || profile?.role || ''}</span>
                {profile?.hotel_name ? (
                  <>
                    <span>•</span>
                    <span>Property: {profile.hotel_name}</span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <span
              className="status-badge"
              style={{
                background: profile?.email_verified ? 'rgba(16,185,129,0.16)' : 'rgba(245,158,11,0.16)',
                color: profile?.email_verified ? '#34d399' : '#fbbf24',
                border: '1px solid currentColor',
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '12px',
                fontWeight: 600,
              }}
            >
              {profile?.email_verified ? 'Email Verified' : 'Email Pending Verification'}
            </span>
            <span
              className="status-badge"
              style={{
                background: 'rgba(14,165,233,0.16)',
                color: '#38bdf8',
                border: '1px solid currentColor',
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '12px',
                fontWeight: 600,
                textTransform: 'capitalize',
              }}
            >
              Status: {profile?.status || 'active'}
            </span>
          </div>
        </div>
      </div>

      {banner && (
        <div
          role="status"
          style={{
            padding: '12px 16px',
            borderRadius: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            background: banner.type === 'ok' ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
            border: `1px solid ${banner.type === 'ok' ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'}`,
            color: banner.type === 'ok' ? '#6ee7b7' : '#fca5a5',
            fontSize: '13.5px',
          }}
        >
          {banner.type === 'ok' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Grid of Profile Action Panels */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
          gap: '18px',
        }}
      >
        {/* Card 1: Name & Mobile Number Update */}
        <form onSubmit={handleSaveDetails} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Phone size={18} style={{ color: '#d4af37' }} />
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Update Name & Mobile Number</h3>
          </div>
          <p style={{ margin: 0, fontSize: '12.5px', opacity: 0.72 }}>
            Verify your identity with your current password before modifying your display name or mobile phone number.
          </p>
          <div className="form-group">
            <label className="form-label">Full Name</label>
            <input
              type="text"
              className="form-input"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              placeholder="Enter your full name"
            />
          </div>
          <div className="form-group">
            <label className="form-label">Mobile Number</label>
            <input
              type="tel"
              className="form-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98XXXXXXXX"
            />
          </div>
          <div className="form-group">
            <label className="form-label">Current Password (Required)</label>
            <input
              type="password"
              className="form-input"
              value={detailsCurrentPassword}
              onChange={(e) => setDetailsCurrentPassword(e.target.value)}
              required
              placeholder="Enter current password"
            />
          </div>
          <button type="submit" className="btn btn-gold" disabled={savingDetails}>
            {savingDetails ? 'Saving...' : 'Save Name & Mobile'}
          </button>
        </form>

        {/* Card 2: Update Email with Verification Link */}
        <form onSubmit={handleRequestEmailChange} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Mail size={18} style={{ color: '#38bdf8' }} />
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Update Email Address</h3>
          </div>
          <p style={{ margin: 0, fontSize: '12.5px', opacity: 0.72 }}>
            Current email: <strong>{profile?.email}</strong>. Enter your new email and current password to generate a confirmation link.
          </p>
          <div className="form-group">
            <label className="form-label">New Email Address</label>
            <input
              type="email"
              className="form-input"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
              placeholder="newemail@company.com"
            />
          </div>
          <div className="form-group">
            <label className="form-label">Current Password (Required)</label>
            <input
              type="password"
              className="form-input"
              value={emailCurrentPassword}
              onChange={(e) => setEmailCurrentPassword(e.target.value)}
              required
              placeholder="Enter current password"
            />
          </div>
          <button type="submit" className="btn btn-gold" disabled={savingEmail}>
            {savingEmail ? 'Sending Verification Link...' : 'Send Email Verification Link'}
          </button>

          {emailConfirmUrl && (
            <div
              style={{
                padding: '12px',
                borderRadius: '10px',
                background: 'rgba(14,165,233,0.1)',
                border: '1px solid rgba(56,189,248,0.35)',
                fontSize: '12.5px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ fontWeight: 600, color: '#38bdf8' }}>Email Verification Link Ready:</div>
              <a
                href={emailConfirmUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#93c5fd', wordBreak: 'break-all', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                Click here to confirm your new email address <ExternalLink size={14} />
              </a>
            </div>
          )}
        </form>

        {/* Card 3: Change Password (1x Current + 2x New) */}
        <form onSubmit={handleChangePassword} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Lock size={18} style={{ color: '#a855f7' }} />
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Change Password</h3>
          </div>
          <p style={{ margin: 0, fontSize: '12.5px', opacity: 0.72 }}>
            Provide your current password once and enter your new password twice (minimum 8 characters).
          </p>
          <div className="form-group">
            <label className="form-label">Current Password</label>
            <input
              type="password"
              className="form-input"
              value={pwdCurrent}
              onChange={(e) => setPwdCurrent(e.target.value)}
              required
              placeholder="Current password"
            />
          </div>
          <div className="form-group">
            <label className="form-label">New Password</label>
            <input
              type="password"
              className="form-input"
              value={pwdNew}
              onChange={(e) => setPwdNew(e.target.value)}
              required
              minLength={8}
              placeholder="New password (min 8 chars)"
            />
          </div>
          <div className="form-group">
            <label className="form-label">Confirm New Password</label>
            <input
              type="password"
              className="form-input"
              value={pwdConfirm}
              onChange={(e) => setPwdConfirm(e.target.value)}
              required
              minLength={8}
              placeholder="Re-enter new password"
            />
          </div>
          <button type="submit" className="btn btn-gold" disabled={savingPwd}>
            {savingPwd ? 'Updating Password...' : 'Update Password'}
          </button>
        </form>

        {/* Card 4: One-Click Forgot Password & Security Info */}
        <div className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '14px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <KeyRound size={18} style={{ color: '#10b981' }} />
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>One-Click Password Recovery</h3>
            </div>
            <p style={{ margin: 0, fontSize: '12.5px', opacity: 0.78 }}>
              Send a password reset link directly to your verified email (<strong>{profile?.email}</strong>) in one click without retyping your credentials.
            </p>
            <div
              style={{
                padding: '12px',
                borderRadius: '10px',
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
                fontSize: '12.5px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.7 }}>Account Role:</span>
                <strong>{profile?.role_label || profile?.role || '-'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.7 }}>Last Login:</span>
                <span>{recentLogins[0]?.created_at ? new Date(recentLogins[0].created_at).toLocaleString() : 'Active session'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.7 }}>Member Since:</span>
                <span>{profile?.created_at ? new Date(profile.created_at).toLocaleDateString() : '-'}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-outline"
            onClick={handleOneClickForgotPassword}
            disabled={sendingReset}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '11px' }}
          >
            <ShieldCheck size={16} />
            {sendingReset ? 'Dispatching Reset Email...' : 'Send One-Click Forgot Password Link'}
          </button>
        </div>
      </div>
    </div>
  );
}
