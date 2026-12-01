import type { TurnDto } from '@vic/contracts';
import { clock } from '@/lib/format';
import { TurnTiming } from './charts';

/** One transcript line; interviewer replies carry their per-stage latency breakdown. */
export function TranscriptTurn({ turn, showRetrievals = false }: { turn: TurnDto; showRetrievals?: boolean }) {
  const you = turn.speaker === 'USER';
  return (
    <div className={you ? 'pl-6' : ''}>
      <div className="flex items-baseline gap-2 text-xs text-ink-2">
        <span className="font-medium text-ink">{you ? 'You' : 'Riley'}</span>
        <span className="tabular">{clock(turn.startedAtMs)}</span>
        {turn.questionId && <span className="rounded bg-surface-2 px-1.5">bank {turn.questionId}</span>}
      </div>
      <p className="mt-0.5 text-sm leading-relaxed">{turn.text}</p>
      {turn.metric && <TurnTiming m={turn.metric} />}
      {showRetrievals && turn.retrievals.length > 0 && (
        <details className="mt-1 text-xs text-ink-2">
          <summary className="cursor-pointer">
            {turn.retrievals.length} retrieval{turn.retrievals.length > 1 ? 's' : ''}
          </summary>
          <ul className="mt-1 space-y-1">
            {turn.retrievals.map((r, i) => (
              <li key={i} className="tabular">
                {r.collection} · {r.mode} · “{r.query}” · {r.chunkIds.length} chunks · top{' '}
                {r.scores[0]?.toFixed(3) ?? '—'} · {r.latencyMs} ms{r.timedOut ? ' · timed out' : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
