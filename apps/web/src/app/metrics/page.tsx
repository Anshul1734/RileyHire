'use client';

import type { LatencyResponse, RetrievalStats } from '@vic/contracts';
import { Activity, CheckCircle2, Database, FlaskConical, Hand, Timer, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { EndToEndChart, StageChart } from '@/components/charts';
import { Badge, Card, cx, Empty, ErrorText, PageHeader, Select, StatTile, Table, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, ms, PIPELINE_SHORT } from '@/lib/format';

interface EvalRun {
  id: string;
  kind: 'RETRIEVAL' | 'PIPELINE' | 'JUDGE';
  label: string;
  pipeline: string | null;
  createdAt: string;
  results: Record<string, unknown> | null;
  _count: { sessions: number };
}

interface RetrievalModeResult {
  mode: string;
  recallAtK: Record<string, number>;
  mrr: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
}

const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);

export default function MetricsPage() {
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [runId, setRunId] = useState('');
  const [latency, setLatency] = useState<LatencyResponse | null>(null);
  const [retrieval, setRetrieval] = useState<RetrievalStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<EvalRun[]>('/eval-runs'), api<RetrievalStats>('/analytics/retrieval')])
      .then(([r, ret]) => {
        setRuns(r);
        setRetrieval(ret);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    api<LatencyResponse>(`/analytics/latency${runId ? `?evalRunId=${encodeURIComponent(runId)}` : ''}`)
      .then(setLatency)
      .catch((e: Error) => setError(e.message));
  }, [runId]);

  const evalModes = (retrieval?.latestEval?.results as { modes?: RetrievalModeResult[] } | undefined)?.modes ?? [];
  const pipelineRuns = runs.filter((r) => r.kind === 'PIPELINE');
  const main = latency?.rows.find((r) => r.pipeline === 'CASCADE') ?? latency?.rows[0];
  const best = (vals: number[], higher: boolean) => (higher ? Math.max(...vals) : Math.min(...vals));

  return (
    <AppShell>
      <PageHeader
        title="System metrics"
        description="How fast Riley responds, stage by stage, and how well retrieval finds the right context."
        actions={
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <span className="whitespace-nowrap">Data from</span>
            <Select value={runId} onChange={(e) => setRunId(e.target.value)} className="w-60" aria-label="Data source">
              <option value="">All my sessions</option>
              {pipelineRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  Eval run: {r.label} ({r._count.sessions})
                </option>
              ))}
            </Select>
          </label>
        }
      />
      <ErrorText>{error}</ErrorText>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={Timer} label="End-to-end p50" value={ms(main?.endToEnd.p50)} hint={main ? `${PIPELINE_SHORT[main.pipeline]} · ${main.turns} turns` : 'no voice turns yet'} />
        <StatTile icon={Zap} label="End-to-end p95" value={ms(main?.endToEnd.p95)} hint="slowest 5% of replies" />
        <StatTile icon={CheckCircle2} label="Within budget" value={pct(main?.underBudgetRate)} hint={`replies under ${latency?.budgetMs ?? 800} ms`} />
        <StatTile icon={Hand} label="Barge-in rate" value={pct(main?.bargeInRate)} hint="replies you interrupted" />
      </div>

      {latency && latency.rows.length > 0 ? (
        <>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card title="End-to-end latency" description="From when you stop speaking to Riley's first audio">
              <EndToEndChart rows={latency.rows} />
            </Card>
            <Card title="Median latency by stage" description="Which stage dominates the budget">
              <StageChart rows={latency.rows} />
            </Card>
          </div>
          <Card title="Latency breakdown" className="mt-4">
            <Table>
              <thead>
                <tr>
                  <th className={th}>Pipeline</th>
                  <th className={cx(th, 'text-right')}>Turns</th>
                  <th className={cx(th, 'text-right')}>E2E p50</th>
                  <th className={cx(th, 'text-right')}>E2E p95</th>
                  <th className={cx(th, 'text-right')}>STT p50</th>
                  <th className={cx(th, 'text-right')}>Retrieval p50</th>
                  <th className={cx(th, 'text-right')}>LLM first token p50</th>
                  <th className={cx(th, 'text-right')}>First audio p50</th>
                  <th className={cx(th, 'text-right')}>Within budget</th>
                </tr>
              </thead>
              <tbody>
                {latency.rows.map((r) => (
                  <tr key={r.pipeline}>
                    <td className={cx(td, 'font-medium')}>{PIPELINE_SHORT[r.pipeline]}</td>
                    <td className={cx(td, 'text-right')}>{r.turns}</td>
                    <td className={cx(td, 'text-right')}>{ms(r.endToEnd.p50)}</td>
                    <td className={cx(td, 'text-right')}>{ms(r.endToEnd.p95)}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{ms(r.stt.p50)}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{ms(r.retrieval.p50)}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{ms(r.llmFirstToken.p50)}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{ms(r.ttsFirstAudio.p50)}</td>
                    <td className={cx(td, 'text-right')}>{pct(r.underBudgetRate)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="mt-4 text-xs text-ink-3">Latency depends on network, provider load and hardware; compare runs made on the same setup.</p>
          </Card>
        </>
      ) : (
        <Empty icon={Activity} title="No measured voice turns yet" className="mt-4">
          Run an interview, or the replay harness, to populate latency.
        </Empty>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card
          title="Retrieval quality"
          description="Offline benchmark on labelled queries"
          action={retrieval?.latestEval && <Badge dot={false}>{dateTime(retrieval.latestEval.createdAt)}</Badge>}
        >
          {evalModes.length ? (
            <>
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Mode</th>
                    {Object.keys(evalModes[0].recallAtK).map((k) => (
                      <th key={k} className={cx(th, 'text-right')}>
                        Recall@{k}
                      </th>
                    ))}
                    <th className={cx(th, 'text-right')}>MRR</th>
                    <th className={cx(th, 'text-right')}>p50</th>
                  </tr>
                </thead>
                <tbody>
                  {evalModes.map((m) => (
                    <tr key={m.mode}>
                      <td className={cx(td, 'font-medium')}>{m.mode}</td>
                      {Object.entries(m.recallAtK).map(([k, v]) => {
                        const top = v === best(evalModes.map((x) => x.recallAtK[k]), true);
                        return (
                          <td key={k} className={cx(td, 'text-right', top ? 'font-semibold text-good' : 'text-ink-2')}>
                            {v.toFixed(2)}
                          </td>
                        );
                      })}
                      <td className={cx(td, 'text-right', m.mrr === best(evalModes.map((x) => x.mrr), true) ? 'font-semibold text-good' : 'text-ink-2')}>
                        {m.mrr.toFixed(2)}
                      </td>
                      <td className={cx(td, 'text-right text-ink-2')}>{ms(m.latencyP50Ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <p className="mt-4 text-xs text-ink-3">Best value per column in green. {retrieval?.latestEval?.label}</p>
            </>
          ) : (
            <Empty icon={FlaskConical} title="No retrieval benchmark yet">
              Run <code className="rounded bg-surface-2 px-1">python -m vic_eval.retrieval_eval</code> to measure recall@k and MRR.
            </Empty>
          )}
        </Card>

        <Card title="Live retrieval" description="Lookups Riley made during interviews">
          {retrieval?.live.length ? (
            <Table>
              <thead>
                <tr>
                  <th className={th}>Collection</th>
                  <th className={th}>Mode</th>
                  <th className={cx(th, 'text-right')}>Calls</th>
                  <th className={cx(th, 'text-right')}>p50</th>
                  <th className={cx(th, 'text-right')}>p95</th>
                  <th className={cx(th, 'text-right')}>Timeouts</th>
                </tr>
              </thead>
              <tbody>
                {retrieval.live.map((l) => (
                  <tr key={`${l.collection}-${l.mode}`}>
                    <td className={cx(td, 'font-medium')}>{l.collection.replace(/_/g, ' ')}</td>
                    <td className={cx(td, 'text-ink-2')}>{l.mode}</td>
                    <td className={cx(td, 'text-right')}>{l.calls}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{ms(l.p50Ms)}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{ms(l.p95Ms)}</td>
                    <td className={cx(td, 'text-right text-ink-2')}>{pct(l.timeoutRate)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty icon={Database} title="No retrievals logged yet">
              They appear when Riley looks up your resume or the question bank mid-interview.
            </Empty>
          )}
        </Card>
      </div>

      <Card title="Evaluation runs" description="Benchmarks and scripted replays recorded by the eval harness" className="mt-4">
        {runs.length ? (
          <ul className="-mx-5 divide-y divide-line">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-3">
                    <FlaskConical className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{r.label}</p>
                    <p className="text-xs text-ink-3">
                      {r.kind.toLowerCase()}
                      {r.pipeline ? ` · ${r.pipeline.toLowerCase().replace(/_/g, ' ')}` : ''} · {r._count.sessions} sessions
                    </p>
                  </div>
                </div>
                <span className="text-xs text-ink-3">{dateTime(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={FlaskConical} title="No evaluation runs yet" />
        )}
      </Card>
    </AppShell>
  );
}
