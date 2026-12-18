import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getDatabase } from 'firebase-admin/database';

let app: App | null = null;
let initAttempted = false;

export function isFirebaseAdminConfigured(): boolean {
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
  hotelId: string | null;
  hotelName: string | null;
  emailVerified?: boolean;
}) {
  const fb = getFirebaseApp();
  if (!fb) return { provisioned: false as const, uid: null };

  try {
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

    try {
      await firestore.collection('users').doc(userRecord.uid).set(
        {
          uid: userRecord.uid,
          email: params.email,
          fullName: params.displayName,
          role: params.role,
          hotelId: params.hotelId,
          hotelName: params.hotelName,
          status: 'active',
          emailVerified: userRecord.emailVerified,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } catch (fsErr) {
      console.warn('Firestore user profile sync skipped:', fsErr instanceof Error ? fsErr.message : fsErr);
    }

    if (process.env.FIREBASE_DATABASE_URL) {
      try {
        await getDatabase(fb).ref(`users/${userRecord.uid}`).set({
          uid: userRecord.uid,
          email: params.email,
          role: params.role,
          hotelId: params.hotelId,
          status: 'active',
        });
      } catch (rtErr) {
        console.warn('RTDB user sync skipped:', rtErr instanceof Error ? rtErr.message : rtErr);
      }
    }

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
  role: string;
  hotelId: string | null;
  hotelName: string | null;
  status: string;
  emailVerified?: boolean;
}) {
  const fb = getFirebaseApp();
  if (!fb) return;

  try {
    const auth = getAuth(fb);
    const firestore = getFirestoreDb(fb);
    const rec = params.uid
      ? await auth.getUser(params.uid)
      : await auth.getUserByEmail(params.email);

    await auth.updateUser(rec.uid, {
      disabled: params.status !== 'active',
      ...(params.emailVerified !== undefined ? { emailVerified: params.emailVerified } : {}),
    });
    await auth.setCustomUserClaims(rec.uid, {
      role: params.role,
      hotelId: params.hotelId,
    });

    await firestore.collection('users').doc(rec.uid).set(
      {
        uid: rec.uid,
        email: params.email,
        role: params.role,
        hotelId: params.hotelId,
        hotelName: params.hotelName,
        status: params.status,
        emailVerified: params.emailVerified ?? rec.emailVerified,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (process.env.FIREBASE_DATABASE_URL) {
      await getDatabase(fb).ref(`users/${rec.uid}`).update({
        role: params.role,
        hotelId: params.hotelId,
        status: params.status,
      });
    }
  } catch (err) {
    console.warn('Firebase user sync skipped:', err instanceof Error ? err.message : err);
  }
}

export async function removeFirebaseAccount(uid?: string | null, email?: string) {
  const fb = getFirebaseApp();
  if (!fb) return;
  try {
    const auth = getAuth(fb);
    const rec = uid ? await auth.getUser(uid) : email ? await auth.getUserByEmail(email) : null;
    if (!rec) return;
    await auth.deleteUser(rec.uid);
    await getFirestoreDb(fb).collection('users').doc(rec.uid).delete();
    if (process.env.FIREBASE_DATABASE_URL) {
      await getDatabase(fb).ref(`users/${rec.uid}`).remove();
    }
  } catch {
    // ignore
  }
}

export async function syncHotelDocToFirebase(hotel: {
  id: string;
  hotel_name: string;
  branch_name: string;
  owner_uid?: string | null;
  owner_email: string;
  owner_name: string;
  status: string;
  verified: number;
  total_rooms: number;
}) {
  const fb = getFirebaseApp();
  if (!fb) return;
  try {
    await getFirestoreDb(fb).collection('hotels').doc(hotel.id).set(
      {
        hotelId: hotel.id,
        name: hotel.hotel_name,
        hotelName: hotel.hotel_name,
        branchName: hotel.branch_name,
        ownerUid: hotel.owner_uid || hotel.owner_email,
        ownerEmail: hotel.owner_email,
        ownerName: hotel.owner_name,
        status: hotel.status,
        verified: Boolean(hotel.verified),
        totalRooms: hotel.total_rooms,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Hotel Firestore sync warning:', err instanceof Error ? err.message : err);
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
