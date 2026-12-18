import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported, type Analytics } from 'firebase/analytics';
import {
  getAuth,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  type Auth,
  type User as FirebaseUser,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getDatabase, ref, onValue, set, type Database } from 'firebase/database';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
};

const firestoreDbId = import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || '(default)';

export function isFirebaseBrowserConfigured(): boolean {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId);
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let firestore: Firestore | null = null;
let rtdb: Database | null = null;
let analytics: Analytics | null = null;

function ensureFirebase() {
  if (!isFirebaseBrowserConfigured()) return null;
  if (!app) {
    app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
    auth = getAuth(app);
    firestore = firestoreDbId && firestoreDbId !== '(default)' ? getFirestore(app, firestoreDbId) : getFirestore(app);
    if (firebaseConfig.databaseURL) {
      rtdb = getDatabase(app);
    }
    if (firebaseConfig.measurementId && typeof window !== 'undefined') {
      isAnalyticsSupported()
        .then(ok => {
          if (ok && app) analytics = getAnalytics(app);
        })
        .catch(() => {});
    }
  }
  return { app, auth, firestore, rtdb, analytics };
}

export async function firebaseSignInEmailPassword(email: string, password: string): Promise<{
  idToken: string;
  emailVerified: boolean;
  firebaseUser: FirebaseUser;
}> {
  const fb = ensureFirebase();
  if (!fb || !fb.auth) {
    throw new Error('AUTH_SERVICE_UNAVAILABLE');
  }
  const cred = await signInWithEmailAndPassword(fb.auth, email, password);
  const idToken = await cred.user.getIdToken();
  return {
    idToken,
    emailVerified: cred.user.emailVerified,
    firebaseUser: cred.user,
  };
}

export async function firebaseSendResetEmail(email: string): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !fb.auth) {
    throw new Error('AUTH_SERVICE_UNAVAILABLE');
  }
  await sendPasswordResetEmail(fb.auth, email);
}

export async function firebaseResendVerificationEmail(): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !fb.auth || !fb.auth.currentUser) {
    throw new Error('AUTH_SERVICE_UNAVAILABLE');
  }
  await sendEmailVerification(fb.auth.currentUser);
}

export async function firebaseSignOutBrowser(): Promise<void> {
  const fb = ensureFirebase();
  if (fb?.auth) {
    await signOut(fb.auth).catch(() => {});
  }
}

export function subscribeRtdbRoomStatus(
  hotelId: string,
  onData: (data: Record<string, { status: string; hkStatus: string; updatedAt: string }>) => void
) {
  const fb = ensureFirebase();
  if (!fb?.rtdb || !hotelId) return () => {};
  const r = ref(fb.rtdb, `live_room_status/${hotelId}`);
  const unsub = onValue(r, snap => {
    const val = snap.val();
    if (val && typeof val === 'object') onData(val);
  });
  return () => unsub();
}

export async function publishRtdbPresence(hotelId: string, uid: string, role: string) {
  const fb = ensureFirebase();
  if (!fb?.rtdb || !hotelId || !uid) return;
  try {
    await set(ref(fb.rtdb, `presence/${hotelId}/${uid}`), {
      uid,
      role,
      online: true,
      lastSeen: new Date().toISOString(),
    });
  } catch {
    // non-fatal
  }
}

export { ensureFirebase };
