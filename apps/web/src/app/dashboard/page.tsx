'use client';

import type { LatencyResponse, SessionSummary, TrendsResponse } from '@vic/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { TrendChart } from '@/components/charts';
import { Badge, Card, Empty, ErrorText, StatTile } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, ms, PIPELINE_LABEL, score, statusTone, TYPE_LABEL, withinBudget } from '@/lib/format';

interface Summary {
  scored: number;
  averageOverall: number | null;
  bestOverall: number | null;
}

export default function DashboardPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [trends, setTrends] = useState<TrendsResponse | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [latency, setLatency] = useState<LatencyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<Summary>('/analytics/summary'),
      api<TrendsResponse>('/analytics/trends'),
      api<SessionSummary[]>('/sessions?limit=15'),
      api<LatencyResponse>('/analytics/latency'),
    ])
      .then(([s, t, list, l]) => {
        setSummary(s);
        setTrends(t);
        setSessions(list);
        setLatency(l);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const cascade = latency?.rows.find((r) => r.pipeline === 'CASCADE');

  return (
    <AppShell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Your progress</h1>
          <p className="text-sm text-ink-2">Scores, weak areas and how fast the interviewer responded.</p>
        </div>
        <Link href="/targets" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink">
          Start a practice interview
        </Link>
      </div>
      <ErrorText>{error}</ErrorText>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Scored interviews" value={summary?.scored ?? '—'} />
        <StatTile label="Average score" value={score(summary?.averageOverall)} hint="out of 100" />
        <StatTile label="Best score" value={score(summary?.bestOverall)} hint="out of 100" />
        <StatTile
          label="Response time (p50)"
          value={ms(cascade?.endToEnd.p50)}
          hint={cascade ? `p95 ${ms(cascade.endToEnd.p95)} · budget ${latency?.budgetMs} ms` : 'no voice turns yet'}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Overall score over time" className="lg:col-span-2">
          {trends && trends.points.length > 0 ? (
            <TrendChart points={trends.points} />
          ) : (
            <Empty title="No scored interviews yet">Finish an interview to see your trend.</Empty>
          )}
        </Card>
        <Card title="Focus areas">
          {trends?.weakestDimensions.length ? (
            <ul className="space-y-3">
              {trends.weakestDimensions.map((d) => (
                <li key={d.key}>
                  <div className="flex justify-between text-sm">
                    <span>{d.label}</span>
                    <span className="tabular text-ink-2">{d.average.toFixed(1)} / 5</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                    <div className="h-full rounded-full" style={{ width: `${(d.average / 5) * 100}%`, background: 'var(--series-1)' }} />
                  </div>
                </li>
              ))}
              <li className="pt-1 text-xs text-ink-2">Your lowest-scoring rubric dimensions on average. The interviewer revisits these.</li>
            </ul>
          ) : (
            <Empty title="Nothing yet" />
          )}
        </Card>
      </div>

      <Card title="Recent sessions" className="mt-4">
        {sessions && sessions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-ink-2">
                <tr>
                  <th className="py-2 pr-4 font-medium">When</th>
                  <th className="py-2 pr-4 font-medium">Role</th>
                  <th className="hidden py-2 pr-4 font-medium md:table-cell">Type</th>
                  <th className="hidden py-2 pr-4 font-medium lg:table-cell">Pipeline</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="py-2 pr-4">
                      <Link className="text-accent" href={s.status === 'ACTIVE' ? `/interview/${s.id}` : `/sessions/${s.id}`}>
                        {dateTime(s.startedAt)}
                      </Link>
                    </td>
                    <td className="py-2 pr-4">{s.role}{s.company ? ` · ${s.company}` : ''}</td>
                    <td className="hidden py-2 pr-4 md:table-cell">{TYPE_LABEL[s.interviewType]}</td>
                    <td className="hidden py-2 pr-4 text-ink-2 lg:table-cell">{PIPELINE_LABEL[s.pipeline]}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={statusTone(s.status)}>{s.status.toLowerCase()}</Badge>
                    </td>
                    <td className="tabular py-2 text-right font-medium">{score(s.overall)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No sessions yet">
            <Link className="text-accent" href="/targets">Set up an interview target</Link> to begin.
          </Empty>
        )}
      </Card>
      {cascade && !withinBudget(cascade.endToEnd.p50) && (
        <p className="mt-3 text-xs text-ink-2">Median response time is above the {latency?.budgetMs} ms budget; see Metrics for the stage breakdown.</p>
      )}
    </AppShell>
  );
}
