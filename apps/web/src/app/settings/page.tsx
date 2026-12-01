'use client';

import type { User } from '@vic/contracts';
import { Lock, Mail, Palette, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { Button, ErrorText, Field, Input, PageHeader, Skeleton } from '@/components/ui';
import { api, setAuth } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ThemeToggle } from '@/lib/theme';

export default function SettingsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [me, setMe] = useState<User | null>(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api<User>('/users/me').then(setMe).catch((e: Error) => setError(e.message));
  }, []);

  async function deleteEverything() {
    setDeleting(true);
    try {
      await api('/users/me', { method: 'DELETE' });
      setAuth(null);
      router.replace('/register');
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  return (
    <AppShell>
      <PageHeader title="Settings" description="Your account, appearance and data." />
      <ErrorText>{error}</ErrorText>

      <div className="divide-y divide-line rounded-xl border border-line bg-surface shadow-sm">
        <Section icon={UserRound} title="Account" description="The email you sign in with.">
          {me ? (
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="flex items-center gap-1.5 text-xs font-medium text-ink-3">
                  <Mail className="h-3.5 w-3.5" aria-hidden /> Email
                </dt>
                <dd className="mt-1 text-sm font-medium text-ink">{me.email}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-ink-3">Member since</dt>
                <dd className="mt-1 text-sm font-medium text-ink">
                  {new Date(me.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
                </dd>
              </div>
            </dl>
          ) : (
            <Skeleton className="h-10 w-72" />
          )}
        </Section>

        <Section icon={Palette} title="Appearance" description="Follow your system setting, or pick light or dark.">
          <ThemeToggle />
        </Section>

        <Section icon={ShieldCheck} title="Privacy" description="What RileyHire keeps about your interviews.">
          <ul className="space-y-2.5 text-sm text-ink-2">
            <li className="flex gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              Transcripts, timings and scorecards are stored so you can review them and track progress. Only you can see them.
            </li>
            <li className="flex gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              Audio is never recorded. Uploaded documents are used only to ground your interviews and are never written to logs.
            </li>
          </ul>
        </Section>

        <Section
          icon={Trash2}
          title="Delete my data"
          description="Permanently deletes your account, documents, search index entries, every transcript, timing and scorecard."
          danger
        >
          <div className="flex flex-wrap items-end gap-3">
            <Field label={<>Type <span className="font-semibold">{user?.email ?? 'your email'}</span> to confirm</>} className="w-full max-w-sm">
              <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={user?.email} />
            </Field>
            <Button variant="danger" icon={Trash2} loading={deleting} disabled={confirm !== user?.email} onClick={() => void deleteEverything()}>
              Delete everything
            </Button>
          </div>
          <p className="mt-3 text-xs text-ink-3">This cannot be undone.</p>
        </Section>
      </div>
    </AppShell>
  );
}

function Section({
  icon: Icon,
  title,
  description,
  danger = false,
  children,
}: {
  icon: typeof Lock;
  title: string;
  description: string;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4 p-6 md:grid-cols-[260px_1fr] md:gap-10">
      <div>
        <h2 className={`flex items-center gap-2 text-[15px] font-semibold ${danger ? 'text-critical-text' : 'text-ink'}`}>
          <Icon className="h-4 w-4" aria-hidden /> {title}
        </h2>
        <p className="mt-1.5 text-sm text-ink-2">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
