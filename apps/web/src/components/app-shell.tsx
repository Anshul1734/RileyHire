'use client';

import { Activity, History, LayoutDashboard, LogOut, Menu, Mic, Plus, Settings, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { ThemeToggle } from '@/lib/theme';
import { Avatar, cx, IconButton, LinkButton, Logo, Spinner } from './ui';

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/targets', label: 'Practice', icon: Mic },
  { href: '/sessions', label: 'Sessions', icon: History },
  { href: '/metrics', label: 'Metrics', icon: Activity },
  { href: '/settings', label: 'Settings', icon: Settings },
];

/**
 * Signed-in layout with an auth guard (signed-out visitors go to /login).
 * `focus` drops the navigation for the live interview room.
 */
export function AppShell({ children, focus = false }: { children: ReactNode; focus?: boolean }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (ready && !user) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [ready, user, router, path]);

  useEffect(() => setMenuOpen(false), [path]);

  if (!ready || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (focus) return <>{children}</>;

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-line bg-surface lg:block">
        <Sidebar path={path} />
      </aside>

      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-surface/85 px-4 backdrop-blur lg:hidden">
        <Link href="/dashboard" aria-label="RileyHire home">
          <Logo size={26} />
        </Link>
        <IconButton icon={Menu} label="Open menu" onClick={() => setMenuOpen(true)} />
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button aria-label="Close menu" className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
          <div className="animate-fade-up absolute inset-y-0 left-0 w-72 max-w-[85%] border-r border-line bg-surface shadow-lg">
            <IconButton icon={X} label="Close menu" className="absolute right-3 top-3" onClick={() => setMenuOpen(false)} />
            <Sidebar path={path} />
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-10 lg:py-10">{children}</main>
    </div>
  );
}

function Sidebar({ path }: { path: string }) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const active = (href: string) => path === href || path.startsWith(`${href}/`);

  return (
    <div className="flex h-full flex-col px-3 py-4">
      <Link href="/dashboard" className="mb-6 px-2 pt-1" aria-label="RileyHire home">
        <Logo />
      </Link>

      <LinkButton href="/targets" icon={Plus} className="mb-5 w-full">
        New interview
      </LinkButton>

      <nav aria-label="Main" className="space-y-0.5">
        {NAV.map((n) => {
          const on = active(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={on ? 'page' : undefined}
              className={cx(
                'flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors',
                on ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:bg-surface-2/70 hover:text-ink',
              )}
            >
              <n.icon className={cx('h-4 w-4', on ? 'text-ink' : 'text-ink-3')} aria-hidden />
              {n.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto space-y-3 border-t border-line pt-4">
        <ThemeToggle compact />
        <div className="flex items-center gap-2.5 rounded-lg px-1">
          <Avatar label={user?.email ?? '?'} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-ink" title={user?.email}>
              {user?.email}
            </p>
            <p className="text-xs text-ink-3">Signed in</p>
          </div>
          <IconButton icon={LogOut} label="Sign out" onClick={() => void logout().then(() => router.replace('/login'))} />
        </div>
      </div>
    </div>
  );
}
