'use client';

import type { SessionSummary } from '@vic/contracts';
import { ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { dateTime, duration, PIPELINE_SHORT, score, statusLabel, statusTone, TYPE_LABEL } from '@/lib/format';
import { Badge, cx, Table, td, th } from './ui';

/** Sessions as a table; each row opens the live room (if active) or the report. */
export function SessionTable({ sessions, detailed = false }: { sessions: SessionSummary[]; detailed?: boolean }) {
  const router = useRouter();
  const href = (s: SessionSummary) => (s.status === 'ACTIVE' ? `/interview/${s.id}` : `/sessions/${s.id}`);
  return (
    <Table>
      <thead>
        <tr>
          <th className={th}>Role</th>
          <th className={cx(th, 'hidden md:table-cell')}>Type</th>
          {detailed && <th className={cx(th, 'hidden lg:table-cell')}>Pipeline</th>}
          {detailed && <th className={cx(th, 'hidden lg:table-cell')}>Duration</th>}
          <th className={cx(th, 'hidden sm:table-cell')}>Date</th>
          <th className={th}>Status</th>
          <th className={cx(th, 'text-right')}>Score</th>
          <th className={cx(th, 'w-8')} aria-label="Open" />
        </tr>
      </thead>
      <tbody>
        {sessions.map((s) => (
          <tr
            key={s.id}
            onClick={() => router.push(href(s))}
            className="group cursor-pointer transition-colors hover:bg-surface-2/60"
          >
            <td className={cx(td, 'whitespace-normal')}>
              <a
                href={href(s)}
                onClick={(e) => {
                  e.preventDefault();
                  router.push(href(s));
                }}
                className="rounded font-medium text-ink"
              >
                {s.role}
              </a>
              {s.company && <span className="hidden text-ink-3 sm:inline"> · {s.company}</span>}
            </td>
            <td className={cx(td, 'hidden text-ink-2 md:table-cell')}>{TYPE_LABEL[s.interviewType]}</td>
            {detailed && <td className={cx(td, 'hidden text-ink-2 lg:table-cell')}>{PIPELINE_SHORT[s.pipeline]}</td>}
            {detailed && <td className={cx(td, 'tabular hidden text-ink-2 lg:table-cell')}>{duration(s.startedAt, s.endedAt)}</td>}
            <td className={cx(td, 'hidden text-ink-2 sm:table-cell')}>{dateTime(s.startedAt)}</td>
            <td className={td}>
              <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
            </td>
            <td className={cx(td, 'tabular text-right font-semibold')}>{score(s.overall)}</td>
            <td className={cx(td, 'pl-0 text-ink-3')}>
              <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
