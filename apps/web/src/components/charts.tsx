'use client';

import type { LatencyRow, TrendPoint, TurnMetricDto } from '@vic/contracts';
import { LATENCY_BUDGET_MS } from '@vic/contracts';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { date, PIPELINE_SHORT } from '@/lib/format';

const axis = { stroke: 'var(--axis)', tick: { fill: 'var(--text-2)', fontSize: 12 }, tickLine: false };
/** Legend text stays in the secondary text ink; the swatch carries identity. */
const legend = {
  wrapperStyle: { fontSize: 12 },
  formatter: (value: string) => <span style={{ color: 'var(--text-2)' }}>{value}</span>,
};

const tooltipStyle = {
  contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 },
  labelStyle: { color: 'var(--text)', fontWeight: 600 },
  itemStyle: { color: 'var(--text)' },
};

/** Overall score per session plus a 3-session rolling average. One axis (0-100). */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const data = points.map((p) => ({ name: date(p.startedAt), overall: p.overall, rolling: p.rollingOverall }));
  return (
    <div className="h-64" role="img" aria-label="Overall score by session with a three-session rolling average">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="name" {...axis} />
          <YAxis domain={[0, 100]} {...axis} />
          <Tooltip {...tooltipStyle} cursor={{ stroke: 'var(--axis)' }} />
          <Legend {...legend} />
          <Line
            name="Overall score"
            dataKey="overall"
            stroke="var(--series-1)"
            strokeWidth={2}
            dot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }}
            activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }}
          />
          <Line name="3-session average" dataKey="rolling" stroke="var(--series-2)" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const STAGES = [
  { key: 'stt', label: 'STT', color: 'var(--series-1)' },
  { key: 'retrieval', label: 'Retrieval', color: 'var(--series-2)' },
  { key: 'llmFirstToken', label: 'LLM first token', color: 'var(--series-3)' },
  { key: 'ttsFirstAudio', label: 'TTS first audio', color: 'var(--series-4)' },
] as const;

/** p50 per stage, grouped by pipeline: shows which stage dominates the latency budget. */
export function StageChart({ rows }: { rows: LatencyRow[] }) {
  const data = STAGES.map((s) => {
    const entry: Record<string, string | number | null> = { stage: s.label };
    for (const r of rows) entry[r.pipeline] = r[s.key].p50;
    return entry;
  });
  const colors = ['var(--series-1)', 'var(--series-2)'];
  return (
    <div className="h-64" role="img" aria-label="Median latency per pipeline stage">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -8 }} barGap={2}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="stage" {...axis} />
          <YAxis unit=" ms" {...axis} />
          <Tooltip {...tooltipStyle} cursor={{ fill: 'var(--surface-2)' }} formatter={(v) => `${Math.round(Number(v))} ms`} />
          <Legend {...legend} />
          {rows.map((r, i) => (
            <Bar key={r.pipeline} name={PIPELINE_SHORT[r.pipeline]} dataKey={r.pipeline} fill={colors[i % 2]} radius={[4, 4, 0, 0]} maxBarSize={36} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** End-to-end p50 and p95 per pipeline against the conversational budget. */
export function EndToEndChart({ rows }: { rows: LatencyRow[] }) {
  const data = rows.map((r) => ({ name: PIPELINE_SHORT[r.pipeline], p50: r.endToEnd.p50, p95: r.endToEnd.p95 }));
  return (
    <div className="h-56" role="img" aria-label={`End-to-end latency percentiles against the ${LATENCY_BUDGET_MS} ms budget`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 24, right: 48, bottom: 0, left: 8 }} barGap={2}>
          <CartesianGrid stroke="var(--grid)" horizontal={false} />
          <XAxis type="number" unit=" ms" {...axis} />
          <YAxis type="category" dataKey="name" width={120} {...axis} />
          <Tooltip {...tooltipStyle} cursor={{ fill: 'var(--surface-2)' }} formatter={(v) => `${Math.round(Number(v))} ms`} />
          <Legend {...legend} />
          <ReferenceLine
            x={LATENCY_BUDGET_MS}
            stroke="var(--text-2)"
            strokeDasharray="4 4"
            label={{ value: `${LATENCY_BUDGET_MS} ms budget`, position: 'top', fill: 'var(--text-2)', fontSize: 11 }}
          />
          <Bar name="p50" dataKey="p50" fill="var(--series-1)" radius={[0, 4, 4, 0]} maxBarSize={18} />
          <Bar name="p95" dataKey="p95" fill="var(--series-2)" radius={[0, 4, 4, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export const STAGE_LEGEND = STAGES;

/** Compact per-turn stage breakdown, drawn as a thin segmented bar scaled to the budget. */
export function TurnTiming({ m }: { m: TurnMetricDto }) {
  const parts = [
    { label: 'STT', v: m.sttMs, color: 'var(--series-1)' },
    { label: 'Retrieval', v: m.retrievalMs ?? 0, color: 'var(--series-2)' },
    { label: 'LLM', v: m.llmFirstTokenMs, color: 'var(--series-3)' },
    { label: 'TTS', v: m.ttsFirstAudioMs, color: 'var(--series-4)' },
  ];
  const scale = Math.max(LATENCY_BUDGET_MS * 1.5, m.endToEndMs);
  const over = m.endToEndMs > LATENCY_BUDGET_MS;
  return (
    <div className="mt-2" title={parts.map((p) => `${p.label} ${Math.round(p.v)} ms`).join(' · ')}>
      <div className="relative flex h-2 w-full max-w-md gap-[2px] overflow-hidden rounded-full bg-surface-2">
        {parts.map((p) =>
          p.v > 0 ? <span key={p.label} style={{ width: `${(p.v / scale) * 100}%`, background: p.color }} className="h-full" /> : null,
        )}
        <span aria-hidden className="absolute top-0 h-full w-px bg-ink-2" style={{ left: `${(LATENCY_BUDGET_MS / scale) * 100}%` }} />
      </div>
      <div className="tabular mt-1 flex flex-wrap gap-x-3 text-xs text-ink-2">
        <span className={over ? 'font-medium text-critical' : 'font-medium text-good'}>
          {over ? '▲' : '●'} {Math.round(m.endToEndMs)} ms end to end
        </span>
        {parts.map((p) => (
          <span key={p.label}>
            {p.label} {Math.round(p.v)}
          </span>
        ))}
        {m.bargeIn && <span className="text-ink">interrupted</span>}
      </div>
    </div>
  );
}
