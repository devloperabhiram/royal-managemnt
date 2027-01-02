import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getDatabase } from 'firebase-admin/database';
import { db } from '../db/client.ts';
import { deleteHotelSafely, deleteUserByEmailSafely } from '../db/cleanup.ts';
import { hashPassword, makeInitials, provisionCleanRoomsForHotel } from '../db/seed.ts';

let onPruneListener: ((emails: string[], hotelIds: string[]) => void) | null = null;

export function registerFirebasePruneListener(fn: (emails: string[], hotelIds: string[]) => void) {
  onPruneListener = fn;
}

function emailTombstoneKey(email: string): string {
  return Buffer.from(email.trim().toLowerCase()).toString('base64url');
}

let lastCollectionSyncAt = 0;
let lastSeenSyncVersion: number | null = null;
let lastVersionProbeAt = 0;

export function resetCollectionSyncCache() {
  lastCollectionSyncAt = 0;
  lastSeenSyncVersion = null;
  lastVersionProbeAt = 0;
}

async function bumpSaasSyncVersion(fb: App) {
  resetCollectionSyncCache();
  if (!process.env.FIREBASE_DATABASE_URL) return;
  const ver = Date.now();
  await getDatabase(fb).ref('saas_sync_meta/version').set(ver).catch(() => {});
  lastSeenSyncVersion = ver;
}

async function clearUserTombstone(fb: App, email: string) {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return;
  const key = emailTombstoneKey(cleanEmail);
  if (canUseFirestore()) {
    try {
      await getFirestoreDb(fb).collection('saas_tombstones').doc(`user_${key}`).delete();
    } catch (fsErr) {
      markFirestoreError(fsErr);
    }
  }
  if (process.env.FIREBASE_DATABASE_URL) {
    await getDatabase(fb).ref(`saas_tombstones/users/${key}`).remove().catch(() => {});
  }
}

async function clearHotelTombstone(fb: App, hotelId: string) {
  if (!hotelId) return;
  if (canUseFirestore()) {
    try {
      await getFirestoreDb(fb).collection('saas_tombstones').doc(`hotel_${hotelId}`).delete();
    } catch (fsErr) {
      markFirestoreError(fsErr);
    }
  }
  if (process.env.FIREBASE_DATABASE_URL) {
    await getDatabase(fb).ref(`saas_tombstones/hotels/${hotelId}`).remove().catch(() => {});
  }
}

async function isUserTombstoned(fb: App, email: string): Promise<boolean> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return false;
  const key = emailTombstoneKey(cleanEmail);
  if (process.env.FIREBASE_DATABASE_URL) {
    const rtSnap = await getDatabase(fb).ref(`saas_tombstones/users/${key}`).get().catch(() => null);
    if (rtSnap?.exists()) return true;
  }
  if (canUseFirestore()) {
    try {
      const fsSnap = await getFirestoreDb(fb).collection('saas_tombstones').doc(`user_${key}`).get();
      if (fsSnap.exists) return true;
    } catch (fsErr) {
      markFirestoreError(fsErr);
    }
  }
  return false;
}

async function isHotelTombstoned(fb: App, hotelId: string): Promise<boolean> {
  if (!hotelId) return false;
  if (process.env.FIREBASE_DATABASE_URL) {
    const rtSnap = await getDatabase(fb).ref(`saas_tombstones/hotels/${hotelId}`).get().catch(() => null);
    if (rtSnap?.exists()) return true;
  }
  if (canUseFirestore()) {
    try {
      const fsSnap = await getFirestoreDb(fb).collection('saas_tombstones').doc(`hotel_${hotelId}`).get();
      if (fsSnap.exists) return true;
    } catch (fsErr) {
      markFirestoreError(fsErr);
    }
  }
  return false;
}

let app: App | null = null;
let initAttempted = false;
let firestoreSkipUntil = 0;

function markFirestoreError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('NOT_FOUND') || msg.includes('code: 5')) {
    firestoreSkipUntil = Date.now() + 5 * 60_000;
  }
}

function canUseFirestore(): boolean {
  return Date.now() >= firestoreSkipUntil;
}

export function isFirebaseAdminConfigured(): boolean {
  if (process.env.DISABLE_FIREBASE_ADMIN === '1') return false;
  return Boolean(
    process.env.FIREBASE_PROJECT_ID &&
    process.env.FIREBASE_CLIENT_EMAIL &&
    process.env.FIREBASE_PRIVATE_KEY
  );
}

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    process.env.VITE_FIREBASE_API_KEY &&
    process.env.VITE_FIREBASE_AUTH_DOMAIN &&
    process.env.VITE_FIREBASE_PROJECT_ID
  );
}

export function getFirebaseApp(): App | null {
  if (app) return app;
  if (initAttempted) return null;
  initAttempted = true;

  if (!isFirebaseAdminConfigured()) return null;

  try {
    if (getApps().length > 0) {
      app = getApps()[0];
      return app;
    }
    const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
    app = initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey,
      }),
      databaseURL: process.env.FIREBASE_DATABASE_URL || undefined,
    });
    return app;
  } catch (err) {
    console.error('Firebase Admin initialization error:', err);
    return null;
  }
}

