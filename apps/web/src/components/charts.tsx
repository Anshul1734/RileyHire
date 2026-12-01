'use client';

import type { LatencyRow, TrendPoint, TurnMetricDto } from '@vic/contracts';
import { LATENCY_BUDGET_MS } from '@vic/contracts';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { date, PIPELINE_SHORT } from '@/lib/format';

/*
 * Colours come from the validated categorical palette (fixed slot order) via CSS
 * variables, so light and dark use their own steps. Every multi-series chart has a
 * legend, values are in the tooltip, and the pages pair charts with tables.
 */

const axis = {
  stroke: 'var(--axis)',
  tick: { fill: 'var(--text-3)', fontSize: 12 },
  tickLine: false,
  axisLine: false,
} as const;

const legend = {
  iconType: 'circle' as const,
  iconSize: 8,
  wrapperStyle: { fontSize: 12, paddingTop: 8 },
  formatter: (value: string) => <span style={{ color: 'var(--text-2)' }}>{value}</span>,
};

const tooltip = {
  contentStyle: {
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: 10,
    boxShadow: 'var(--shadow-lg)',
    color: 'var(--text)',
    fontSize: 12,
    padding: '8px 10px',
  },
  labelStyle: { color: 'var(--text)', fontWeight: 600, marginBottom: 4 },
  itemStyle: { color: 'var(--text-2)', padding: 0 },
};

/** Overall score per session plus a 3-session rolling average. One axis (0-100). */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const data = points.map((p) => ({ name: date(p.startedAt), overall: Math.round(p.overall), rolling: Math.round(p.rollingOverall) }));
  return (
    <div className="h-72" role="img" aria-label="Overall score by session with a three-session rolling average">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <defs>
            <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--series-1)" stopOpacity={0.18} />
              <stop offset="100%" stopColor="var(--series-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="name" {...axis} dy={6} />
          <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...axis} />
          <Tooltip {...tooltip} cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }} />
          <Legend {...legend} />
          <Area
            name="Overall score"
            dataKey="overall"
            type="monotone"
            stroke="var(--series-1)"
            strokeWidth={2}
            fill="url(#trend-fill)"
            dot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }}
            activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }}
          />
          <Line
            name="3-session average"
            dataKey="rolling"
            type="monotone"
            stroke="var(--series-2)"
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export const STAGE_LEGEND = [
  { key: 'stt', label: 'Speech-to-text', short: 'STT', color: 'var(--series-1)' },
  { key: 'retrieval', label: 'Retrieval', short: 'Retrieval', color: 'var(--series-2)' },
  { key: 'llmFirstToken', label: 'LLM first token', short: 'LLM', color: 'var(--series-3)' },
  { key: 'ttsFirstAudio', label: 'First audio', short: 'TTS', color: 'var(--series-4)' },
] as const;

/** p50 per stage, grouped by pipeline: shows which stage dominates the latency budget. */
export function StageChart({ rows }: { rows: LatencyRow[] }) {
  const data = STAGE_LEGEND.map((s) => {
    const entry: Record<string, string | number | null> = { stage: s.label };
    for (const r of rows) entry[r.pipeline] = r[s.key].p50;
    return entry;
  });
  const colors = ['var(--series-1)', 'var(--series-2)'];
  return (
    <div className="h-72" role="img" aria-label="Median latency per pipeline stage">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -4 }} barGap={2}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="stage" {...axis} dy={6} />
          <YAxis unit=" ms" {...axis} />
          <Tooltip {...tooltip} cursor={{ fill: 'var(--surface-2)' }} formatter={(v) => `${Math.round(Number(v))} ms`} />
          <Legend {...legend} />
          {rows.map((r, i) => (
            <Bar
              key={r.pipeline}
              name={PIPELINE_SHORT[r.pipeline]}
              dataKey={r.pipeline}
              fill={colors[i % 2]}
              radius={[4, 4, 0, 0]}
              maxBarSize={40}
            />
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
    <div className="h-72" role="img" aria-label={`End-to-end latency percentiles against the ${LATENCY_BUDGET_MS} ms budget`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 24, right: 24, bottom: 0, left: 8 }} barGap={2}>
          <CartesianGrid stroke="var(--grid)" horizontal={false} />
          <XAxis type="number" unit=" ms" {...axis} />
          <YAxis type="category" dataKey="name" width={118} {...axis} />
          <Tooltip {...tooltip} cursor={{ fill: 'var(--surface-2)' }} formatter={(v) => `${Math.round(Number(v))} ms`} />
          <Legend {...legend} />
          <ReferenceLine
            x={LATENCY_BUDGET_MS}
            stroke="var(--text-3)"
            strokeDasharray="4 4"
            label={{ value: `${LATENCY_BUDGET_MS} ms budget`, position: 'top', fill: 'var(--text-3)', fontSize: 11 }}
          />
          <Bar name="p50" dataKey="p50" fill="var(--series-1)" radius={[0, 4, 4, 0]} maxBarSize={20} />
          <Bar name="p95" dataKey="p95" fill="var(--series-2)" radius={[0, 4, 4, 0]} maxBarSize={20} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Legend for the per-turn stage bars. */
export function StageLegend() {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
      {STAGE_LEGEND.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden />
          {s.label}
        </span>
      ))}
    </span>
  );
}

/** Compact per-turn stage breakdown: a thin segmented bar scaled to 1.5x the budget, plus the numbers. */
export function TurnTiming({ m, compact = false }: { m: TurnMetricDto; compact?: boolean }) {
  const parts = [
    { label: 'STT', v: m.sttMs, color: 'var(--series-1)' },
    { label: 'Retrieval', v: m.retrievalMs ?? 0, color: 'var(--series-2)' },
    { label: 'LLM', v: m.llmFirstTokenMs, color: 'var(--series-3)' },
    { label: 'TTS', v: m.ttsFirstAudioMs, color: 'var(--series-4)' },
  ];
  const over = m.endToEndMs > LATENCY_BUDGET_MS;
  const chip = (
    <span
      className={`tabular inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
        over ? 'bg-critical-soft text-critical-text' : 'bg-good-soft text-good'
      }`}
      title={parts.map((p) => `${p.label} ${Math.round(p.v)} ms`).join(' · ')}
    >
      {over ? '▲' : '●'} {Math.round(m.endToEndMs)} ms
    </span>
  );
  if (compact) return chip;
  const scale = Math.max(LATENCY_BUDGET_MS * 1.5, m.endToEndMs);
  return (
    <div className="mt-2.5">
      <div className="relative flex h-1.5 w-full max-w-md gap-[2px] overflow-hidden rounded-full bg-surface-2">
        {parts.map((p) =>
          p.v > 0 ? <span key={p.label} style={{ width: `${(p.v / scale) * 100}%`, background: p.color }} className="h-full" /> : null,
        )}
        <span aria-hidden className="absolute top-0 h-full w-px bg-ink-3" style={{ left: `${(LATENCY_BUDGET_MS / scale) * 100}%` }} />
      </div>
      <div className="tabular mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
        {chip}
        {parts.map((p) => (
          <span key={p.label}>
            {p.label} {Math.round(p.v)}
          </span>
        ))}
        {m.bargeIn && <span className="font-medium text-ink-2">interrupted</span>}
      </div>
    </div>
  );
}
