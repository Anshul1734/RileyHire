import type { ApiError, AuthResponse } from '@vic/contracts';

/**
 * Fetch wrapper for the API (via the same-origin /api proxy). The access token
 * lives only in memory; the refresh token is an httpOnly cookie. On a 401 the
 * client refreshes once and retries.
 */
let accessToken: string | null = null;
let refreshing: Promise<AuthResponse | null> | null = null;
/** Becomes true once the session has been restored (or found missing) after page load. */
let restored = false;
const listeners = new Set<(auth: AuthResponse | null) => void>();

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: ApiError,
  ) {
    super(message);
  }
}

export function onAuthChange(fn: (auth: AuthResponse | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setAuth(auth: AuthResponse | null): void {
  accessToken = auth?.accessToken ?? null;
  restored = true;
  for (const fn of listeners) fn(auth);
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<AuthResponse | null> {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
    .then(async (res) => {
      const auth = res.ok ? ((await res.json()) as AuthResponse) : null;
      setAuth(auth);
      return auth;
    })
    .catch(() => {
      setAuth(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
      restored = true;
    });
  return refreshing;
}

function messageOf(body: unknown, status: number): string {
  const m = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(m)) return m.join('; ');
  if (typeof m === 'string') return m;
  return `Request failed (${status})`;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  // After a full page load the access token is gone; restore it once before the first call
  // instead of letting every early request fail with 401 and retry.
  if (!accessToken && !restored && !path.startsWith('/auth/')) await refreshSession();
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`/api${path}`, { ...init, headers, body, credentials: 'include' });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const auth = await refreshSession();
    if (auth) return api<T>(path, init, false);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new HttpError(res.status, messageOf(data, res.status), data);
  return data as T;
}
