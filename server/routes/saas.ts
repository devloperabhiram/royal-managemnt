import { Router } from 'express';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { db, logAudit } from '../db/client.ts';
import { deleteHotelSafely, deleteUserByEmailSafely, deleteUserSafely } from '../db/cleanup.ts';
import { hashPassword, makeInitials, provisionCleanRoomsForHotel } from '../db/seed.ts';
import { requireAuth, requirePlatformAccess, requirePlatformAccessAny, requireRoles, invalidateAuthUserCache, type UserRole } from '../middleware/auth.ts';
import { invalidateSubscriptionCache } from '../services/subscriptionGuard.ts';
import {
  generateEmailVerificationLink,
  hydrateAllSaasRecordsFromFirestore,
  isFirebaseAdminConfigured,
  isFirebaseClientConfigured,
  provisionFirebaseAccount,
  removeFirebaseAccount,
  removeHotelFromFirebase,
  syncFirebaseUserStatus,
  syncHotelDocToFirebase,
  syncUserPermissionsToFirestore,
} from '../services/firebaseAdmin.ts';
import {
  escapeHtml,
  isN8nConfigured,
  isResendConfigured,
  isSupabaseConfigured,
  listSupabaseFiles,
  sendEmailViaResend,
  triggerN8nAutomation,
  uploadFileToSupabase,
} from '../services/integrations.ts';

export const saasRouter = Router();
saasRouter.use(requireAuth);

const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Platform Admin',
  platform_team: 'Platform Team',
  developer: 'System Developer',
  owner: 'Hotel Owner',
  gm: 'General Manager',
  manager: 'Hotel Manager',
  front_desk: 'Front Desk',
  housekeeping: 'Housekeeping Lead',
  pos: 'Restaurant / POS',
  accounts: 'Accounts',
  cleaner: 'Room Attendant / Cleaner',
  staff: 'Hotel Staff',
};

