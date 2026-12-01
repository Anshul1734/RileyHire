'use client';

import type { RealtimeEvent, SessionDetail } from '@vic/contracts';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Gauge,
  Lightbulb,
  MessageSquareText,
  Mic,
  RotateCcw,
  ShieldAlert,
  Timer,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { StageLegend } from '@/components/charts';
import { TranscriptTurn } from '@/components/transcript';
import {
  Alert,
  Badge,
  Card,
  Empty,
  ErrorText,
  LinkButton,
  PageLoader,
  ScoreRing,
  Segmented,
  Spinner,
} from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, duration, ms, PIPELINE_SHORT, scoreBand, statusLabel, statusTone, TYPE_LABEL } from '@/lib/format';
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
    useCallback(
      (e: RealtimeEvent) => {
        if (e.type === 'scorecard_ready' || e.type === 'session_status') void load();
      },
      [load],
    ),
  );

  return <AppShell>{error ? <ErrorText>{error}</ErrorText> : !s ? <PageLoader /> : <Report s={s} />}</AppShell>;
}

function Report({ s }: { s: SessionDetail }) {
  const [view, setView] = useState<'conversation' | 'timings'>('conversation');
  const card = s.scorecard;
  const timed = s.turns.filter((t) => t.metric);
  const e2e = timed.map((t) => t.metric!.endToEndMs).sort((a, b) => a - b);
  const median = e2e.length ? e2e[Math.floor((e2e.length - 1) / 2)] : null;

  return (
    <>
      <Link href="/sessions" className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-3 hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Sessions
      </Link>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">
            {s.role}
            {s.company && <span className="font-normal text-ink-3"> at {s.company}</span>}
          </h1>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-3">
            <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
            <span>{TYPE_LABEL[s.interviewType]}</span>
            <span aria-hidden>·</span>
            <span>{PIPELINE_SHORT[s.pipeline]} pipeline</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden /> {dateTime(s.startedAt)} · {duration(s.startedAt, s.endedAt)}
            </span>
          </div>
        </div>
        <LinkButton href="/targets" variant="secondary" icon={RotateCcw}>
          Practise again
        </LinkButton>
      </div>

      {s.status === 'ENDING' && (
        <div className="mb-6 flex items-center gap-4 rounded-xl border border-line bg-surface p-5 shadow-sm">
          <Spinner className="h-6 w-6 text-accent" />
          <div>
            <p className="text-sm font-medium text-ink">Scoring your interview against the rubric…</p>
            <p className="mt-0.5 text-sm text-ink-2">This usually takes a few seconds. The page updates on its own.</p>
          </div>
        </div>
      )}
      {s.status === 'ABANDONED' &&
        (s.endReason === 'conduct' ? (
          <Alert tone="bad" icon={ShieldAlert} title="Riley ended this interview" className="mb-6">
            The conversation became abusive or inappropriate, so the interview was stopped and not scored. You can start a new
            practice session whenever you are ready.
          </Alert>
        ) : (
          <Alert tone="warn" title="This session ended without a scorecard" className="mb-6">
            {s.endReason?.startsWith('agent_error')
              ? 'The voice pipeline failed repeatedly, so the interview was stopped. Please try again.'
              : `Reason: ${s.endReason?.replace(/_/g, ' ') ?? 'abandoned'}. Sessions with no answers are not scored.`}
          </Alert>
        ))}
      {s.status === 'COMPLETED' && !card && (
        <Alert tone="warn" title="The scorecard could not be generated" className="mb-6">
          The interview finished ({s.endReason}), but scoring failed. Your transcript is below.
        </Alert>
      )}

      {card && (
        <>
          <section className="grid gap-6 rounded-xl border border-line bg-surface p-6 shadow-sm md:grid-cols-[auto_1fr]">
            <div className="flex flex-col items-center gap-2">
              <ScoreRing value={card.overall} />
              <Badge tone="info" dot={false}>
                {scoreBand(card.overall)}
              </Badge>
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-ink">Summary</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{card.rubric.summary}</p>
              <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <MiniStat icon={Gauge} label="Speaking pace" value={card.wordsPerMinute ? `${Math.round(card.wordsPerMinute)} wpm` : '—'} hint="130–160 is comfortable" />
                <MiniStat
                  icon={MessageSquareText}
                  label="Filler words"
                  value={String(card.fillerWordCount)}
                  hint={card.rubric.speech?.fillerWordsPerMin != null ? `${card.rubric.speech.fillerWordsPerMin} per minute` : undefined}
                />
                <MiniStat icon={Timer} label="Median response" value={ms(median)} hint={`${timed.length} timed replies`} />
              </dl>
            </div>
          </section>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Rubric" description="Each dimension is scored 1–5 with evidence from your answers" className="lg:col-span-2">
              <ul className="divide-y divide-line">
                {card.rubric.dimensions.map((d) => (
                  <li key={d.key} className="py-5 first:pt-1 last:pb-0">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-sm font-semibold text-ink">{d.label}</span>
                      <span className="tabular text-sm font-medium text-ink-2">{d.score} / 5</span>
                    </div>
                    <div className="mt-2 flex gap-[3px]" aria-hidden>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span
                          key={n}
                          className="h-1.5 flex-1 rounded-full"
                          style={{ background: n <= d.score ? 'var(--series-1)' : 'var(--surface-3)' }}
                        />
                      ))}
                    </div>
                    {d.evidence && (
                      <blockquote className="mt-3 border-l-2 border-line-strong pl-3 text-sm italic leading-relaxed text-ink-2">
                        {d.evidence}
                      </blockquote>
                    )}
                    {d.suggestion && (
                      <p className="mt-2.5 flex gap-2 text-sm leading-relaxed text-ink">
                        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
                        {d.suggestion}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>

            <div className="space-y-4">
              <Card title="Strengths">
                <ul className="space-y-3">
                  {card.strengths.map((x) => (
                    <li key={x} className="flex gap-2.5 text-sm leading-relaxed text-ink">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" aria-hidden />
                      {x}
                    </li>
                  ))}
                </ul>
              </Card>
              <Card title="To improve">
                <ul className="space-y-3">
                  {card.improvements.map((x) => (
                    <li key={x} className="flex gap-2.5 text-sm leading-relaxed text-ink">
                      <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                      {x}
                    </li>
                  ))}
                </ul>
              </Card>
              {card.rubric.weakTopics.length > 0 && (
                <Card title="Practise next">
                  <div className="flex flex-wrap gap-2">
                    {card.rubric.weakTopics.map((t) => (
                      <Badge key={t} dot={false}>
                        {t}
                      </Badge>
                    ))}
                  </div>
                </Card>
              )}
              <p className="px-1 text-xs text-ink-3">
                Scored by {card.judgeModel} · rubric {card.rubric.version}. The overall score is computed from the dimension scores.
              </p>
            </div>
          </div>

          {card.rubric.questionFeedback.length > 0 && (
            <Card title="Question by question" className="mt-4">
              <ol className="space-y-4">
                {card.rubric.questionFeedback.map((q, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="tabular grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-ink-2">
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">{q.question}</p>
                      <p className="mt-1 text-sm leading-relaxed text-ink-2">{q.feedback}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </>
      )}

      <Card
        title="Transcript"
        className="mt-4"
        action={
          <Segmented<'conversation' | 'timings'>
            label="Transcript view"
            value={view}
            onChange={setView}
            options={[
              { value: 'conversation', label: 'Conversation' },
              { value: 'timings', label: 'With timings' },
            ]}
          />
        }
      >
        {view === 'timings' && (
          <div className="mb-5 rounded-lg bg-page px-3 py-2.5">
            <StageLegend />
          </div>
        )}
        {s.turns.length === 0 ? (
          <Empty icon={Mic} title="No turns were recorded" />
        ) : (
          <div className="space-y-6">
            {s.turns.map((t) => (
              <TranscriptTurn key={t.index} turn={t} live={view === 'conversation'} showRetrievals={view === 'timings'} />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function MiniStat({ icon: Icon, label, value, hint }: { icon: typeof Gauge; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-page p-3">
      <dt className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
        <Icon className="h-3.5 w-3.5 text-ink-3" aria-hidden /> {label}
      </dt>
      <dd className="tabular mt-1.5 text-lg font-semibold text-ink">{value}</dd>
      {hint && <dd className="text-xs text-ink-3">{hint}</dd>}
    </div>
  );
}
