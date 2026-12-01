'use client';

import type { Document, LatencyResponse, SessionSummary, Target, TrendsResponse } from '@vic/contracts';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Gauge,
  LineChart as LineChartIcon,
  Mic,
  Target as TargetIcon,
  Timer,
  Trophy,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { TrendChart } from '@/components/charts';
import { SessionTable } from '@/components/session-table';
import { Card, cx, Empty, ErrorText, LinkButton, PageLoader, StatTile } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ms, score } from '@/lib/format';

interface Summary {
  scored: number;
  averageOverall: number | null;
  bestOverall: number | null;
}

interface Data {
  summary: Summary;
  trends: TrendsResponse;
  sessions: SessionSummary[];
  latency: LatencyResponse;
  documents: Document[];
  targets: Target[];
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<Summary>('/analytics/summary'),
      api<TrendsResponse>('/analytics/trends'),
      api<SessionSummary[]>('/sessions?limit=8'),
      api<LatencyResponse>('/analytics/latency'),
      api<Document[]>('/documents'),
      api<Target[]>('/targets'),
    ])
      .then(([summary, trends, sessions, latency, documents, targets]) =>
        setData({ summary, trends, sessions, latency, documents, targets }),
      )
      .catch((e: Error) => setError(e.message));
  }, []);

  const name = user?.email.split('@')[0] ?? '';

  return (
    <AppShell>
      {error && <ErrorText>{error}</ErrorText>}
      {!data ? (
        !error && <PageLoader />
      ) : (
        <Overview data={data} name={name} />
      )}
    </AppShell>
  );
}

function Overview({ data, name }: { data: Data; name: string }) {
  const { summary, trends, sessions, latency, documents, targets } = data;
  const cascade = latency.rows.find((r) => r.pipeline === 'CASCADE');
  const hasResume = documents.some((d) => d.kind === 'RESUME' && d.status === 'READY');
  const isNew = sessions.length === 0;

  return (
    <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-ink-3">{greeting()}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{name ? `Welcome back, ${name}` : 'Welcome back'}</h1>
          <p className="mt-1.5 text-sm text-ink-2">Your interview performance, focus areas and how quickly Riley responded.</p>
        </div>
        <LinkButton href="/targets" icon={Mic}>
          Start an interview
        </LinkButton>
      </div>

      {isNew && <GetStarted hasResume={hasResume} hasTarget={targets.length > 0} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={ClipboardCheck} label="Scored interviews" value={summary.scored} hint={`${sessions.length ? 'across all targets' : 'none yet'}`} />
        <StatTile icon={Gauge} label="Average score" value={score(summary.averageOverall)} hint="out of 100" />
        <StatTile icon={Trophy} label="Best score" value={score(summary.bestOverall)} hint="out of 100" />
        <StatTile
          icon={Timer}
          label="Response time (p50)"
          value={ms(cascade?.endToEnd.p50)}
          hint={cascade ? `p95 ${ms(cascade.endToEnd.p95)} · budget ${latency.budgetMs} ms` : 'no voice turns yet'}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Score over time" description="Overall score per interview and a 3-session average" className="lg:col-span-2">
          {trends.points.length > 0 ? (
            <TrendChart points={trends.points} />
          ) : (
            <Empty icon={LineChartIcon} title="No scored interviews yet">
              Finish an interview to see your trend here.
            </Empty>
          )}
        </Card>
        <Card title="Focus areas" description="Your lowest-scoring rubric dimensions">
          {trends.weakestDimensions.length ? (
            <ul className="space-y-4">
              {trends.weakestDimensions.map((d) => (
                <li key={d.key}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium text-ink">{d.label}</span>
                    <span className="tabular text-ink-3">{d.average.toFixed(1)} / 5</span>
                  </div>
                  <div className="mt-2 flex gap-[3px]" aria-hidden>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span
                        key={n}
                        className="h-1.5 flex-1 rounded-full"
                        style={{
                          background:
                            n <= Math.floor(d.average)
                              ? 'var(--series-1)'
                              : n - 1 < d.average
                                ? 'color-mix(in srgb, var(--series-1) 45%, var(--surface-3))'
                                : 'var(--surface-3)',
                        }}
                      />
                    ))}
                  </div>
                </li>
              ))}
              <li className="border-t border-line pt-3 text-xs text-ink-3">Riley revisits these topics in your next interviews.</li>
            </ul>
          ) : (
            <Empty icon={TargetIcon} title="Nothing to focus on yet">
              Weak areas appear after your first scored interview.
            </Empty>
          )}
        </Card>
      </div>

      <Card
        title="Recent sessions"
        className="mt-4"
        action={
          sessions.length > 0 && (
            <Link href="/sessions" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
              View all <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )
        }
      >
        {sessions.length > 0 ? (
          <SessionTable sessions={sessions} />
        ) : (
          <Empty icon={Mic} title="No sessions yet" action={<LinkButton href="/targets">Set up your first interview</LinkButton>}>
            Your interviews and their scores will be listed here.
          </Empty>
        )}
      </Card>
    </>
  );
}

function GetStarted({ hasResume, hasTarget }: { hasResume: boolean; hasTarget: boolean }) {
  const steps = [
    { done: hasResume, title: 'Upload your resume', body: 'So Riley can ask about your own projects.' },
    { done: hasTarget, title: 'Create an interview target', body: 'Pick the role, company and interview type.' },
    { done: false, title: 'Have your first interview', body: 'Talk to Riley and get a scored report.' },
  ];
  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold">Get started</h2>
          <p className="mt-1 text-sm text-ink-2">Three quick steps to your first scored interview.</p>
        </div>
        <LinkButton href="/targets" variant="secondary" icon={ArrowRight}>
          Continue setup
        </LinkButton>
      </div>
      <ol className="mt-5 grid gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li
            key={s.title}
            className={cx('flex gap-3 rounded-lg border p-4', s.done ? 'border-transparent bg-good-soft' : 'border-line bg-page')}
          >
            {s.done ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-good" aria-label="Done" />
            ) : (
              <Circle className="h-5 w-5 shrink-0 text-ink-3" aria-label={`Step ${i + 1}`} />
            )}
            <div>
              <p className={cx('text-sm font-medium', s.done ? 'text-good' : 'text-ink')}>{s.title}</p>
              <p className="mt-0.5 text-xs text-ink-2">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
