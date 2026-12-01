'use client';

import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/lib/auth';
import { Button, ErrorText, Field, Input, Logo } from './ui';

const POINTS = [
  'Questions grounded in your resume and the job description',
  'Talk naturally: interrupt, pause and think out loud',
  'A rubric scorecard with evidence from your own answers',
];

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (mode === 'login' ? login : register)({ email, password });
      const next = params.get('next');
      router.replace(next?.startsWith('/') ? next : mode === 'register' ? '/targets' : '/dashboard');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(0,560px)]">
      <aside className="relative hidden overflow-hidden border-r border-line bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="bg-grid pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_70%)]" />
        <Link href="/" className="relative" aria-label="RileyHire home">
          <Logo />
        </Link>
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight text-ink">
            The interview practice partner that actually listens.
          </h2>
          <ul className="mt-8 space-y-4">
            {POINTS.map((p) => (
              <li key={p} className="flex gap-3 text-[15px] text-ink-2">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
                {p}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-ink-3">Transcripts stay private to you. Audio is never recorded.</p>
      </aside>

      <div className="flex items-center justify-center px-4 py-12 sm:px-8">
        <form onSubmit={submit} className="w-full max-w-sm">
          <Link href="/" className="mb-10 inline-block lg:hidden" aria-label="RileyHire home">
            <Logo />
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
          <p className="mt-2 text-sm text-ink-2">
            {mode === 'login' ? 'Sign in to continue practising with Riley.' : 'Start practising interviews out loud in minutes.'}
          </p>

          <div className="mt-8 space-y-4">
            <Field label="Email">
              <Input
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Password" hint={mode === 'register' ? 'At least 8 characters.' : undefined}>
              <Input
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={8}
                required
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <ErrorText>{error}</ErrorText>
            <Button type="submit" size="lg" loading={busy} className="w-full">
              {mode === 'login' ? 'Sign in' : 'Create account'}
            </Button>
          </div>

          <p className="mt-6 text-center text-sm text-ink-2">
            {mode === 'login' ? (
              <>
                New to RileyHire?{' '}
                <Link className="font-medium text-accent hover:underline" href="/register">
                  Create an account
                </Link>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <Link className="font-medium text-accent hover:underline" href="/login">
                  Sign in
                </Link>
              </>
            )}
          </p>
        </form>
      </div>
    </div>
  );
}
