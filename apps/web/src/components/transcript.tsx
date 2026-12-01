import type { TurnDto } from '@vic/contracts';
import { Search } from 'lucide-react';
import { clock } from '@/lib/format';
import { TurnTiming } from './charts';
import { LogoMark } from './ui';

/** One transcript row. Riley's replies carry their per-stage latency; `live` shows a compact chip. */
export function TranscriptTurn({
  turn,
  showRetrievals = false,
  live = false,
}: {
  turn: TurnDto;
  showRetrievals?: boolean;
  live?: boolean;
}) {
  const you = turn.speaker === 'USER';
  return (
    <div className="animate-fade-up flex gap-3">
      {you ? (
        <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-3 text-[11px] font-semibold text-ink-2">
          You
        </span>
      ) : (
        <LogoMark size={28} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
          <span className="text-[13px] font-semibold text-ink">{you ? 'You' : 'Riley'}</span>
          <span className="tabular">{clock(turn.startedAtMs)}</span>
          {turn.questionId && <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px]">{turn.questionId}</span>}
          {live && turn.metric && <TurnTiming m={turn.metric} compact />}
        </div>
        <p className="mt-1 text-sm leading-relaxed text-ink">{turn.text}</p>
        {!live && turn.metric && <TurnTiming m={turn.metric} />}
        {showRetrievals && turn.retrievals.length > 0 && (
          <details className="group mt-2 text-xs text-ink-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-surface-2">
              <Search className="h-3 w-3" aria-hidden />
              {turn.retrievals.length} retrieval{turn.retrievals.length > 1 ? 's' : ''}
            </summary>
            <ul className="mt-2 space-y-1.5 border-l border-line pl-3">
              {turn.retrievals.map((r, i) => (
                <li key={i} className="tabular">
                  <span className="font-medium text-ink">“{r.query}”</span> · {r.collection} · {r.mode} · {r.chunkIds.length} chunks · top{' '}
                  {r.scores[0]?.toFixed(3) ?? '—'} · {r.latencyMs} ms{r.timedOut ? ' · timed out' : ''}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