// --- SUPER ADMIN: HOTELS & OWNERS MANAGEMENT ---
saasRouter.get('/superadmin/overview', requirePlatformAccess('sa-dashboard', 'view'), async (_req, res) => {
  await hydrateAllSaasRecordsFromFirestore(true);
  const hotels = db
    .prepare(
      `WITH page_hotels AS (
         SELECT * FROM hotels ORDER BY created_at DESC LIMIT 250
       )
       SELECT ph.*,
         COALESCE(r.c, 0) as room_count,
         COALESCE(u.c, 0) as user_count,
         COALESCE(res.c, 0) as booking_count
       FROM page_hotels ph
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM rooms GROUP BY hotel_id) r ON r.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM users GROUP BY hotel_id) u ON u.hotel_id = ph.id
       LEFT JOIN (SELECT hotel_id, COUNT(*) as c FROM reservations GROUP BY hotel_id) res ON res.hotel_id = ph.id
       ORDER BY ph.created_at DESC`
    )
    .all();

  const users = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.initials, u.role, u.role_label,
              u.department, u.hotel_id, h.hotel_name, u.status, u.email_verified, u.created_by, u.created_at
       FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id
       ORDER BY u.id DESC LIMIT 250`
    )
    .all();

  res.json({ hotels, users });
});

saasRouter.post('/superadmin/hotels', requirePlatformAccess('sa-properties', 'create'), async (req, res) => {
  try {
    const {
      hotel_name,
      branch_name,
      owner_name,
      owner_email,
      owner_password,
      owner_confirm_password,
      confirm_password,
      total_rooms,
      plan,
      gstin,
      address,
      phone,
      subscription_days,
    } = req.body as Record<string, string | number>;

    const cleanName = String(hotel_name || '').trim();
    const cleanEmail = String(owner_email || '').trim().toLowerCase();
    const cleanOwner = String(owner_name || '').trim();
    const rawPass = String(owner_password || '');
    const confirmRaw = owner_confirm_password !== undefined ? String(owner_confirm_password) : confirm_password !== undefined ? String(confirm_password) : undefined;

    if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanOwner || rawPass.length < 6) {
      res.status(400).json({ error: 'Hotel name, owner name, valid email, and initial password (6+ chars) are required.' });
      return;
    }
    if (confirmRaw !== undefined && rawPass !== confirmRaw) {
      res.status(400).json({ error: 'Initial password and confirm initial password do not match.' });
      return;
    }

    if (process.env.VERCEL === '1') {
      await hydrateAllSaasRecordsFromFirestore(true);
    }

    const existingUser = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail);
    if (existingUser) {
      res.status(409).json({ error: 'An account with this owner email already exists.' });
      return;
    }

    const hotelId = `HTL-${Date.now().toString(36).toUpperCase()}`;
    const today = new Date().toISOString().slice(0, 10);
    const roomCount = Math.max(0, Number(total_rooms || 0));

    // Provision Firebase Auth + Firestore if configured
    const fbResult = await provisionFirebaseAccount({
      email: cleanEmail,
      password: rawPass,
      displayName: cleanOwner,
      role: 'owner',
      roleLabel: 'Hotel Owner',
      department: 'Ownership',
      hotelId,
      hotelName: cleanName,
      emailVerified: true,
    });

    const subDays = Math.max(1, Number(subscription_days || 30));
    const subStart = new Date();
    const subExp = new Date(subStart.getTime() + subDays * 86400_000);

    db.prepare(
      `INSERT INTO hotels (id, hotel_name, branch_name, address, phone, email, gstin, business_date, total_rooms, plan, owner_uid, owner_email, owner_name, status, verified, subscription_started_at, subscription_expires_at, subscription_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, 'active')`
    ).run(
      hotelId,
      cleanName,
      String(branch_name || 'Main Property'),
      String(address || ''),
      String(phone || ''),
      cleanEmail,
      String(gstin || ''),
      today,
      roomCount,
      String(plan || 'Enterprise SaaS'),
      fbResult.uid,
      cleanEmail,
      cleanOwner,
      subStart.toISOString(),
      subExp.toISOString()
    );

    db.prepare(
      `INSERT INTO saas_subscription_history (hotel_id, action, days_added, previous_expiry, new_expiry, performed_by, notes)
       VALUES (?, 'created', ?, '', ?, ?, ?)`
    ).run(hotelId, subDays, subExp.toISOString(), req.user!.email, `Initial ${subDays}-day subscription created`);

    db.prepare(
      `INSERT INTO users (firebase_uid, email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
       VALUES (?, ?, ?, ?, ?, 'owner', 'Hotel Owner', 'Ownership', ?, 'active', 1, ?)`
    ).run(fbResult.uid, cleanEmail, hashPassword(rawPass), cleanOwner, makeInitials(cleanOwner), hotelId, req.user!.email);

    if (roomCount > 0) {
      provisionCleanRoomsForHotel(hotelId, roomCount);
    }

    await syncHotelDocToFirebase({
      id: hotelId,
      hotel_name: cleanName,
      branch_name: String(branch_name || 'Main Property'),
      address: String(address || ''),
      phone: String(phone || ''),
      email: cleanEmail,
      gstin: String(gstin || ''),
      plan: String(plan || 'Enterprise SaaS'),
      owner_uid: fbResult.uid,
      owner_email: cleanEmail,
      owner_name: cleanOwner,
      status: 'active',
      verified: 1,
      total_rooms: roomCount,
      subscription_started_at: subStart.toISOString(),
      subscription_expires_at: subExp.toISOString(),
      subscription_status: 'active',
    });

    // Send Welcome + Verification email via Resend if configured (best-effort)
    if (isResendConfigured()) {
      const verifyHtml = fbResult.verifyLink
        ? `<p><a href="${escapeHtml(fbResult.verifyLink)}">Verify Email Address</a></p>`
        : '';
      await sendEmailViaResend({
        to: cleanEmail,
        subject: `Welcome to ${cleanName} — Owner Portal Ready`,
        html: `<h2>Welcome, ${escapeHtml(cleanOwner)}</h2><p>Your property portal for <strong>${escapeHtml(cleanName)}</strong> (${escapeHtml(hotelId)}) is now active.</p>${verifyHtml}`,
      }).catch(() => {});
    }

    // Trigger n8n automation if configured (best-effort)
    await triggerN8nAutomation('hotel.created', {
      hotelId,
      hotelName: cleanName,
      ownerEmail: cleanEmail,
      totalRooms: roomCount,
    }).catch(() => {});

    logAudit(hotelId, 'superadmin', 'create_hotel', `Hotel Created: ${cleanName}`, `Owner ${cleanOwner} (${cleanEmail}) • ${roomCount} rooms`, req.user!.full_name, req.user!.role_label);

    const hotel = db.prepare('SELECT * FROM hotels WHERE id = ?').get(hotelId);
    res.status(201).json({ hotel, firebaseProvisioned: fbResult.provisioned });
  } catch (err) {
    console.error('Create hotel error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

saasRouter.patch('/superadmin/hotels/:id', requirePlatformAccess('sa-properties', 'edit'), async (req, res) => {
  try {
    const id = req.params.id;
    const existing = db.prepare('SELECT * FROM hotels WHERE id = ?').get(id) as
      | {
          id: string;
          hotel_name: string;
          branch_name: string;
          owner_email: string;
          owner_name: string;
          status: string;
          verified: number;
          total_rooms: number;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Hotel not found' });
      return;
    }

    const { hotel_name, branch_name, status, verified, plan, gstin, address, phone } = req.body as Record<string, string | number | boolean>;

    db.prepare(
      `UPDATE hotels SET
        hotel_name = COALESCE(?, hotel_name),
        branch_name = COALESCE(?, branch_name),
        status = COALESCE(?, status),
        verified = COALESCE(?, verified),
        plan = COALESCE(?, plan),
        gstin = COALESCE(?, gstin),
        address = COALESCE(?, address),
        phone = COALESCE(?, phone),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      hotel_name !== undefined ? String(hotel_name) : null,
      branch_name !== undefined ? String(branch_name) : null,
      status !== undefined ? String(status) : null,
      verified !== undefined ? (verified ? 1 : 0) : null,
      plan !== undefined ? String(plan) : null,
      gstin !== undefined ? String(gstin) : null,
      address !== undefined ? String(address) : null,
      phone !== undefined ? String(phone) : null,
      id
    );

    const updated = db.prepare('SELECT * FROM hotels WHERE id = ?').get(id) as typeof existing;
    invalidateSubscriptionCache(id);
    invalidateAuthUserCache(undefined, id);
    await syncHotelDocToFirebase(updated);
    logAudit(id, 'superadmin', 'update_hotel', `Hotel Updated: ${updated.hotel_name}`, `Status: ${updated.status}, Verified: ${Boolean(updated.verified)}`, req.user!.full_name, req.user!.role_label);
    res.json({ hotel: updated });
  } catch (err) {
    console.error('Update hotel error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

async function findUserForMutation(idParam: string | number, emailHint?: string, hotelIdScope?: string | null) {
  const cleanHint = (emailHint || '').trim().toLowerCase();
  const numId = Number(idParam);
  const queryRow = () => {
    if (cleanHint) {
      return hotelIdScope
        ? db.prepare('SELECT u.*, h.hotel_name FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id WHERE lower(u.email) = lower(?) AND u.hotel_id = ?').get(cleanHint, hotelIdScope)
        : db.prepare('SELECT u.*, h.hotel_name FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id WHERE lower(u.email) = lower(?)').get(cleanHint);
    }
    return hotelIdScope
      ? db.prepare('SELECT u.*, h.hotel_name FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id WHERE u.id = ? AND u.hotel_id = ?').get(numId, hotelIdScope)
      : db.prepare('SELECT u.*, h.hotel_name FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id WHERE u.id = ?').get(numId);
  };
  let found = queryRow();
  if (!found && isFirebaseAdminConfigured()) {
    await hydrateAllSaasRecordsFromFirestore(true);
    found = queryRow();
  }
  return found as
    | {
        id: number;
        firebase_uid: string | null;
        email: string;
        full_name: string;
        role: UserRole;
        role_label: string;
        hotel_id: string | null;
        hotel_name: string | null;
        status: string;
        email_verified: number;
      }
    | undefined;
}

saasRouter.delete('/superadmin/hotels/:id', requirePlatformAccess('sa-properties', 'delete'), async (req, res) => {
  try {
    const id = req.params.id;
    const hotelUsers = db.prepare('SELECT firebase_uid, email FROM users WHERE hotel_id = ?').all(id) as Array<{
      firebase_uid: string | null;
      email: string;
    }>;
    for (const u of hotelUsers) {
      await removeFirebaseAccount(u.firebase_uid, u.email);
      invalidateAuthUserCache(undefined, id, u.email);
    }
    await removeHotelFromFirebase(id);
    deleteHotelSafely(id);
    invalidateSubscriptionCache(id);
    invalidateAuthUserCache(undefined, id);
    logAudit(null, 'superadmin', 'delete_hotel', `Hotel Deleted: ${id}`, 'Removed tenant and associated accounts', req.user!.full_name, req.user!.role_label);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete hotel error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

// Super Admin / Authorized Admin: Full User Management (create/edit/suspend/activate/verify/delete users)
saasRouter.post('/superadmin/users', requirePlatformAccessAny(['sa-owners', 'sa-admins'], 'create'), async (req, res) => {
  try {
    const {
      email, password, confirm_password, full_name, role, hotel_id, department, custom_role_name, permissions,
    } = req.body as {
      email?: string;
      password?: string;
      confirm_password?: string;
      full_name?: string;
      role?: string;
      hotel_id?: string | null;
      department?: string;
      custom_role_name?: string;
      permissions?: Array<{
        section_key: string;
        can_view?: boolean;
        can_create?: boolean;
        can_edit?: boolean;
        can_delete?: boolean;
        can_approve?: boolean;
      }>;
    };
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (full_name || '').trim();
    const userRole = (role || 'owner') as UserRole;
    if (userRole === 'super_admin' && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only a Super Admin may provision another Super Admin account.' });
      return;
    }

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanName || !password || password.length < 6) {
      res.status(400).json({ error: 'Valid email, full name, and initial password (6+ chars) are required.' });
      return;
    }
    if (confirm_password !== undefined && password !== confirm_password) {
      res.status(400).json({ error: 'Initial password and confirm initial password do not match.' });
      return;
    }
    if (userRole === 'owner' && !hotel_id) {
      res.status(400).json({ error: 'Please select a Hotel Property to assign to this Owner account.' });
      return;
    }
    if (process.env.VERCEL === '1') {
      await hydrateAllSaasRecordsFromFirestore(true);
    }
    if (db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail)) {
      res.status(409).json({ error: 'User with this email already exists.' });
      return;
    }

    const effectiveHotelId = userRole === 'owner' ? hotel_id || null : null;
    let hotelName: string | null = null;
    if (effectiveHotelId) {
      const h = db.prepare('SELECT hotel_name FROM hotels WHERE id = ?').get(effectiveHotelId) as { hotel_name: string } | undefined;
      if (!h) {
        res.status(404).json({ error: 'Selected hotel not found.' });
        return;
      }
      hotelName = h.hotel_name;
    }

    const roleLabel = custom_role_name?.trim() || ROLE_LABELS[userRole] || userRole;
    const deptLabel = department?.trim() || (userRole === 'developer' ? 'Engineering' : userRole === 'owner' ? 'Ownership' : 'Platform Operations');

    const fb = await provisionFirebaseAccount({
      email: cleanEmail,
      password,
      displayName: cleanName,
      role: userRole,
      roleLabel,
      department: deptLabel,
      hotelId: effectiveHotelId,
      hotelName,
      emailVerified: true,
    });

    const ins = db
      .prepare(
        `INSERT INTO users (firebase_uid, email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?)`
      )
      .run(
        fb.uid,
        cleanEmail,
        hashPassword(password),
        cleanName,
        makeInitials(cleanName),
        userRole,
        roleLabel,
        deptLabel,
        effectiveHotelId,
        req.user!.email
      );

    const createdId = Number(ins.lastInsertRowid);
    // Ensure Admin / Platform Team gets at least sa-dashboard view if no permission boxes were sent
    let effectivePerms = Array.isArray(permissions) ? permissions : [];
    if ((userRole === 'admin' || userRole === 'platform_team') && !effectivePerms.some(p => p.can_view)) {
      effectivePerms = [
        { section_key: 'sa-dashboard', can_view: true, can_create: false, can_edit: false, can_delete: false, can_approve: false },
      ];
    }

    if (effectivePerms.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO platform_user_permissions (user_id, section_key, custom_role_name, can_view, can_create, can_edit, can_delete, can_approve, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id, section_key) DO UPDATE SET
           custom_role_name = excluded.custom_role_name,
           can_view = excluded.can_view,
           can_create = excluded.can_create,
           can_edit = excluded.can_edit,
           can_delete = excluded.can_delete,
           can_approve = excluded.can_approve,
           updated_at = datetime('now')`
      );
      for (const p of effectivePerms) {
        stmt.run(
          createdId,
          p.section_key,
          custom_role_name || '',
          p.can_view ? 1 : 0,
          p.can_create ? 1 : 0,
          p.can_edit ? 1 : 0,
          p.can_delete ? 1 : 0,
          p.can_approve ? 1 : 0
        );
      }
      await syncUserPermissionsToFirestore(cleanEmail, custom_role_name || '', effectivePerms);
    }

    await triggerN8nAutomation('user.created', { email: cleanEmail, role: userRole, hotelId: effectiveHotelId }).catch(() => {});

    const created = db
      .prepare('SELECT id, firebase_uid, email, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_at FROM users WHERE id = ?')
      .get(createdId);
    res.status(201).json({ user: created, firebaseProvisioned: fb.provisioned });
  } catch (err) {
    console.error('Create user error:', err instanceof Error ? err.message : 'error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

saasRouter.patch('/superadmin/users/:id', requirePlatformAccessAny(['sa-owners', 'sa-admins'], 'edit'), async (req, res) => {
  try {
    const emailHint = typeof req.query.email === 'string' ? req.query.email : (req.body as Record<string, string>)?.email;
    const existing = await findUserForMutation(req.params.id, emailHint);

    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const id = existing.id;

    const { full_name, role, status, email_verified, password, confirm_password, hotel_id } = req.body as {
      full_name?: string;
      role?: UserRole;
      status?: string;
      email_verified?: boolean;
      password?: string;
      confirm_password?: string;
      hotel_id?: string | null;
    };

    if ((existing.role === 'super_admin' || role === 'super_admin') && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can modify a Super Admin role.' });
      return;
    }
    if (password !== undefined && password !== '') {
      if (password.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      if (confirm_password !== undefined && password !== confirm_password) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }
    }

    const nextRole = role ?? existing.role;
    const nextStatus = status ?? existing.status;
    const nextVerified = email_verified !== undefined ? (email_verified ? 1 : 0) : existing.email_verified;
    const nextHotelId = hotel_id !== undefined ? (hotel_id || null) : existing.hotel_id;
    const nextName = full_name !== undefined && full_name.trim() ? full_name.trim() : existing.full_name;
    const nextRoleLabel = ROLE_LABELS[nextRole] || nextRole;

    db.prepare(
      `UPDATE users SET
        full_name = ?,
        initials = ?,
        role = ?,
        role_label = ?,
        status = ?,
        email_verified = ?,
        hotel_id = ?,
        password_hash = COALESCE(?, password_hash),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextName,
      makeInitials(nextName),
      nextRole,
      nextRoleLabel,
      nextStatus,
      nextVerified,
      nextHotelId,
      password && password.length >= 6 ? hashPassword(password) : null,
      id
    );

    const hRow = nextHotelId
      ? (db.prepare('SELECT hotel_name FROM hotels WHERE id = ?').get(nextHotelId) as { hotel_name: string } | undefined)
      : undefined;

    await syncFirebaseUserStatus({
      uid: existing.firebase_uid,
      email: existing.email,
      fullName: nextName,
      ...(password && password.length >= 6 ? { password } : {}),
      role: nextRole,
      roleLabel: nextRoleLabel,
      hotelId: nextHotelId,
      hotelName: hRow?.hotel_name || null,
      status: nextStatus,
      emailVerified: Boolean(nextVerified),
    });

    invalidateAuthUserCache(id, undefined, existing.email);
    logAudit(nextHotelId, 'superadmin', 'update_user', `Account Updated: ${existing.email}`, `Role: ${nextRole}, Status: ${nextStatus}`, req.user!.full_name, req.user!.role_label);

    const updated = db
      .prepare('SELECT u.id, u.email, u.full_name, u.role, u.role_label, u.hotel_id, h.hotel_name, u.status, u.email_verified FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id WHERE u.id = ?')
      .get(id);
    res.json({ user: updated });
  } catch (err) {
    console.error('Update user error:', err instanceof Error ? err.message : 'error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

saasRouter.delete('/superadmin/users/:id', requirePlatformAccessAny(['sa-owners', 'sa-admins'], 'delete'), async (req, res) => {
  try {
    const emailHint = String(req.query.email || (req.body as Record<string, string> | undefined)?.email || '').trim().toLowerCase();
    if (emailHint && emailHint === req.user!.email.toLowerCase()) {
      res.status(400).json({ error: 'Cannot delete your own active session account.' });
      return;
    }
    const existing = await findUserForMutation(req.params.id, emailHint);
    if (!existing) {
      if (emailHint) {
        await removeFirebaseAccount(null, emailHint);
        deleteUserByEmailSafely(emailHint);
        invalidateAuthUserCache(undefined, undefined, emailHint);
        res.json({ ok: true });
        return;
      }
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (existing.id === req.user!.id || existing.email.toLowerCase() === req.user!.email.toLowerCase()) {
      res.status(400).json({ error: 'Cannot delete your own active session account.' });
      return;
    }
    if (existing.role === 'super_admin' && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can delete a Super Admin account.' });
      return;
    }
    await removeFirebaseAccount(existing.firebase_uid, existing.email);
    deleteUserSafely(existing.id);
    deleteUserByEmailSafely(existing.email);
    invalidateAuthUserCache(existing.id, undefined, existing.email);
    logAudit(existing.hotel_id, 'superadmin', 'delete_user', `Account Deleted: ${existing.email}`, `Role: ${existing.role}`, req.user!.full_name, req.user!.role_label);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

saasRouter.post('/superadmin/users/:id/resend-verification', requirePlatformAccess('sa-owners', 'edit'), async (req, res) => {
  try {
    const u = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(Number(req.params.id)) as
      | { email: string; full_name: string }
      | undefined;
    if (!u) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const link = await generateEmailVerificationLink(u.email);
    const emailRes = await sendEmailViaResend({
      to: u.email,
      subject: 'Account Email Verification',
      html: `<p>Hello ${escapeHtml(u.full_name)},</p><p>${link ? `<a href="${escapeHtml(link)}">Click here to verify your email</a>` : 'Your account verification has been requested by the platform administrator.'}</p>`,
    });
    res.json({ ok: true, emailDispatched: emailRes.sent });
  } catch (err) {
    console.error('Verification dispatch error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

// --- TENANT TEAM HIERARCHY (OWNER -> GM/MANAGER -> STAFF/CLEANER/DESK) ---
const ALLOWED_SUB_ROLES: Record<string, UserRole[]> = {
  owner: ['gm', 'manager', 'front_desk', 'housekeeping', 'pos', 'accounts', 'cleaner', 'staff'],
  gm: ['manager', 'front_desk', 'housekeeping', 'pos', 'accounts', 'cleaner', 'staff'],
  manager: ['front_desk', 'housekeeping', 'pos', 'accounts', 'cleaner', 'staff'],
};

saasRouter.get('/team', requireRoles('owner', 'gm', 'manager'), async (req, res) => {
  if (process.env.VERCEL === '1') {
    await hydrateAllSaasRecordsFromFirestore(true);
  }
  const hotelId = req.user!.hotel_id;
  const members = db
    .prepare(
      `SELECT id, email, full_name, initials, role, role_label, department, status, email_verified, created_by, created_at
       FROM users WHERE hotel_id = ? ORDER BY id DESC`
    )
    .all(hotelId);
  res.json({ members, allowedRoles: ALLOWED_SUB_ROLES[req.user!.role] || [] });
});

saasRouter.post('/team', requireRoles('owner', 'gm', 'manager'), async (req, res) => {
  try {
    const hotelId = req.user!.hotel_id;
    if (!hotelId) {
      res.status(400).json({ error: 'No property assigned to your account.' });
      return;
    }
    const { email, password, confirm_password, full_name, role, department } = req.body as Record<string, string>;
    const allowed = ALLOWED_SUB_ROLES[req.user!.role] || [];
    const targetRole = role as UserRole;

    if (!allowed.includes(targetRole)) {
      res.status(403).json({ error: 'You are not permitted to create accounts with that role.' });
      return;
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (full_name || '').trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanName || !password || password.length < 6) {
      res.status(400).json({ error: 'Name, valid email, and initial password (6+ chars) are required.' });
      return;
    }
    if (confirm_password !== undefined && password !== confirm_password) {
      res.status(400).json({ error: 'Initial password and confirm initial password do not match.' });
      return;
    }
    if (process.env.VERCEL === '1') {
      await hydrateAllSaasRecordsFromFirestore(true);
    }
    if (db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const fb = await provisionFirebaseAccount({
      email: cleanEmail,
      password,
      displayName: cleanName,
      role: targetRole,
      roleLabel: ROLE_LABELS[targetRole],
      department: department || 'Hotel Operations',
      hotelId,
      hotelName: req.user!.hotel_name,
      emailVerified: true,
    });

    const ins = db
      .prepare(
        `INSERT INTO users (firebase_uid, email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?)`
      )
      .run(
        fb.uid,
        cleanEmail,
        hashPassword(password),
        cleanName,
        makeInitials(cleanName),
        targetRole,
        ROLE_LABELS[targetRole],
        department || 'Hotel Operations',
        hotelId,
        req.user!.email
      );

    if (isResendConfigured()) {
      await sendEmailViaResend({
        to: cleanEmail,
        subject: `Staff Portal Access — ${req.user!.hotel_name}`,
        html: `<p>Hello ${escapeHtml(cleanName)},</p><p>You have been granted <strong>${escapeHtml(ROLE_LABELS[targetRole])}</strong> access to <strong>${escapeHtml(req.user!.hotel_name)}</strong>.</p>`,
      }).catch(() => {});
    }

    logAudit(hotelId, 'team', 'create_member', `Team Account Created: ${cleanName}`, `${ROLE_LABELS[targetRole]} (${cleanEmail})`, req.user!.full_name, req.user!.role_label);

    const created = db
      .prepare('SELECT id, email, full_name, initials, role, role_label, department, status, email_verified, created_at FROM users WHERE id = ?')
      .get(Number(ins.lastInsertRowid));
    res.status(201).json({ member: created });
  } catch (err) {
    console.error('Team create error:', err);
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

saasRouter.patch('/team/:id', requireRoles('owner', 'gm', 'manager'), async (req, res) => {
  try {
    const hotelId = req.user!.hotel_id;
    const emailHint = typeof req.query.email === 'string' ? req.query.email : (req.body as Record<string, string>)?.email;
    const target = await findUserForMutation(req.params.id, emailHint, hotelId);

    if (!target) {
      res.status(404).json({ error: 'Team member not found in your property' });
      return;
    }
    const id = target.id;
    const allowed = ALLOWED_SUB_ROLES[req.user!.role] || [];
    if (!allowed.includes(target.role)) {
      res.status(403).json({ error: 'Cannot modify a higher or equal authority role.' });
      return;
    }

    const { status, role, full_name, password, confirm_password } = req.body as {
      status?: string;
      role?: UserRole;
      full_name?: string;
      password?: string;
      confirm_password?: string;
    };
    if (password !== undefined && password !== '') {
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }
      if (confirm_password !== undefined && password !== confirm_password) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }
    }

    const nextRole = role && allowed.includes(role) ? role : target.role;
    const nextStatus = status ?? target.status;
    const nextName = full_name !== undefined && full_name.trim() ? full_name.trim() : target.full_name;
    const nextRoleLabel = ROLE_LABELS[nextRole] || nextRole;

    db.prepare(
      `UPDATE users SET
        full_name = ?, initials = ?, status = ?, role = ?, role_label = ?,
        password_hash = COALESCE(?, password_hash),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextName,
      makeInitials(nextName),
      nextStatus,
      nextRole,
      nextRoleLabel,
      password && password.length >= 6 ? hashPassword(password) : null,
      id
    );

    await syncFirebaseUserStatus({
      uid: target.firebase_uid,
      email: target.email,
      fullName: nextName,
      ...(password && password.length >= 6 ? { password } : {}),
      role: nextRole,
      roleLabel: nextRoleLabel,
      hotelId: hotelId || null,
      hotelName: req.user!.hotel_name,
      status: nextStatus,
    });

    invalidateAuthUserCache(id, undefined, target.email);
    res.json({ ok: true });
  } catch (err) {
    console.error('Team update error:', err instanceof Error ? err.message : 'error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

saasRouter.delete('/team/:id', requireRoles('owner', 'gm', 'manager'), async (req, res) => {
  try {
    const hotelId = req.user!.hotel_id;
    const emailHint = String(req.query.email || (req.body as Record<string, string> | undefined)?.email || '').trim().toLowerCase();
    if (emailHint && emailHint === req.user!.email.toLowerCase()) {
      res.status(400).json({ error: 'Cannot delete your own account.' });
      return;
    }
    const target = await findUserForMutation(req.params.id, emailHint, hotelId);
    if (!target) {
      if (emailHint) {
        await removeFirebaseAccount(null, emailHint);
        deleteUserByEmailSafely(emailHint);
        invalidateAuthUserCache(undefined, hotelId || undefined, emailHint);
        res.json({ ok: true });
        return;
      }
      res.status(404).json({ error: 'Team member not found in your property' });
      return;
    }
    if (target.id === req.user!.id || target.email.toLowerCase() === req.user!.email.toLowerCase()) {
      res.status(400).json({ error: 'Cannot delete your own account.' });
      return;
    }
    const allowed = ALLOWED_SUB_ROLES[req.user!.role] || [];
    if (!allowed.includes(target.role)) {
      res.status(403).json({ error: 'Cannot delete a higher or equal authority role.' });
      return;
    }
    await removeFirebaseAccount(target.firebase_uid, target.email);
    deleteUserSafely(target.id);
    deleteUserByEmailSafely(target.email);
    invalidateAuthUserCache(target.id, hotelId || undefined, target.email);
    res.json({ ok: true });
  } catch (err) {
    console.error('Team delete error:', err instanceof Error ? err.message : 'error');
    res.status(500).json({ error: 'An internal error occurred.' });
  }
});

// --- DEVELOPER PANEL: SYSTEM STATUS + JAVA & PYTHON ANTIVIRUS / BUG FINDER + STORAGE ---
saasRouter.get('/developer/diagnostics', requireRoles('super_admin', 'developer'), (_req, res) => {
  const hotelCount = (db.prepare('SELECT COUNT(*) as c FROM hotels').get() as { c: number }).c;
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const recentScans = db.prepare('SELECT id, engine, antivirus_status, files_scanned, threats_count, bugs_count, triggered_by, created_at FROM security_scans ORDER BY id DESC LIMIT 10').all();

  res.json({
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    },
    counts: { hotelCount, userCount },
    integrations: {
      firebaseClientConfigured: isFirebaseClientConfigured(),
      firebaseAdminConfigured: isFirebaseAdminConfigured(),
      firebaseRtdbConfigured: Boolean(process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL),
      firebaseMeasurementConfigured: Boolean(process.env.VITE_FIREBASE_MEASUREMENT_ID),
      firestoreDatabaseId: process.env.FIREBASE_FIRESTORE_DATABASE_ID || '(default)',
      supabaseStorageConfigured: isSupabaseConfigured(),
      resendEmailConfigured: isResendConfigured(),
      n8nWebhookConfigured: isN8nConfigured(),
      geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    },
    recentScans,
  });
});

saasRouter.post('/developer/security-scan', requireRoles('super_admin', 'developer'), (req, res) => {
  const ROOT = process.cwd();
  const pyLocal = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python313', 'python.exe');
  const pyBin = fs.existsSync(pyLocal) ? pyLocal : 'python';

  let pythonScan: Record<string, unknown> = { antivirusStatus: 'UNAVAILABLE' };
  try {
    const out = execFileSync(pyBin, [path.join(ROOT, 'engines', 'python', 'security_scanner.py')], {
      encoding: 'utf8',
      timeout: 15000,
    });
    pythonScan = JSON.parse(out);
  } catch (err) {
    pythonScan = { antivirusStatus: 'ERROR', error: err instanceof Error ? err.message : 'Python scan failed' };
  }

  let javaScan: Record<string, unknown> = { antivirusStatus: 'UNAVAILABLE' };
  const devTools = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'dev_tools');
  const classesDir = path.join(ROOT, 'engines', 'java', 'out');
  let javaBin: string | null = null;
  if (fs.existsSync(devTools)) {
    for (const entry of fs.readdirSync(devTools)) {
      const candidate = path.join(devTools, entry, 'bin', 'java.exe');
      if (fs.existsSync(candidate)) { javaBin = candidate; break; }
    }
  }
  if (javaBin && fs.existsSync(path.join(classesDir, 'com', 'grandroyale', 'hub', 'SecurityBugFinder.class'))) {
    try {
      const out = execFileSync(javaBin, ['-cp', classesDir, 'com.grandroyale.hub.SecurityBugFinder'], {
        encoding: 'utf8',
        timeout: 15000,
      });
      javaScan = JSON.parse(out);
    } catch (err) {
      javaScan = { antivirusStatus: 'ERROR', error: err instanceof Error ? err.message : 'Java scan failed' };
    }
  }

  const pyFiles = Number(pythonScan.filesScanned || 0);
  const pyBugs = Number(pythonScan.bugCount || 0);
  const pyThreats = Array.isArray(pythonScan.threats) ? pythonScan.threats.length : 0;
  const javaThreats = Number(javaScan.threatHits || 0);
  const overallStatus = pyThreats === 0 && javaThreats === 0 ? 'CLEAN' : 'THREAT_DETECTED';

  db.prepare(
    `INSERT INTO security_scans (engine, antivirus_status, files_scanned, threats_count, bugs_count, report_json, triggered_by)
     VALUES ('Java+Python Self-Coded Scanner', ?, ?, ?, ?, ?, ?)`
  ).run(overallStatus, pyFiles, pyThreats + javaThreats, pyBugs, JSON.stringify({ pythonScan, javaScan }), req.user!.email);

  res.json({ overallStatus, pythonScan, javaScan });
});

saasRouter.post('/developer/test-n8n', requireRoles('super_admin', 'developer'), async (req, res) => {
  const result = await triggerN8nAutomation('platform.diagnostic_ping', {
    triggeredBy: req.user!.email,
    timestamp: new Date().toISOString(),
  });
  res.json(result);
});

const ALLOWED_UPLOAD_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.csv']);
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/octet-stream',
]);
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

saasRouter.post('/storage/upload', requireAuth, async (req, res) => {
  const { fileName, contentType, base64Content, folder } = req.body as {
    fileName: string;
    contentType?: string;
    base64Content: string;
    folder?: string;
  };
  if (!fileName || !base64Content) {
    res.status(400).json({ error: 'File name and content are required' });
    return;
  }
  const safeBaseName = path.basename(String(fileName).trim());
  const ext = path.extname(safeBaseName).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
    res.status(400).json({ error: 'Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, TXT, CSV.' });
    return;
  }
  const mime = String(contentType || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  if (!ALLOWED_UPLOAD_MIMES.has(mime)) {
    res.status(400).json({ error: 'Unsupported content type for uploaded document.' });
    return;
  }
  const safeFolder = String(folder || 'documents').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'documents';
  const buffer = Buffer.from(base64Content, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    res.status(413).json({ error: 'Uploaded file must be between 1 byte and 4 MB.' });
    return;
  }
  const hotelId = req.user!.hotel_id || 'platform';
  const result = await uploadFileToSupabase({
    hotelId,
    folder: safeFolder,
    fileName: safeBaseName,
    contentType: mime,
    buffer,
  });
  res.json(result);
});

saasRouter.get('/storage/files', requireAuth, async (req, res) => {
  const hotelId = req.user!.hotel_id || 'platform';
  const result = await listSupabaseFiles(hotelId, (req.query.folder as string) || 'documents');
  res.json(result);
});
