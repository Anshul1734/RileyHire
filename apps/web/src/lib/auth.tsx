'use client';

import type { AuthResponse, Credentials, User } from '@vic/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onAuthChange, refreshSession, setAuth } from './api';

interface AuthState {
  user: User | null;
  ready: boolean;
  login(c: Credentials): Promise<void>;
  register(c: Credentials): Promise<void>;
  logout(): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const off = onAuthChange((auth) => setUser(auth?.user ?? null));
    // Restore the session from the refresh cookie on page load.
    void refreshSession().finally(() => setReady(true));
    return () => {
      off();
    };
  }, []);

  const login = useCallback(async (c: Credentials) => {
    setAuth(await api<AuthResponse>('/auth/login', { method: 'POST', json: c }));
  }, []);
  const register = useCallback(async (c: Credentials) => {
    setAuth(await api<AuthResponse>('/auth/register', { method: 'POST', json: c }));
  }, []);
  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setAuth(null);
  }, []);

  const value = useMemo(() => ({ user, ready, login, register, logout }), [user, ready, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