export function getFirestoreDb(fb: App) {
  const dbId = process.env.FIREBASE_FIRESTORE_DATABASE_ID;
  return dbId && dbId !== '(default)' ? getFirestore(fb, dbId) : getFirestore(fb);
}

export async function verifyFirebaseToken(idToken: string) {
  const fb = getFirebaseApp();
  if (!fb) return null;
  return getAuth(fb).verifyIdToken(idToken);
}

export async function provisionFirebaseAccount(params: {
  email: string;
  password?: string;
  displayName: string;
  role: string;
  roleLabel?: string;
  department?: string;
  hotelId: string | null;
  hotelName: string | null;
  emailVerified?: boolean;
}) {
  const fb = getFirebaseApp();
  if (!fb) return { provisioned: false as const, uid: null, verifyLink: null };

  try {
    await clearUserTombstone(fb, params.email);
    const auth = getAuth(fb);
    const firestore = getFirestoreDb(fb);

    let userRecord;
    try {
      userRecord = await auth.getUserByEmail(params.email);
      userRecord = await auth.updateUser(userRecord.uid, {
        displayName: params.displayName,
        disabled: false,
        ...(params.password ? { password: params.password } : {}),
        ...(params.emailVerified !== undefined ? { emailVerified: params.emailVerified } : {}),
      });
    } catch {
      userRecord = await auth.createUser({
        email: params.email,
        password: params.password || 'TempPass@2026!',
        displayName: params.displayName,
        emailVerified: Boolean(params.emailVerified),
      });
    }

    await auth.setCustomUserClaims(userRecord.uid, {
      role: params.role,
      hotelId: params.hotelId,
    }).catch(() => {});

    if (canUseFirestore()) {
      try {
        await firestore.collection('users').doc(userRecord.uid).set(
          {
            uid: userRecord.uid,
            email: params.email,
            fullName: params.displayName,
            initials: makeInitials(params.displayName),
            role: params.role,
            ...(params.roleLabel ? { role_label: params.roleLabel } : {}),
            ...(params.department ? { department: params.department } : {}),
            hotelId: params.hotelId,
            hotelName: params.hotelName,
            status: 'active',
            emailVerified: userRecord.emailVerified,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (fsErr) {
        markFirestoreError(fsErr);
        console.warn('Firestore user profile sync skipped:', fsErr instanceof Error ? fsErr.message : fsErr);
      }
    }

    if (process.env.FIREBASE_DATABASE_URL) {
      try {
        await getDatabase(fb).ref(`users/${userRecord.uid}`).set({
          uid: userRecord.uid,
          email: params.email,
          fullName: params.displayName,
          initials: makeInitials(params.displayName),
          role: params.role,
          role_label: params.roleLabel || params.role,
          department: params.department || 'Operations',
          hotelId: params.hotelId,
          hotelName: params.hotelName,
          status: 'active',
          emailVerified: userRecord.emailVerified,
        });
      } catch (rtErr) {
        console.warn('RTDB user sync skipped:', rtErr instanceof Error ? rtErr.message : rtErr);
      }
    }

    await bumpSaasSyncVersion(fb);

    let verifyLink: string | null = null;
    if (!userRecord.emailVerified) {
      try {
        verifyLink = await auth.generateEmailVerificationLink(params.email);
      } catch {
        verifyLink = null;
      }
    }

    return { provisioned: true as const, uid: userRecord.uid, verifyLink };
  } catch (err) {
    console.warn('Firebase Auth provision skipped:', err instanceof Error ? err.message : err);
    return { provisioned: false as const, uid: null, verifyLink: null };
  }
}

export async function syncFirebaseUserStatus(params: {
  uid?: string | null;
  email: string;
  fullName?: string;
  password?: string;
  role: string;
  roleLabel?: string;
  hotelId: string | null;
  hotelName: string | null;
  status: string;
  emailVerified?: boolean;
}) {
  const fb = getFirebaseApp();
  if (!fb) return;

  try {
    await clearUserTombstone(fb, params.email);
    const auth = getAuth(fb);
    const firestore = getFirestoreDb(fb);
    const rec = params.uid
      ? await auth.getUser(params.uid)
      : await auth.getUserByEmail(params.email);

    await auth.updateUser(rec.uid, {
      disabled: params.status !== 'active',
      ...(params.fullName ? { displayName: params.fullName } : {}),
      ...(params.password && params.password.length >= 6 ? { password: params.password } : {}),
      ...(params.emailVerified !== undefined ? { emailVerified: params.emailVerified } : {}),
    });
    await auth.setCustomUserClaims(rec.uid, {
      role: params.role,
      hotelId: params.hotelId,
    });

    if (canUseFirestore()) {
      try {
        await firestore.collection('users').doc(rec.uid).set(
          {
            uid: rec.uid,
            email: params.email,
            ...(params.fullName ? { fullName: params.fullName, initials: makeInitials(params.fullName) } : {}),
            ...(params.roleLabel ? { role_label: params.roleLabel } : {}),
            role: params.role,
            hotelId: params.hotelId,
            hotelName: params.hotelName,
            status: params.status,
            emailVerified: params.emailVerified ?? rec.emailVerified,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }

    if (process.env.FIREBASE_DATABASE_URL) {
      await getDatabase(fb).ref(`users/${rec.uid}`).update({
        uid: rec.uid,
        email: params.email,
        ...(params.fullName ? { fullName: params.fullName, initials: makeInitials(params.fullName) } : {}),
        ...(params.roleLabel ? { role_label: params.roleLabel } : {}),
        role: params.role,
        hotelId: params.hotelId,
        hotelName: params.hotelName,
        status: params.status,
        emailVerified: params.emailVerified ?? rec.emailVerified,
      });
    }
    await bumpSaasSyncVersion(fb);
  } catch (err) {
    console.warn('Firebase user sync skipped:', err instanceof Error ? err.message : err);
  }
}

export async function removeFirebaseAccount(uid?: string | null, email?: string) {
  const fb = getFirebaseApp();
  if (!fb) return;
  const cleanEmail = (email || '').trim().toLowerCase();
  let authUid: string | null = uid || null;

  try {
    const auth = getAuth(fb);
    let rec = null;
    if (uid) {
      rec = await auth.getUser(uid).catch(() => null);
    }
    if (!rec && cleanEmail) {
      rec = await auth.getUserByEmail(cleanEmail).catch(() => null);
    }
    if (rec) {
      authUid = rec.uid;
      await auth.deleteUser(rec.uid).catch(() => {});
    }
  } catch {
    // Non-fatal Auth lookup/delete failure
  }

  const uidsToDelete = new Set<string>();
  if (uid) uidsToDelete.add(uid);
  if (authUid) uidsToDelete.add(authUid);

  if (canUseFirestore()) {
    const firestore = getFirestoreDb(fb);
    for (const targetUid of uidsToDelete) {
      try {
        await firestore.collection('users').doc(targetUid).delete();
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }
    if (cleanEmail) {
      try {
        const dupSnap = await firestore.collection('users').where('email', '==', cleanEmail).get();
        for (const docSnap of dupSnap.docs) {
          await docSnap.ref.delete().catch(() => {});
        }
        const permKey = emailTombstoneKey(cleanEmail);
        await firestore.collection('saas_platform_permissions').doc(permKey).delete();
        await firestore.collection('saas_tombstones').doc(`user_${permKey}`).set({
          type: 'user',
          email: cleanEmail,
          deletedAt: new Date().toISOString(),
        });
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }
  }

  if (process.env.FIREBASE_DATABASE_URL) {
    const rtdb = getDatabase(fb);
    for (const targetUid of uidsToDelete) {
      await rtdb.ref(`users/${targetUid}`).remove().catch(() => {});
    }
    if (cleanEmail) {
      let removedAnyByIndex = false;
      try {
        const byEmail = await rtdb.ref('users').orderByChild('email').equalTo(cleanEmail).get().catch(() => null);
        if (byEmail?.exists()) {
          const val = byEmail.val() as Record<string, unknown>;
          for (const nodeKey of Object.keys(val)) {
            await rtdb.ref(`users/${nodeKey}`).remove().catch(() => {});
            removedAnyByIndex = true;
          }
        }
      } catch {
        // Ignore query errors
      }
      if (!removedAnyByIndex) {
        try {
          const allSnap = await rtdb.ref('users').get().catch(() => null);
          if (allSnap?.exists()) {
            const allUsers = allSnap.val() as Record<string, Record<string, unknown>>;
            for (const [nodeKey, nodeVal] of Object.entries(allUsers)) {
              if (String(nodeVal?.email || '').trim().toLowerCase() === cleanEmail) {
                await rtdb.ref(`users/${nodeKey}`).remove().catch(() => {});
              }
            }
          }
        } catch {
          // Ignore scan errors
        }
      }
      const permKey = emailTombstoneKey(cleanEmail);
      await rtdb.ref(`saas_platform_permissions/${permKey}`).remove().catch(() => {});
      await rtdb.ref(`saas_tombstones/users/${permKey}`).set({
        email: cleanEmail,
        deletedAt: new Date().toISOString(),
      }).catch(() => {});
    }
  }
  await bumpSaasSyncVersion(fb);
}

export async function removeHotelFromFirebase(hotelId: string) {
  const fb = getFirebaseApp();
  if (!fb || !hotelId) return;

  // Find and remove ALL Firebase users associated with this hotel across containers
  const linkedUsers = new Map<string, string | null>();
  if (canUseFirestore()) {
    try {
      const qSnap = await getFirestoreDb(fb).collection('users').where('hotelId', '==', hotelId).get();
      for (const docSnap of qSnap.docs) {
        const d = docSnap.data() as Record<string, unknown>;
        const em = String(d.email || '').trim().toLowerCase();
        if (em) linkedUsers.set(em, docSnap.id);
      }
    } catch (fsErr) {
      markFirestoreError(fsErr);
    }
  }
  if (process.env.FIREBASE_DATABASE_URL) {
    try {
      const rtSnap = await getDatabase(fb).ref('users').orderByChild('hotelId').equalTo(hotelId).get().catch(() => null);
      if (rtSnap?.exists()) {
        const obj = rtSnap.val() as Record<string, Record<string, unknown>>;
        for (const [uidKey, u] of Object.entries(obj)) {
          const em = String(u?.email || '').trim().toLowerCase();
          if (em && !linkedUsers.has(em)) linkedUsers.set(em, uidKey);
        }
      }
    } catch {
      // Ignore query errors
    }
  }
  for (const [em, uidVal] of linkedUsers.entries()) {
    await removeFirebaseAccount(uidVal, em);
    deleteUserByEmailSafely(em);
  }

  if (canUseFirestore()) {
    try {
      const firestore = getFirestoreDb(fb);
      await firestore.collection('hotels').doc(hotelId).delete();
      await firestore.collection('saas_tombstones').doc(`hotel_${hotelId}`).set({
        type: 'hotel',
        hotelId,
        deletedAt: new Date().toISOString(),
      });
    } catch (fsErr) {
      markFirestoreError(fsErr);
    }
  }
  if (process.env.FIREBASE_DATABASE_URL) {
    const rtdb = getDatabase(fb);
    await rtdb.ref(`saas_hotels/${hotelId}`).remove().catch(() => {});
    await rtdb.ref(`saas_tombstones/hotels/${hotelId}`).set({
      hotelId,
      deletedAt: new Date().toISOString(),
    }).catch(() => {});
  }
  await bumpSaasSyncVersion(fb);
}

export async function syncHotelDocToFirebase(hotel: {
  id: string;
  hotel_name: string;
  branch_name: string;
  address?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  plan?: string;
  owner_uid?: string | null;
  owner_email: string;
  owner_name: string;
  status: string;
  verified: number;
  total_rooms: number;
  subscription_started_at?: string;
  subscription_expires_at?: string;
  grace_expires_at?: string;
  subscription_status?: string;
}) {
  const fb = getFirebaseApp();
  if (!fb) return;
  try {
    const payload = {
      hotelId: hotel.id,
      name: hotel.hotel_name,
      hotelName: hotel.hotel_name,
      branchName: hotel.branch_name,
      ...(hotel.address !== undefined ? { address: hotel.address } : {}),
      ...(hotel.phone !== undefined ? { phone: hotel.phone } : {}),
      ...(hotel.email !== undefined ? { email: hotel.email } : {}),
      ...(hotel.gstin !== undefined ? { gstin: hotel.gstin } : {}),
      ...(hotel.plan !== undefined ? { plan: hotel.plan } : {}),
      ownerUid: hotel.owner_uid || hotel.owner_email,
      ownerEmail: hotel.owner_email,
      ownerName: hotel.owner_name,
      status: hotel.status,
      verified: Boolean(hotel.verified),
      totalRooms: hotel.total_rooms,
      ...(hotel.subscription_started_at !== undefined ? { subscriptionStartedAt: hotel.subscription_started_at } : {}),
      ...(hotel.subscription_expires_at !== undefined ? { subscriptionExpiresAt: hotel.subscription_expires_at } : {}),
      ...(hotel.grace_expires_at !== undefined ? { graceExpiresAt: hotel.grace_expires_at } : {}),
      ...(hotel.subscription_status !== undefined ? { subscriptionStatus: hotel.subscription_status } : {}),
    };
    await clearHotelTombstone(fb, hotel.id);
    if (canUseFirestore()) {
      try {
        await getFirestoreDb(fb).collection('hotels').doc(hotel.id).set(
          { ...payload, updatedAt: FieldValue.serverTimestamp() },
          { merge: true }
        );
      } catch (fsErr) {
        markFirestoreError(fsErr);
        console.warn('Hotel Firestore sync warning:', fsErr instanceof Error ? fsErr.message : fsErr);
      }
    }
    if (process.env.FIREBASE_DATABASE_URL) {
      await getDatabase(fb).ref(`saas_hotels/${hotel.id}`).set(payload).catch(() => {});
    }
    await bumpSaasSyncVersion(fb);
  } catch (err) {
    console.warn('Hotel Firebase sync warning:', err instanceof Error ? err.message : err);
  }
}

export async function syncUserPermissionsToFirestore(
  email: string,
  customRoleName: string,
  permissions: Array<{
    section_key: string;
    can_view?: boolean | number;
    can_create?: boolean | number;
    can_edit?: boolean | number;
    can_delete?: boolean | number;
    can_approve?: boolean | number;
  }>
) {
  const fb = getFirebaseApp();
  if (!fb) return;
  try {
    const key = Buffer.from(email.trim().toLowerCase()).toString('base64url');
    const permDoc = {
      email: email.trim().toLowerCase(),
      customRoleName: customRoleName || '',
      permissions: permissions.map(p => ({
        section_key: p.section_key,
        can_view: Boolean(p.can_view),
        can_create: Boolean(p.can_create),
        can_edit: Boolean(p.can_edit),
        can_delete: Boolean(p.can_delete),
        can_approve: Boolean(p.can_approve),
      })),
    };
    if (canUseFirestore()) {
      try {
        await getFirestoreDb(fb).collection('saas_platform_permissions').doc(key).set({
          ...permDoc,
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }
    if (process.env.FIREBASE_DATABASE_URL) {
      await getDatabase(fb).ref(`saas_platform_permissions/${key}`).set(permDoc).catch(() => {});
    }
    await bumpSaasSyncVersion(fb);
  } catch (err) {
    console.warn('Firebase permissions sync skipped:', err instanceof Error ? err.message : err);
  }
}

export async function verifyFirebasePasswordRest(email: string, password: string): Promise<{ ok: boolean; localId?: string }> {
  const apiKey = (process.env.VITE_FIREBASE_API_KEY || '').trim();
  if (!apiKey || !email || !password) return { ok: false };
  try {
    const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: false }),
    });
    if (!resp.ok) return { ok: false };
    const data = (await resp.json()) as { localId?: string };
    return { ok: true, localId: data.localId };
  } catch {
    return { ok: false };
  }
}

function upsertHotelFromFirestoreDoc(hotelId: string, hd: Record<string, unknown>) {
  const name = String(hd.hotelName || hd.name || hotelId);
  const branch = String(hd.branchName || 'Main Property');
  const totalRooms = Math.max(0, Number(hd.totalRooms || 0));
  const status = String(hd.status || 'active');
  const validStatus = status === 'suspended' || status === 'inactive' ? status : 'active';
  const existing = db.prepare('SELECT id FROM hotels WHERE id = ?').get(hotelId);
  if (!existing) {
    const today = new Date().toISOString().slice(0, 10);
    db.prepare(
      `INSERT OR IGNORE INTO hotels (id, hotel_name, branch_name, address, phone, email, gstin, business_date, total_rooms, plan, owner_uid, owner_email, owner_name, status, verified, subscription_started_at, subscription_expires_at, grace_expires_at, subscription_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      hotelId,
      name,
      branch,
      String(hd.address || ''),
      String(hd.phone || ''),
      String(hd.email || hd.ownerEmail || ''),
      String(hd.gstin || ''),
      today,
      totalRooms,
      String(hd.plan || 'Enterprise SaaS'),
      String(hd.ownerUid || ''),
      String(hd.ownerEmail || ''),
      String(hd.ownerName || ''),
      validStatus,
      hd.verified ? 1 : 0,
      String(hd.subscriptionStartedAt || ''),
      String(hd.subscriptionExpiresAt || ''),
      String(hd.graceExpiresAt || ''),
      String(hd.subscriptionStatus || 'active')
    );
    const roomCount = (db.prepare('SELECT COUNT(*) as c FROM rooms WHERE hotel_id = ?').get(hotelId) as { c: number }).c;
    if (roomCount === 0 && totalRooms > 0) {
      provisionCleanRoomsForHotel(hotelId, totalRooms);
    }
  } else {
    db.prepare(
      `UPDATE hotels SET
        hotel_name = ?, branch_name = ?, status = ?, verified = ?, plan = COALESCE(NULLIF(?, ''), plan),
        subscription_expires_at = COALESCE(NULLIF(?, ''), subscription_expires_at),
        subscription_status = COALESCE(NULLIF(?, ''), subscription_status)
       WHERE id = ?`
    ).run(
      name,
      branch,
      validStatus,
      hd.verified ? 1 : 0,
      String(hd.plan || ''),
      String(hd.subscriptionExpiresAt || ''),
      String(hd.subscriptionStatus || ''),
      hotelId
    );
  }
}

export async function hydrateUserFromFirestore(
  email: string,
  uid?: string | null,
  plainPasswordIfVerified?: string,
  claimFallback?: { role?: string; hotelId?: string | null; name?: string }
): Promise<boolean> {
  const fb = getFirebaseApp();
  if (!fb) return false;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return false;

  try {
    if (await isUserTombstoned(fb, cleanEmail)) {
      deleteUserByEmailSafely(cleanEmail);
      return false;
    }

    const firestore = getFirestoreDb(fb);
    let userData: Record<string, unknown> | null = null;
    let resolvedUid = uid || null;

    if (canUseFirestore()) {
      try {
        if (resolvedUid) {
          const snap = await firestore.collection('users').doc(resolvedUid).get();
          if (snap.exists) userData = snap.data() as Record<string, unknown>;
        }
        if (!userData) {
          const qSnap = await firestore.collection('users').where('email', '==', cleanEmail).limit(1).get();
          if (!qSnap.empty) {
            resolvedUid = qSnap.docs[0].id;
            userData = qSnap.docs[0].data() as Record<string, unknown>;
          }
        }
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }

    if (!userData && process.env.FIREBASE_DATABASE_URL) {
      const rtdb = getDatabase(fb);
      if (resolvedUid) {
        const snap = await rtdb.ref(`users/${resolvedUid}`).get();
        if (snap.exists()) userData = snap.val() as Record<string, unknown>;
      }
      if (!userData) {
        const qSnap = await rtdb.ref('users').orderByChild('email').equalTo(cleanEmail).limitToFirst(1).get();
        if (qSnap.exists()) {
          const obj = qSnap.val() as Record<string, Record<string, unknown>>;
          const firstKey = Object.keys(obj)[0];
          if (firstKey) {
            resolvedUid = firstKey;
            userData = obj[firstKey];
          }
        }
      }
    }

    if (!userData && !claimFallback?.role) return false;

    const role = String(userData?.role || claimFallback?.role || 'owner');
    const hotelId = (userData?.hotelId ?? claimFallback?.hotelId ?? null) ? String(userData?.hotelId ?? claimFallback?.hotelId) : null;
    if (hotelId && (await isHotelTombstoned(fb, hotelId))) {
      deleteUserByEmailSafely(cleanEmail);
      deleteHotelSafely(hotelId);
      return false;
    }
    const fullName = String(userData?.fullName || userData?.full_name || claimFallback?.name || cleanEmail.split('@')[0]);
    const initials = String(userData?.initials || makeInitials(fullName));
    const roleLabel = String(userData?.role_label || role);
    const department = String(userData?.department || 'Operations');
    const status = String(userData?.status || 'active');
    const emailVerified = userData?.emailVerified === false ? 0 : 1;

    if (hotelId) {
      let hydratedHotel = false;
      if (canUseFirestore()) {
        try {
          const hSnap = await firestore.collection('hotels').doc(hotelId).get();
          if (hSnap.exists) {
            upsertHotelFromFirestoreDoc(hotelId, hSnap.data() as Record<string, unknown>);
            hydratedHotel = true;
          }
        } catch (fsErr) {
          markFirestoreError(fsErr);
        }
      }
      if (!hydratedHotel && process.env.FIREBASE_DATABASE_URL) {
        const rtHotel = await getDatabase(fb).ref(`saas_hotels/${hotelId}`).get().catch(() => null);
        if (rtHotel?.exists()) {
          upsertHotelFromFirestoreDoc(hotelId, rtHotel.val() as Record<string, unknown>);
        }
      }
    }

    if (hotelId && !db.prepare('SELECT 1 FROM hotels WHERE id = ?').get(hotelId)) {
      deleteUserByEmailSafely(cleanEmail);
      return false;
    }
    const existing = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(cleanEmail) as { id: number } | undefined;
    const pwdHash = plainPasswordIfVerified ? hashPassword(plainPasswordIfVerified) : hashPassword(`${cleanEmail}_${Date.now()}`);
    let localUserId: number;
    if (!existing) {
      const ins = db
        .prepare(
          `INSERT INTO users (firebase_uid, email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FIREBASE_SYNC')`
        )
        .run(resolvedUid, cleanEmail, pwdHash, fullName, initials, role, roleLabel, department, hotelId, status, emailVerified);
      localUserId = Number(ins.lastInsertRowid);
    } else {
      localUserId = existing.id;
      db.prepare(
        `UPDATE users SET
          firebase_uid = COALESCE(?, firebase_uid),
          role = ?, role_label = ?, department = ?, hotel_id = ?, status = ?, email_verified = ?,
          password_hash = CASE WHEN ? != '' THEN ? ELSE password_hash END
         WHERE id = ?`
      ).run(
        resolvedUid,
        role,
        roleLabel,
        department,
        hotelId,
        status,
        emailVerified,
        plainPasswordIfVerified || '',
        pwdHash,
        localUserId
      );
    }

    // Hydrate platform permissions if stored (Firestore or RTDB)
    const key = Buffer.from(cleanEmail).toString('base64url');
    interface PermDocShape {
      customRoleName?: string;
      permissions?: Array<{ section_key: string; can_view?: boolean; can_create?: boolean; can_edit?: boolean; can_delete?: boolean; can_approve?: boolean }>;
    }
    let pData: PermDocShape | null = null;
    if (canUseFirestore()) {
      try {
        const pSnap = await firestore.collection('saas_platform_permissions').doc(key).get();
        if (pSnap.exists) pData = pSnap.data() as PermDocShape;
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }
    if (!pData && process.env.FIREBASE_DATABASE_URL) {
      const rtPerm = await getDatabase(fb).ref(`saas_platform_permissions/${key}`).get().catch(() => null);
      if (rtPerm?.exists()) pData = rtPerm.val() as PermDocShape;
    }

    if (pData && Array.isArray(pData.permissions) && pData.permissions.length > 0) {
      db.prepare('DELETE FROM platform_user_permissions WHERE user_id = ?').run(localUserId);
      const stmt = db.prepare(
        `INSERT INTO platform_user_permissions (user_id, section_key, custom_role_name, can_view, can_create, can_edit, can_delete, can_approve, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      );
      for (const p of pData.permissions) {
        stmt.run(
          localUserId,
          p.section_key,
          pData.customRoleName || '',
          p.can_view ? 1 : 0,
          p.can_create ? 1 : 0,
          p.can_edit ? 1 : 0,
          p.can_delete ? 1 : 0,
          p.can_approve ? 1 : 0
        );
      }
    }

    return true;
  } catch (err) {
    console.warn('Firebase user hydration warning:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function hydrateAllSaasRecordsFromFirestore(force = false): Promise<void> {
  const fb = getFirebaseApp();
  if (!fb) return;
  const now = Date.now();
  if (!force && now - lastCollectionSyncAt < 30_000) {
    if (process.env.FIREBASE_DATABASE_URL) {
      if (now - lastVersionProbeAt < 1_000) return;
      lastVersionProbeAt = now;
      const verSnap = await getDatabase(fb).ref('saas_sync_meta/version').get().catch(() => null);
      const remoteVer = verSnap?.exists() ? Number(verSnap.val()) : null;
      if (remoteVer !== null && remoteVer === lastSeenSyncVersion) return;
    } else {
      return;
    }
  }
  lastCollectionSyncAt = now;

  try {
    const hotelMap = new Map<string, Record<string, unknown>>();
    const userByEmail = new Map<string, { uid: string; data: Record<string, unknown> }>();
    const permByEmail = new Map<string, { email?: string; customRoleName?: string; permissions?: Array<{ section_key: string; can_view?: boolean; can_create?: boolean; can_edit?: boolean; can_delete?: boolean; can_approve?: boolean }> }>();
    const tombstonedEmails = new Set<string>();
    const tombstonedHotels = new Set<string>();
    let remoteLoaded = false;

    if (canUseFirestore()) {
      try {
        const firestore = getFirestoreDb(fb);
        const [hSnap, uSnap, pSnap, tSnap] = await Promise.all([
          firestore.collection('hotels').limit(500).get(),
          firestore.collection('users').limit(500).get(),
          firestore.collection('saas_platform_permissions').limit(500).get(),
          firestore.collection('saas_tombstones').limit(1000).get(),
        ]);
        remoteLoaded = true;
        for (const d of tSnap.docs) {
          const td = d.data() as Record<string, unknown>;
          if (td.type === 'user' && td.email) tombstonedEmails.add(String(td.email).trim().toLowerCase());
          if (td.type === 'hotel' && td.hotelId) tombstonedHotels.add(String(td.hotelId).trim());
        }
        for (const d of hSnap.docs) {
          hotelMap.set(d.id, d.data() as Record<string, unknown>);
        }
        for (const d of uSnap.docs) {
          const u = d.data() as Record<string, unknown>;
          const em = String(u.email || '').trim().toLowerCase();
          if (em) userByEmail.set(em, { uid: d.id, data: u });
        }
        for (const d of pSnap.docs) {
          const p = d.data() as { email?: string; customRoleName?: string; permissions?: Array<{ section_key: string; can_view?: boolean; can_create?: boolean; can_edit?: boolean; can_delete?: boolean; can_approve?: boolean }> };
          const em = String(p.email || '').trim().toLowerCase();
          if (em) permByEmail.set(em, p);
        }
      } catch (fsErr) {
        markFirestoreError(fsErr);
      }
    }

    if (process.env.FIREBASE_DATABASE_URL) {
      const rtdb = getDatabase(fb);
      const [hSnap, uSnap, pSnap, tUsersSnap, tHotelsSnap, verSnap] = await Promise.all([
        rtdb.ref('saas_hotels').get().catch(() => null),
        rtdb.ref('users').get().catch(() => null),
        rtdb.ref('saas_platform_permissions').get().catch(() => null),
        rtdb.ref('saas_tombstones/users').get().catch(() => null),
        rtdb.ref('saas_tombstones/hotels').get().catch(() => null),
        rtdb.ref('saas_sync_meta/version').get().catch(() => null),
      ]);
      remoteLoaded = true;
      if (verSnap?.exists()) {
        lastSeenSyncVersion = Number(verSnap.val());
      }
      if (tUsersSnap?.exists()) {
        for (const val of Object.values(tUsersSnap.val() as Record<string, Record<string, unknown>>)) {
          const em = String(val?.email || '').trim().toLowerCase();
          if (em) tombstonedEmails.add(em);
        }
      }
      if (tHotelsSnap?.exists()) {
        for (const [k, val] of Object.entries(tHotelsSnap.val() as Record<string, Record<string, unknown>>)) {
          const hid = String(val?.hotelId || k || '').trim();
          if (hid) tombstonedHotels.add(hid);
        }
      }
      if (hSnap?.exists()) {
        for (const [hid, hVal] of Object.entries(hSnap.val() as Record<string, Record<string, unknown>>)) {
          const prev = hotelMap.get(hid) || {};
          hotelMap.set(hid, { ...prev, ...hVal });
        }
      }
      if (uSnap?.exists()) {
        for (const [uid, uVal] of Object.entries(uSnap.val() as Record<string, Record<string, unknown>>)) {
          const em = String(uVal?.email || '').trim().toLowerCase();
          if (!em) continue;
          const prev = userByEmail.get(em)?.data || {};
          userByEmail.set(em, { uid, data: { ...prev, ...uVal } });
        }
      }
      if (pSnap?.exists()) {
        for (const pVal of Object.values(pSnap.val() as Record<string, { email?: string; customRoleName?: string; permissions?: Array<{ section_key: string; can_view?: boolean; can_create?: boolean; can_edit?: boolean; can_delete?: boolean; can_approve?: boolean }> }>)) {
          const em = String(pVal?.email || '').trim().toLowerCase();
          if (em) permByEmail.set(em, pVal);
        }
      }
    }

    // Filter out tombstoned entries before upserting
    for (const hid of tombstonedHotels) {
      hotelMap.delete(hid);
    }
    for (const em of tombstonedEmails) {
      userByEmail.delete(em);
      permByEmail.delete(em);
    }
    for (const [em, entry] of [...userByEmail.entries()]) {
      const hid = entry.data.hotelId ? String(entry.data.hotelId) : '';
      if (hid && tombstonedHotels.has(hid)) {
        userByEmail.delete(em);
      }
    }

    // Authoritative SQLite pruning across warm Vercel containers
    const envProtected = new Set(
      [process.env.SUPERADMIN_EMAIL, process.env.DEVELOPER_EMAIL]
        .map(s => (s || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const prunedHotels: string[] = [];
    const prunedEmails: string[] = [];

    const localHotels = db.prepare('SELECT id FROM hotels').all() as Array<{ id: string }>;
    for (const lh of localHotels) {
      const missingAuthoritative = remoteLoaded && hotelMap.size > 0 && !hotelMap.has(lh.id) && process.env.VERCEL === '1';
      if (tombstonedHotels.has(lh.id) || missingAuthoritative) {
        deleteHotelSafely(lh.id);
        prunedHotels.push(lh.id);
      }
    }

    const localUsers = db.prepare('SELECT id, email, created_by, firebase_uid FROM users').all() as Array<{
      id: number;
      email: string;
      created_by: string | null;
      firebase_uid: string | null;
    }>;
    for (const lu of localUsers) {
      const em = lu.email.trim().toLowerCase();
      const isProtected = envProtected.has(em) && !tombstonedEmails.has(em);
      const missingAuthoritative =
        !isProtected &&
        remoteLoaded &&
        userByEmail.size > 0 &&
        !userByEmail.has(em) &&
        (process.env.VERCEL === '1' || lu.created_by === 'FIREBASE_SYNC' || Boolean(lu.firebase_uid));
      if (tombstonedEmails.has(em) || missingAuthoritative) {
        deleteUserByEmailSafely(em);
        prunedEmails.push(em);
      }
    }

    if ((prunedEmails.length > 0 || prunedHotels.length > 0) && onPruneListener) {
      onPruneListener(prunedEmails, prunedHotels);
    }

    for (const [hid, hData] of hotelMap.entries()) {
      upsertHotelFromFirestoreDoc(hid, hData);
    }

    const emailToId = new Map<string, number>();
    for (const [cleanEmail, { uid, data: u }] of userByEmail.entries()) {
      const name = String(u.fullName || u.full_name || cleanEmail.split('@')[0]);
      const role = String(u.role || 'owner');
      const roleLabel = String(u.role_label || role);
      const department = String(u.department || 'Operations');
      const rawHotelId = u.hotelId ? String(u.hotelId) : null;
      const hotelExists = rawHotelId ? Boolean(db.prepare('SELECT 1 FROM hotels WHERE id = ?').get(rawHotelId)) : true;
      if (rawHotelId && !hotelExists) {
        // Orphaned Firebase user whose hotel no longer exists: keep pruned cleanly
        deleteUserByEmailSafely(cleanEmail);
        continue;
      }
      const hotelId = rawHotelId;
      const status = String(u.status || 'active');
      const emailVerified = u.emailVerified === false ? 0 : 1;
      const existing = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(cleanEmail) as { id: number } | undefined;
      if (!existing) {
        const ins = db
          .prepare(
            `INSERT OR IGNORE INTO users (firebase_uid, email, password_hash, full_name, initials, role, role_label, department, hotel_id, status, email_verified, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FIREBASE_SYNC')`
          )
          .run(
            uid,
            cleanEmail,
            hashPassword(`${cleanEmail}_${uid}`),
            name,
            String(u.initials || makeInitials(name)),
            role,
            roleLabel,
            department,
            hotelId,
            status,
            emailVerified
          );
        emailToId.set(cleanEmail, Number(ins.lastInsertRowid));
      } else {
        db.prepare(
          `UPDATE users SET
            firebase_uid = COALESCE(?, firebase_uid),
            full_name = ?,
            initials = ?,
            role = ?,
            role_label = ?,
            department = ?,
            hotel_id = ?,
            status = ?,
            email_verified = ?
           WHERE id = ?`
        ).run(
          uid,
          name,
          String(u.initials || makeInitials(name)),
          role,
          roleLabel,
          department,
          hotelId,
          status,
          emailVerified,
          existing.id
        );
        emailToId.set(cleanEmail, existing.id);
      }
    }

    for (const [cleanEmail, pData] of permByEmail.entries()) {
      const uid = emailToId.get(cleanEmail);
      if (!uid || !Array.isArray(pData.permissions) || pData.permissions.length === 0) continue;
      db.prepare('DELETE FROM platform_user_permissions WHERE user_id = ?').run(uid);
      const stmt = db.prepare(
        `INSERT INTO platform_user_permissions (user_id, section_key, custom_role_name, can_view, can_create, can_edit, can_delete, can_approve, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      );
      for (const p of pData.permissions) {
        stmt.run(
          uid,
          p.section_key,
          pData.customRoleName || '',
          p.can_view ? 1 : 0,
          p.can_create ? 1 : 0,
          p.can_edit ? 1 : 0,
          p.can_delete ? 1 : 0,
          p.can_approve ? 1 : 0
        );
      }
    }
  } catch (err) {
    console.warn('Firebase SaaS sync skipped:', err instanceof Error ? err.message : err);
  }
}

export async function generatePasswordResetLink(email: string): Promise<string | null> {
  const fb = getFirebaseApp();
  if (!fb) return null;
  try {
    return await getAuth(fb).generatePasswordResetLink(email);
  } catch {
    return null;
  }
}

export async function generateEmailVerificationLink(email: string): Promise<string | null> {
  const fb = getFirebaseApp();
  if (!fb) return null;
  try {
    return await getAuth(fb).generateEmailVerificationLink(email);
  } catch {
    return null;
  }
}
