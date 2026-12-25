import crypto from 'node:crypto';
import { Router } from 'express';
import { db, logAudit } from '../db/client.ts';
import { hashPassword, makeInitials, verifyPassword } from '../db/seed.ts';
import { requireAuth, resolveHotelId, signToken, invalidateAuthUserCache, type AuthUser, type UserRole } from '../middleware/auth.ts';
import { evaluateAndEnforceHotelSubscription } from '../services/subscriptionGuard.ts';
import {
  generateEmailVerificationLink,
  generatePasswordResetLink,
  hydrateUserFromFirestore,
  isFirebaseAdminConfigured,
  provisionFirebaseAccount,
  removeFirebaseAccount,
  verifyFirebasePasswordRest,
  verifyFirebaseToken,
} from '../services/firebaseAdmin.ts';
import { escapeHtml, sendEmailViaResend } from '../services/integrations.ts';

export const authRouter = Router();

export const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  super_admin: ['superadmin', 'superadmin-ops', 'profile'],
  admin: ['profile'],
  platform_team: ['profile'],
  developer: ['developer', 'developer-ops', 'profile'],
  owner: [
    'owner-overview', 'owner-hospitality', 'owner-workforce', 'owner-growth', 'owner-governance',
    'dashboard', 'frontdesk', 'reservations', 'rooms', 'guests', 'housekeeping',
    'restaurant', 'inventory', 'purchases', 'finance', 'staff', 'maintenance', 'reports', 'settings', 'team', 'profile'
  ],
  gm: [
    'dashboard', 'owner-hospitality', 'frontdesk', 'reservations', 'rooms', 'guests', 'housekeeping',
    'restaurant', 'inventory', 'purchases', 'finance', 'staff', 'maintenance', 'reports', 'settings', 'team', 'profile'
  ],
  manager: [
    'dashboard', 'owner-hospitality', 'frontdesk', 'reservations', 'rooms', 'guests', 'housekeeping',
    'restaurant', 'inventory', 'purchases', 'finance', 'staff', 'maintenance', 'reports', 'team', 'profile'
  ],
  front_desk: ['dashboard', 'frontdesk', 'reservations', 'rooms', 'guests', 'housekeeping', 'restaurant', 'maintenance', 'profile'],
  housekeeping: ['dashboard', 'rooms', 'housekeeping', 'maintenance', 'inventory', 'profile'],
  cleaner: ['dashboard', 'housekeeping', 'rooms', 'profile'],
  pos: ['dashboard', 'restaurant', 'inventory', 'guests', 'profile'],
  accounts: ['dashboard', 'finance', 'purchases', 'inventory', 'staff', 'reports', 'settings', 'profile'],
  staff: ['dashboard', 'frontdesk', 'housekeeping', 'restaurant', 'profile'],
};

export interface PlatformSectionPerm {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
}

const SA_PRIMARY_SECTIONS = new Set([
  'sa-dashboard', 'sa-properties', 'sa-approvals', 'sa-owners', 'sa-admins', 'sa-roles', 'sa-plans', 'sa-billing', 'sa-bookings',
]);
const SA_EXTRA_SECTIONS = new Set([
  'sa-comms', 'sa-support', 'sa-cms', 'sa-reports', 'sa-security', 'sa-extra',
]);

function resolvePlatformPermissionMap(user: AuthUser): Record<string, PlatformSectionPerm> {
  if (user.role === 'super_admin') {
    const allSaKeys = [...SA_PRIMARY_SECTIONS, ...SA_EXTRA_SECTIONS];
    return Object.fromEntries(allSaKeys.map(k => [k, { view: true, create: true, edit: true, delete: true, approve: true }]));
  }
  if (user.role === 'developer') {
    const allDevKeys = ['dev-dashboard', 'dev-code', 'dev-api', 'dev-database', 'dev-security', 'dev-devops', 'dev-observability', 'dev-cost'];
    return Object.fromEntries(allDevKeys.map(k => [k, { view: true, create: true, edit: true, delete: true, approve: true }]));
  }
  const rows = db
    .prepare('SELECT section_key, can_view, can_create, can_edit, can_delete, can_approve FROM platform_user_permissions WHERE user_id = ?')
    .all(user.id) as Array<{ section_key: string; can_view: number; can_create: number; can_edit: number; can_delete: number; can_approve: number }>;
  const out: Record<string, PlatformSectionPerm> = {};
  for (const r of rows) {
    out[r.section_key] = {
      view: Boolean(r.can_view),
      create: Boolean(r.can_create),
      edit: Boolean(r.can_edit),
      delete: Boolean(r.can_delete),
      approve: Boolean(r.can_approve),
    };
  }
  return out;
}

