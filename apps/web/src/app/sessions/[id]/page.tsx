'use client';

import type { RealtimeEvent, SessionDetail } from '@vic/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { STAGE_LEGEND } from '@/components/charts';
import { TranscriptTurn } from '@/components/transcript';
import { Badge, Card, Empty, ErrorText, Spinner, StatTile } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, ms, PIPELINE_LABEL, score, statusTone, TYPE_LABEL } from '@/lib/format';
import { useSessionEvents } from '@/lib/realtime';

export default function SessionReportPage() {
  const { id } = useParams<{ id: string }>();
  const [s, setS] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api<SessionDetail>(`/sessions/${id}`).then(setS), [id]);

  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  // While the judge runs, poll as a fallback to the realtime notification.
  useEffect(() => {
    if (s?.status !== 'ENDING') return;
    const t = setInterval(() => void load().catch(() => undefined), 2500);
    return () => clearInterval(t);
  }, [s?.status, load]);

  useSessionEvents(
    s?.status === 'ENDING' ? id : null,
    useCallback((e: RealtimeEvent) => {
      if (e.type === 'scorecard_ready' || e.type === 'session_status') void load();
    }, [load]),
  );

  if (error) {
    return (
      <AppShell>
        <ErrorText>{error}</ErrorText>
      </AppShell>
    );
  }
  if (!s) {
    return (
      <AppShell>
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      </AppShell>
    );
  }

  const card = s.scorecard;
  const timed = s.turns.filter((t) => t.metric);
  const e2e = timed.map((t) => t.metric!.endToEndMs).sort((a, b) => a - b);
  const median = e2e.length ? e2e[Math.floor((e2e.length - 1) / 2)] : null;

  return (
    <AppShell>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/dashboard" className="text-xs text-ink-2 hover:text-ink">
            ← Dashboard
          </Link>
          <h1 className="mt-1 text-xl font-semibold">
            {s.role}
            {s.company && <span className="font-normal text-ink-2"> · {s.company}</span>}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-2">
            <Badge tone={statusTone(s.status)}>{s.status.toLowerCase()}</Badge>
            <span>{TYPE_LABEL[s.interviewType]}</span>
            <span>·</span>
            <span>{PIPELINE_LABEL[s.pipeline]}</span>
            <span>·</span>
            <span>{dateTime(s.startedAt)}</span>
          </div>
        </div>
      </div>

      {s.status === 'ENDING' && (
        <Card className="mb-4">
          <div className="flex items-center gap-3 text-sm">
            <Spinner /> Scoring your interview against the rubric…
          </div>
        </Card>
      )}
      {s.status === 'ABANDONED' && (
        <Card className="mb-4">
          <p className="text-sm">
            This session ended without a scorecard ({s.endReason?.replace(/_/g, ' ') ?? 'abandoned'}).{' '}
            {s.endReason?.startsWith('agent_error') && 'The voice pipeline failed repeatedly; please try again.'}
            {s.endReason === 'conduct' &&
              'Riley ended this interview because the conversation became abusive or inappropriate. You can start a new practice session whenever you are ready.'}
          </p>
        </Card>
      )}
      {s.status === 'COMPLETED' && !card && (
        <Card className="mb-4">
          <p className="text-sm">The interview finished but the scorecard could not be generated ({s.endReason}).</p>
        </Card>
      )}

      {card && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Overall" value={score(card.overall)} hint="out of 100" />
            <StatTile label="Speaking pace" value={card.wordsPerMinute ? `${Math.round(card.wordsPerMinute)} wpm` : '—'} hint="130–160 is comfortable" />
            <StatTile
              label="Filler words"
              value={card.fillerWordCount}
              hint={card.rubric.speech?.fillerWordsPerMin != null ? `${card.rubric.speech.fillerWordsPerMin} per minute` : undefined}
            />
            <StatTile label="Response time (median)" value={ms(median)} hint={`${timed.length} interviewer replies`} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Rubric" className="lg:col-span-2">
              <p className="mb-4 text-sm text-ink-2">{card.rubric.summary}</p>
              <ul className="space-y-5">
                {card.rubric.dimensions.map((d) => (
                  <li key={d.key}>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="font-medium">{d.label}</span>
                      <span className="tabular text-ink-2">{d.score} / 5</span>
                    </div>
                    <div className="mt-1 flex gap-[2px]" aria-hidden>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span key={n} className="h-1.5 flex-1 rounded-full" style={{ background: n <= d.score ? 'var(--series-1)' : 'var(--surface-2)' }} />
                      ))}
                    </div>
                    {d.evidence && <p className="mt-2 text-sm text-ink-2">Evidence: {d.evidence}</p>}
                    {d.suggestion && <p className="mt-1 text-sm">Next time: {d.suggestion}</p>}
                  </li>
                ))}
              </ul>
            </Card>
            <div className="space-y-4">
              <Card title="Strengths">
                <ul className="list-disc space-y-2 pl-4 text-sm">
                  {card.strengths.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </Card>
              <Card title="To improve">
                <ul className="list-disc space-y-2 pl-4 text-sm">
                  {card.improvements.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </Card>
              {card.rubric.weakTopics.length > 0 && (
                <Card title="Practise next">
                  <div className="flex flex-wrap gap-2">
                    {card.rubric.weakTopics.map((t) => (
                      <Badge key={t}>{t}</Badge>
                    ))}
                  </div>
                </Card>
              )}
              <p className="text-xs text-ink-2">Scored by {card.judgeModel} · rubric {card.rubric.version}</p>
            </div>
          </div>

          {card.rubric.questionFeedback.length > 0 && (
            <Card title="Per-question feedback" className="mt-4">
              <ul className="space-y-3 text-sm">
                {card.rubric.questionFeedback.map((q, i) => (
                  <li key={i}>
                    <p className="font-medium">{q.question}</p>
                    <p className="text-ink-2">{q.feedback}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      <Card
        title="Transcript with per-turn timings"
        className="mt-4"
        action={
          <span className="flex flex-wrap gap-3 text-xs text-ink-2">
            {STAGE_LEGEND.map((st) => (
              <span key={st.key} className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm" style={{ background: st.color }} />
                {st.label}
              </span>
            ))}
          </span>
        }
      >
        {s.turns.length === 0 ? (
          <Empty title="No turns were recorded" />
        ) : (
          <div className="space-y-4">
            {s.turns.map((t) => (
              <TranscriptTurn key={t.index} turn={t} showRetrievals />
            ))}
          </div>
        )}
      </Card>
    </AppShell>
  );
}
