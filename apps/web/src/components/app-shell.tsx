'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { Button, Spinner } from './ui';

const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/targets', label: 'Practice' },
  { href: '/metrics', label: 'Metrics' },
  { href: '/settings', label: 'Settings' },
];

/** Navigation plus an auth guard: signed-out visitors are sent to /login. */
export function AppShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { user, ready, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();

  useEffect(() => {
    if (ready && !user) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [ready, user, router, path]);

  if (!ready || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/dashboard" className="mr-auto text-sm font-semibold text-ink sm:mr-0">
            RileyHire
          </Link>
          <nav className="order-last -mx-1 flex w-full gap-1 overflow-x-auto sm:order-none sm:mx-0 sm:w-auto sm:flex-1">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={`rounded-md px-3 py-1.5 text-sm ${path.startsWith(n.href) ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <span className="hidden text-xs text-ink-2 sm:inline">{user.email}</span>
          <Button variant="ghost" onClick={() => void logout().then(() => router.replace('/login'))}>
            Sign out
          </Button>
        </div>
      </header>
      <main className={`mx-auto px-4 py-6 ${wide ? 'max-w-7xl' : 'max-w-6xl'}`}>{children}</main>
    </div>
  );
}
