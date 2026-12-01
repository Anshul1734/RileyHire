'use client';

import type { SessionSummary } from '@vic/contracts';
import { History, Mic } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { SessionTable } from '@/components/session-table';
import { Card, Empty, ErrorText, LinkButton, PageHeader, Segmented, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';

type Filter = 'all' | 'completed' | 'progress' | 'ended';

export default function SessionsPage() {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<SessionSummary[]>('/sessions?limit=200')
      .then(setSessions)
      .catch((e: Error) => setError(e.message));
  }, []);

  const counts = useMemo(() => {
    const list = sessions ?? [];
    return {
      all: list.length,
      completed: list.filter((s) => s.status === 'COMPLETED').length,
      progress: list.filter((s) => s.status === 'ACTIVE' || s.status === 'ENDING').length,
      ended: list.filter((s) => s.status === 'ABANDONED').length,
    };
  }, [sessions]);

  const shown = (sessions ?? []).filter((s) =>
    filter === 'all'
      ? true
      : filter === 'completed'
        ? s.status === 'COMPLETED'
        : filter === 'progress'
          ? s.status === 'ACTIVE' || s.status === 'ENDING'
          : s.status === 'ABANDONED',
  );

  return (
    <AppShell>
      <PageHeader
        title="Sessions"
        description="Every interview you have done, with its status and score. Open one for the full report and transcript."
        actions={
          <LinkButton href="/targets" icon={Mic}>
            New interview
          </LinkButton>
        }
      />
      <ErrorText>{error}</ErrorText>

      <Card
        title={
          <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-1">
          <Segmented<Filter>
            label="Filter sessions"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All ${counts.all}` },
              { value: 'completed', label: `Completed ${counts.completed}` },
              { value: 'progress', label: `In progress ${counts.progress}` },
              { value: 'ended', label: `Ended early ${counts.ended}` },
            ]}
          />
          </div>
        }
      >
        {!sessions ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : shown.length ? (
          <SessionTable sessions={shown} detailed />
        ) : (
          <Empty
            icon={History}
            title={sessions.length ? 'No sessions match this filter' : 'No sessions yet'}
            action={!sessions.length && <LinkButton href="/targets">Start your first interview</LinkButton>}
          >
            {sessions.length ? 'Try another filter.' : 'Interviews you run will appear here.'}
          </Empty>
        )}
      </Card>
    </AppShell>
  );
}