function resolveUserPermissions(user: AuthUser): string[] {
  if (user.role === 'admin' || user.role === 'platform_team') {
    const pMap = resolvePlatformPermissionMap(user);
    const mods: string[] = [];
    if ([...SA_PRIMARY_SECTIONS].some(k => pMap[k]?.view)) mods.push('superadmin');
    if ([...SA_EXTRA_SECTIONS].some(k => pMap[k]?.view)) mods.push('superadmin-ops');
    if (Object.entries(pMap).some(([k, v]) => k.startsWith('dev-') && v.view)) {
      mods.push('developer');
      mods.push('developer-ops');
    }
    mods.push('profile');
    return mods;
  }
  const base = [...(ROLE_PERMISSIONS[user.role] || [])];
  if (!user.hotel_id) return base;
  const overrides = db
    .prepare('SELECT module_key, can_view FROM user_module_permissions WHERE hotel_id = ? AND user_id = ?')
    .all(user.hotel_id, user.id) as Array<{ module_key: string; can_view: number }>;
  if (overrides.length === 0) return base;
  const map = new Map(overrides.map(o => [o.module_key, Boolean(o.can_view)]));
  const filtered = base.filter(mod => (map.has(mod) ? map.get(mod)! : true));
  for (const o of overrides) {
    if (o.can_view && !filtered.includes(o.module_key)) {
      filtered.push(o.module_key);
    }
  }
  return filtered;
}

