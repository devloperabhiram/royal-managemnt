import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api, ApiError, setActiveHotelId } from '../api/client.ts';
import {
  firebaseSendResetEmail,
  firebaseSignInEmailPassword,
  firebaseSignOutBrowser,
  isFirebaseBrowserConfigured,
} from '../lib/firebaseClient.ts';
import type { AuthUser, ModuleKey, Shift } from '../types/pms.ts';

export interface PlatformSectionPerm {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
}

export interface SubscriptionAlert {
  status: 'ACTIVE' | 'GRACE_WARNING' | 'EXPIRED_DEACTIVATE' | string;
  inGrace: boolean;
  expired: boolean;
  graceEndsAt: string | null;
  expiresAt: string | null;
  hoursRemaining: number | null;
  warning: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  permissions: ModuleKey[];
  platformPermissions: Record<string, PlatformSectionPerm>;
  subscriptionAlert: SubscriptionAlert | null;
  activeShift: Shift | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  hasAccess: (module: ModuleKey) => boolean;
  hasPlatformPerm: (sectionKey: string, action?: keyof PlatformSectionPerm) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [permissions, setPermissions] = useState<ModuleKey[]>([]);
  const [platformPermissions, setPlatformPermissions] = useState<Record<string, PlatformSectionPerm>>({});
  const [subscriptionAlert, setSubscriptionAlert] = useState<SubscriptionAlert | null>(null);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    try {
      const data = await api<{
        user: AuthUser;
        permissions: ModuleKey[];
        platformPermissions?: Record<string, PlatformSectionPerm>;
        subscriptionAlert?: SubscriptionAlert | null;
        activeShift: Shift | null;
      }>('/api/auth/me');
      setUser(data.user);
      setPermissions(data.permissions);
      setPlatformPermissions(data.platformPermissions || {});
      setSubscriptionAlert(data.subscriptionAlert || null);
      setActiveShift(data.activeShift);
    } catch {
      setUser(null);
      setPermissions([]);
      setPlatformPermissions({});
      setSubscriptionAlert(null);
      setActiveShift(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = async (email: string, password: string) => {
    try {
      if (isFirebaseBrowserConfigured()) {
        try {
          const fbRes = await firebaseSignInEmailPassword(email.trim(), password);
          const data = await api<{
            user: AuthUser;
            permissions: ModuleKey[];
            platformPermissions?: Record<string, PlatformSectionPerm>;
            subscriptionAlert?: SubscriptionAlert | null;
            activeShift: Shift | null;
          }>('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ idToken: fbRes.idToken }),
          });
          setUser(data.user);
          setPermissions(data.permissions);
          setPlatformPermissions(data.platformPermissions || {});
          setSubscriptionAlert(data.subscriptionAlert || null);
          setActiveShift(data.activeShift);
          return;
        } catch (fbErr) {
          if (fbErr instanceof ApiError) {
            if (fbErr.status === 401) throw new Error('Invalid email or password.');
            if (fbErr.status === 403) throw new Error(fbErr.message);
            throw new Error('An internal error occurred.');
          }
          // If Firebase user hasn't been synced yet or Email/Password provider isn't enabled,
          // let backend /api/auth/login verify credentials against SQLite & auto-sync Firebase.
          const code = (fbErr as { code?: string })?.code || '';
          const allowBackendVerify =
            code === 'auth/invalid-credential' ||
            code === 'auth/user-not-found' ||
            code === 'auth/wrong-password' ||
            code === 'auth/operation-not-allowed' ||
            code === 'auth/network-request-failed' ||
            code === 'auth/configuration-not-found';
          if (!allowBackendVerify) {
            if (code === 'auth/invalid-email') throw new Error('Invalid email or password.');
            throw new Error('An internal error occurred.');
          }
        }
      }

      const data = await api<{
        user: AuthUser;
        permissions: ModuleKey[];
        platformPermissions?: Record<string, PlatformSectionPerm>;
        subscriptionAlert?: SubscriptionAlert | null;
        activeShift: Shift | null;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setUser(data.user);
      setPermissions(data.permissions);
      setPlatformPermissions(data.platformPermissions || {});
      setSubscriptionAlert(data.subscriptionAlert || null);
      setActiveShift(data.activeShift);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401 || err.status === 400) throw new Error('Invalid email or password.');
        if (err.status === 403) throw new Error(err.message);
        throw new Error('An internal error occurred.');
      }
      if (err instanceof Error && (err.message === 'Invalid email or password.' || err.message.includes('verify') || err.message.includes('suspended') || err.message.includes('expired'))) {
        throw err;
      }
      throw new Error('An internal error occurred.');
    }
  };

  const requestPasswordReset = async (email: string) => {
    try {
      if (isFirebaseBrowserConfigured()) {
        await firebaseSendResetEmail(email.trim()).catch(() => {});
      }
      await api('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
    } catch {
      throw new Error('An internal error occurred.');
    }
  };

  const logout = async () => {
    await firebaseSignOutBrowser();
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setActiveHotelId('');
    setUser(null);
    setPermissions([]);
    setPlatformPermissions({});
    setSubscriptionAlert(null);
    setActiveShift(null);
  };

  const hasAccess = (mod: ModuleKey) => permissions.includes(mod);
  const hasPlatformPerm = (sectionKey: string, action: keyof PlatformSectionPerm = 'view') => {
    if (!user) return false;
    if (user.role === 'super_admin') return sectionKey.startsWith('sa-');
    if (user.role === 'developer') {
      if (!sectionKey.startsWith('dev-')) return false;
      return platformPermissions[sectionKey] ? Boolean(platformPermissions[sectionKey][action]) : true;
    }
    return Boolean(platformPermissions[sectionKey]?.[action]);
  };

  return (
    <AuthContext.Provider value={{ user, permissions, platformPermissions, subscriptionAlert, activeShift, loading, login, requestPasswordReset, logout, refreshSession, hasAccess, hasPlatformPerm }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