function issueSessionCookie(res: import('express').Response, user: AuthUser & { session_version?: number }) {
  const exp = Date.now() + 24 * 60 * 60 * 1000;
  const token = signToken({ userId: user.id, email: user.email, role: user.role, exp, sv: user.session_version ?? 1 });
  res.cookie('gr_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production'),
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function ensureOpenShift(user: AuthUser) {
  if (!user.hotel_id) return null;
  let activeShift = db
    .prepare("SELECT * FROM shifts WHERE hotel_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
    .get(user.hotel_id);
  if (!activeShift) {
    const ins = db
      .prepare(
        `INSERT INTO shifts (hotel_id, user_id, user_name, role, shift_name, opening_float, status)
         VALUES (?, ?, ?, ?, 'Active Shift', 0, 'Open')`
      )
      .run(user.hotel_id, user.id, user.full_name, user.role);
    activeShift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(Number(ins.lastInsertRowid));
  }
  return activeShift;
}

authRouter.post('/login', async (req, res) => {
  try {
    const { email, password, idToken } = req.body as {
      email?: string;
      password?: string;
      idToken?: string;
    };

    let normalizedEmail = (email || '').trim().toLowerCase();
    let verifiedFromToken = false;
    let firebaseUid: string | null = null;
    let decodedClaims: { role?: string; hotelId?: string | null; name?: string } | undefined;

    if (idToken) {
      if (!isFirebaseAdminConfigured()) {
        res.status(500).json({ error: 'An internal error occurred.' });
        return;
      }
      const decoded = await verifyFirebaseToken(idToken);
      if (!decoded || !decoded.email) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      normalizedEmail = decoded.email.toLowerCase();
      verifiedFromToken = Boolean(decoded.email_verified);
      firebaseUid = decoded.uid;
      decodedClaims = {
        role: typeof decoded.role === 'string' ? decoded.role : undefined,
        hotelId: typeof decoded.hotelId === 'string' ? decoded.hotelId : null,
        name: typeof decoded.name === 'string' ? decoded.name : undefined,
      };
    } else if (!normalizedEmail || !password) {
      res.status(400).json({ error: 'Invalid email or password.' });
      return;
    }

    const fetchUserStmt = db.prepare(
      `SELECT u.*, h.hotel_name, h.status as hotel_status
       FROM users u
       LEFT JOIN hotels h ON h.id = u.hotel_id
       WHERE lower(u.email) = lower(?)`
    );

    let userRow = fetchUserStmt.get(normalizedEmail) as
      | (AuthUser & { password_hash: string; hotel_status: string | null })
      | undefined;

    if (!userRow && idToken && isFirebaseAdminConfigured()) {
      await hydrateUserFromFirestore(normalizedEmail, firebaseUid, undefined, decodedClaims);
      userRow = fetchUserStmt.get(normalizedEmail) as
        | (AuthUser & { password_hash: string; hotel_status: string | null })
        | undefined;
    }

    if (!userRow && !idToken && password) {
      const fbRest = await verifyFirebasePasswordRest(normalizedEmail, password);
      if (fbRest.ok) {
        await hydrateUserFromFirestore(normalizedEmail, fbRest.localId, password);
        userRow = fetchUserStmt.get(normalizedEmail) as
          | (AuthUser & { password_hash: string; hotel_status: string | null })
          | undefined;
      }
    }

    if (!userRow) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!idToken) {
      const pwCheck = await verifyPassword(password || '', userRow.password_hash);
      if (!pwCheck.valid) {
        // Fallback: user may have changed password via Firebase Reset Email or another serverless node
        const fbRest = password ? await verifyFirebasePasswordRest(normalizedEmail, password) : { ok: false };
        if (!fbRest.ok) {
          res.status(401).json({ error: 'Invalid email or password.' });
          return;
        }
        await hydrateUserFromFirestore(normalizedEmail, fbRest.localId, password);
        userRow = (fetchUserStmt.get(normalizedEmail) as unknown as typeof userRow) || userRow;
      } else if (pwCheck.needsRehash && password) {
        db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
          .run(hashPassword(password), userRow.id);
      }
    }

    if (idToken && !verifiedFromToken && !userRow.email_verified && userRow.role !== 'super_admin' && userRow.role !== 'developer') {
      res.status(403).json({ error: 'Please verify your email address before signing in.' });
      return;
    }

    if (userRow.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended or inactive. Contact your administrator.' });
      return;
    }

    if (userRow.hotel_id) {
      const subCheck = evaluateAndEnforceHotelSubscription(userRow.hotel_id);
      if (subCheck?.autoDeactivate) {
        res.status(403).json({
          error: 'Subscription expired after 1-day grace bonus. Portal auto-deactivated — contact Super Admin to renew.',
        });
        return;
      }
      const freshHotel = db.prepare('SELECT status FROM hotels WHERE id = ?').get(userRow.hotel_id) as { status: string } | undefined;
      if (!freshHotel || freshHotel.status !== 'active') {
        res.status(403).json({ error: 'Hotel portal is suspended or inactive.' });
        return;
      }
    }

    if (firebaseUid && !userRow.firebase_uid) {
      db.prepare('UPDATE users SET firebase_uid = ?, email_verified = ? WHERE id = ?').run(
        firebaseUid,
        verifiedFromToken ? 1 : userRow.email_verified,
        userRow.id
      );
    } else if (!idToken && isFirebaseAdminConfigured() && (!userRow.firebase_uid || userRow.role === 'super_admin' || userRow.role === 'developer')) {
      void provisionFirebaseAccount({
        email: userRow.email,
        password: password || undefined,
        displayName: userRow.full_name,
        role: userRow.role,
        hotelId: userRow.hotel_id,
        hotelName: userRow.hotel_name || null,
        emailVerified: Boolean(userRow.email_verified),
      })
        .then((fbRes) => {
          if (fbRes.provisioned && fbRes.uid) {
            db.prepare('UPDATE users SET firebase_uid = ? WHERE id = ?').run(fbRes.uid, userRow.id);
          }
        })
        .catch(() => {});
    }

    const { password_hash: _omit, hotel_status: _hs, ...safeUser } = userRow;
    issueSessionCookie(res, safeUser);
    const activeShift = ensureOpenShift(safeUser);

    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'localhost');
    const ua = String(req.headers['user-agent'] || 'Web Client').slice(0, 160);
    db.prepare(
      `INSERT INTO user_login_history (user_id, hotel_id, email, ip_address, device_info, status)
       VALUES (?, ?, ?, ?, ?, 'Success')`
    ).run(safeUser.id, safeUser.hotel_id, safeUser.email, ip, ua);

    logAudit(
      safeUser.hotel_id,
      'auth',
      'login',
      'User Signed In',
      `${safeUser.full_name} (${safeUser.role_label}) signed in`,
      safeUser.full_name,
      safeUser.role_label
    );

    const subAlert = safeUser.hotel_id ? evaluateAndEnforceHotelSubscription(safeUser.hotel_id) : null;

    res.json({
      user: safeUser,
      permissions: resolveUserPermissions(safeUser),
      platformPermissions: resolvePlatformPermissionMap(safeUser),
      subscriptionAlert: subAlert,
      activeShift,
    });
  } catch (err) {
    console.error('Auth login error:', err instanceof Error ? err.message : 'internal error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

authRouter.post('/forgot-password', async (req, res) => {
  try {
    const email = ((req.body?.email as string) || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }
    const user = db.prepare('SELECT email, full_name FROM users WHERE email = ?').get(email) as
      | { email: string; full_name: string }
      | undefined;

    if (user) {
      const link = await generatePasswordResetLink(user.email);
      if (link) {
        await sendEmailViaResend({
          to: user.email,
          subject: 'Reset your password',
          html: `<p>Hello ${escapeHtml(user.full_name)},</p><p>Click the link below to reset your password:</p><p><a href="${escapeHtml(link)}">Reset Password</a></p>`,
        });
      }
    }
    res.json({ ok: true, message: 'If an account matches this email, password reset instructions have been sent.' });
  } catch (err) {
    console.error('Forgot password error:', err instanceof Error ? err.message : 'internal error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

authRouter.post('/send-verification', async (req, res) => {
  try {
    const email = ((req.body?.email as string) || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }
    const link = await generateEmailVerificationLink(email);
    if (link) {
      await sendEmailViaResend({
        to: email,
        subject: 'Verify your account email',
        html: `<p>Please verify your email address to activate portal access:</p><p><a href="${escapeHtml(link)}">Verify Email Address</a></p>`,
      });
    }
    res.json({ ok: true, message: 'Verification email request processed.' });
  } catch (err) {
    console.error('Verify email error:', err instanceof Error ? err.message : 'internal error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

authRouter.post('/logout', requireAuth, (req, res) => {
  if (req.user) {
    db.prepare("UPDATE users SET session_version = COALESCE(session_version, 1) + 1, updated_at = datetime('now') WHERE id = ?")
      .run(req.user.id);
    invalidateAuthUserCache(req.user.id);
    logAudit(req.user.hotel_id, 'auth', 'logout', 'User Signed Out', `${req.user.full_name} signed out`, req.user.full_name, req.user.role_label);
  }
  res.clearCookie('gr_session', {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production'),
  });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  const hotelId = resolveHotelId(req);
  const activeShift = hotelId
    ? db.prepare("SELECT * FROM shifts WHERE hotel_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(hotelId) || null
    : null;
  const subAlert = hotelId ? evaluateAndEnforceHotelSubscription(hotelId) : null;
  res.json({
    user: req.user,
    permissions: resolveUserPermissions(req.user!),
    platformPermissions: resolvePlatformPermissionMap(req.user!),
    subscriptionAlert: subAlert,
    activeShift,
  });
});

// === UNIVERSAL MY PROFILE ENDPOINTS (SELF-SERVICE ACROSS ALL ROLES) ===
authRouter.get('/profile', requireAuth, (req, res) => {
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.initials, u.phone, u.role, u.role_label,
              u.department, u.hotel_id, h.hotel_name, u.status, u.email_verified,
              u.two_factor_enabled, u.preferred_language, u.timezone, u.created_at
       FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id WHERE u.id = ?`
    )
    .get(req.user!.id);
  const logins = db.prepare('SELECT * FROM user_login_history WHERE user_id = ? ORDER BY id DESC LIMIT 15').all(req.user!.id);
  res.json({ profile: row, logins });
});

authRouter.patch('/profile/details', requireAuth, async (req, res) => {
  const { full_name, phone, currentPassword } = req.body as { full_name?: string; phone?: string; currentPassword?: string };
  if (!currentPassword) {
    res.status(400).json({ error: 'Current password is required to save profile changes.' });
    return;
  }
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as
    | { id: number; email: string; full_name: string; password_hash: string; role: string; hotel_id: string | null }
    | undefined;
  if (!userRow || !(await verifyPassword(currentPassword, userRow.password_hash)).valid) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  const nextName = (full_name || '').trim() || userRow.full_name;
  db.prepare("UPDATE users SET full_name = ?, initials = ?, phone = COALESCE(?, phone), updated_at = datetime('now') WHERE id = ?")
    .run(nextName, makeInitials(nextName), phone ?? null, userRow.id);
  invalidateAuthUserCache(userRow.id);

  await provisionFirebaseAccount({
    email: userRow.email,
    displayName: nextName,
    role: userRow.role,
    hotelId: userRow.hotel_id,
    hotelName: req.user!.hotel_name,
  }).catch(() => {});

  logAudit(userRow.hotel_id, 'profile', 'update_details', 'Profile Updated', `${nextName} updated account name/phone`, nextName, req.user!.role_label);
  res.json({ ok: true, full_name: nextName, phone: phone ?? '' });
});

authRouter.post('/profile/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword, confirmNewPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
    confirmNewPassword?: string;
  };
  if (!currentPassword || !newPassword || newPassword.length < 6) {
    res.status(400).json({ error: 'Current password and new password (6+ chars) are required.' });
    return;
  }
  if (newPassword !== confirmNewPassword) {
    res.status(400).json({ error: 'New password and confirm password do not match.' });
    return;
  }
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as
    | { id: number; email: string; full_name: string; password_hash: string; role: string; hotel_id: string | null }
    | undefined;
  if (!userRow || !(await verifyPassword(currentPassword, userRow.password_hash)).valid) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  db.prepare("UPDATE users SET password_hash = ?, session_version = COALESCE(session_version, 1) + 1, updated_at = datetime('now') WHERE id = ?")
    .run(hashPassword(newPassword), userRow.id);
  invalidateAuthUserCache(userRow.id);

  await provisionFirebaseAccount({
    email: userRow.email,
    password: newPassword,
    displayName: userRow.full_name,
    role: userRow.role,
    hotelId: userRow.hotel_id,
    hotelName: req.user!.hotel_name,
    emailVerified: true,
  }).catch(() => {});

  logAudit(userRow.hotel_id, 'profile', 'change_password', 'Password Changed', `${userRow.email} changed account password`, userRow.full_name, req.user!.role_label);
  res.json({ ok: true, message: 'Password updated cleanly.' });
});

authRouter.post('/profile/request-email-change', requireAuth, async (req, res) => {
  const { newEmail, currentPassword } = req.body as { newEmail?: string; currentPassword?: string };
  const cleanEmail = (newEmail || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@') || !currentPassword) {
    res.status(400).json({ error: 'Valid new email and current password are required.' });
    return;
  }
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as
    | { id: number; email: string; full_name: string; password_hash: string; role: string; hotel_id: string | null }
    | undefined;
  if (!userRow || !(await verifyPassword(currentPassword, userRow.password_hash)).valid) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  if (db.prepare('SELECT id FROM users WHERE lower(email) = ? AND id != ?').get(cleanEmail, userRow.id)) {
    res.status(409).json({ error: 'That email address is already registered to another account.' });
    return;
  }

  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  db.prepare('DELETE FROM pending_email_changes WHERE user_id = ?').run(userRow.id);
  db.prepare('INSERT INTO pending_email_changes (token, user_id, new_email, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, userRow.id, cleanEmail, expiresAt);

  const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const confirmUrl = `${appUrl}/api/auth/confirm-email-change?token=${token}`;

  const mailRes = await sendEmailViaResend({
    to: cleanEmail,
    subject: 'Verify Your New Account Email',
    html: `<p>Hello ${escapeHtml(userRow.full_name)},</p><p>Click the link below within 15 minutes to verify and apply your new account email (<strong>${escapeHtml(cleanEmail)}</strong>):</p><p><a href="${escapeHtml(confirmUrl)}">Verify &amp; Update Email</a></p>`,
  });

  res.json({
    ok: true,
    emailSent: mailRes.sent,
    confirmUrl,
    message: mailRes.sent
      ? `Verification email sent to ${cleanEmail}.`
      : 'Verification link generated — click confirm below to verify and apply your new email.',
  });
});

authRouter.get('/confirm-email-change', async (req, res) => {
  const token = String(req.query.token || '').trim();
  const pending = db.prepare('SELECT * FROM pending_email_changes WHERE token = ?').get(token) as
    | { token: string; user_id: number; new_email: string; expires_at: string }
    | undefined;
  if (!pending || Date.parse(pending.expires_at) < Date.now()) {
    res.status(400).send('<h2>Verification link expired or invalid.</h2>');
    return;
  }
  db.prepare("UPDATE users SET email = ?, email_verified = 1, updated_at = datetime('now') WHERE id = ?")
    .run(pending.new_email, pending.user_id);
  invalidateAuthUserCache(pending.user_id);
  db.prepare('DELETE FROM pending_email_changes WHERE token = ?').run(token);

  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(pending.user_id) as {
    email: string; full_name: string; role: string; hotel_id: string | null;
  } | undefined;
  if (u) {
    await provisionFirebaseAccount({
      email: u.email,
      displayName: u.full_name,
      role: u.role,
      hotelId: u.hotel_id,
      hotelName: null,
      emailVerified: true,
    }).catch(() => {});
  }

  res.redirect('/?email_updated=1');
});

authRouter.post('/profile/one-click-forgot-password', requireAuth, async (req, res) => {
  const email = req.user!.email;
  const link = await generatePasswordResetLink(email);
  let sent = false;
  if (link) {
    const out = await sendEmailViaResend({
      to: email,
      subject: 'Password Reset Request',
      html: `<p>Hello ${escapeHtml(req.user!.full_name)},</p><p><a href="${escapeHtml(link)}">Click here to reset your password</a></p>`,
    });
    sent = out.sent;
  }
  res.json({ ok: true, sent, message: `Password reset email triggered for ${email}.` });
});

// Self-service account deletion / PII anonymization flow
authRouter.delete('/profile', requireAuth, async (req, res) => {
  const { currentPassword } = req.body as { currentPassword?: string };
  if (!currentPassword) {
    res.status(400).json({ error: 'Current password is required to delete your account.' });
    return;
  }
  if (req.user!.role === 'super_admin') {
    res.status(403).json({ error: 'Primary Super Admin cannot self-delete without transferring platform ownership.' });
    return;
  }
  const userRow = db.prepare('SELECT id, firebase_uid, email, password_hash, hotel_id FROM users WHERE id = ?').get(req.user!.id) as
    | { id: number; firebase_uid: string | null; email: string; password_hash: string; hotel_id: string | null }
    | undefined;
  if (!userRow || !(await verifyPassword(currentPassword, userRow.password_hash)).valid) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  await removeFirebaseAccount(userRow.firebase_uid, userRow.email).catch(() => {});
  const anonEmail = `deleted_${userRow.id}_${Date.now()}@anonymized.local`;
  db.prepare(
    `UPDATE users SET
      email = ?, full_name = 'Deleted User', initials = 'DU', phone = '',
      firebase_uid = NULL, status = 'inactive', email_verified = 0,
      password_hash = ?, session_version = COALESCE(session_version, 1) + 1,
      updated_at = datetime('now')
     WHERE id = ?`
  ).run(anonEmail, hashPassword(crypto.randomBytes(24).toString('hex')), userRow.id);

  invalidateAuthUserCache(userRow.id);
  logAudit(userRow.hotel_id, 'profile', 'delete_account', 'Account Deleted & Anonymized', `User #${userRow.id} PII removed`, 'Self-Service', req.user!.role_label);
  res.clearCookie('gr_session', {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production'),
  });
  res.json({ ok: true, message: 'Account data has been anonymized and deleted.' });
});

authRouter.get('/shifts', requireAuth, (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.json({ shifts: [] });
    return;
  }
  const shifts = db.prepare('SELECT * FROM shifts WHERE hotel_id = ? ORDER BY id DESC LIMIT 20').all(hotelId);
  res.json({ shifts });
});

authRouter.post('/shifts/open', requireAuth, (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.status(400).json({ error: 'Hotel context required' });
    return;
  }
  const existing = db.prepare("SELECT id FROM shifts WHERE hotel_id = ? AND status = 'Open'").get(hotelId);
  if (existing) {
    res.status(409).json({ error: 'Close the current open shift before opening a new one' });
    return;
  }
  const { shift_name, opening_float } = req.body as { shift_name?: string; opening_float?: number };
  const floatAmt = Number(opening_float ?? 0);
  const name = shift_name?.trim() || 'Regular Shift';
  const ins = db
    .prepare(
      `INSERT INTO shifts (hotel_id, user_id, user_name, role, shift_name, opening_float, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Open')`
    )
    .run(hotelId, req.user!.id, req.user!.full_name, req.user!.role, name, floatAmt);

  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(Number(ins.lastInsertRowid));
  logAudit(hotelId, 'finance', 'shift_open', 'Cashier Shift Opened', `${name} opened with ₹${floatAmt} float`, req.user!.full_name, req.user!.role_label);
  res.status(201).json({ shift });
});

authRouter.post('/shifts/close', requireAuth, (req, res) => {
  const hotelId = resolveHotelId(req);
  if (!hotelId) {
    res.status(400).json({ error: 'Hotel context required' });
    return;
  }
  const active = db
    .prepare("SELECT * FROM shifts WHERE hotel_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1")
    .get(hotelId) as
    | { id: number; shift_name: string; opening_float: number; cash_collected: number; petty_cash_out: number }
    | undefined;

  if (!active) {
    res.status(404).json({ error: 'No active open shift found' });
    return;
  }

  const { counted_cash, notes, next_shift_name, next_opening_float } = req.body as {
    counted_cash?: number;
    notes?: string;
    next_shift_name?: string;
    next_opening_float?: number;
  };

  const expectedCash = active.opening_float + active.cash_collected - active.petty_cash_out;
  const counted = Number(counted_cash ?? expectedCash);
  const variance = counted - expectedCash;

  db.prepare(
    `UPDATE shifts SET status = 'Closed', closed_at = datetime('now'), counted_cash = ?, variance = ?, notes = ? WHERE id = ?`
  ).run(counted, variance, notes || 'Shift handover completed', active.id);

  logAudit(
    hotelId,
    'finance',
    'shift_close',
    'Shift Handover Completed',
    `${active.shift_name} closed. Expected ₹${expectedCash}, Counted ₹${counted}, Variance ₹${variance}`,
    req.user!.full_name,
    req.user!.role_label
  );

  let nextShift = null;
  if (next_shift_name) {
    const floatVal = Number(next_opening_float ?? counted);
    const ins = db
      .prepare(
        `INSERT INTO shifts (hotel_id, user_id, user_name, role, shift_name, opening_float, status)
         VALUES (?, ?, ?, ?, ?, ?, 'Open')`
      )
      .run(hotelId, req.user!.id, req.user!.full_name, req.user!.role, next_shift_name.trim(), floatVal);
    nextShift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(Number(ins.lastInsertRowid));
  }

  const closedShift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(active.id);
  res.json({ closedShift, nextShift });
});
