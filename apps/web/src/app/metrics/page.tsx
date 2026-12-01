'use client';

import type { LatencyResponse, RetrievalStats } from '@vic/contracts';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { EndToEndChart, StageChart } from '@/components/charts';
import { Card, Empty, ErrorText, Field, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, ms, PIPELINE_LABEL } from '@/lib/format';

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

  return (
    <AppShell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">System metrics</h1>
          <p className="text-sm text-ink-2">
            Latency from your sessions (or one evaluation run) and retrieval quality from the offline benchmark.
          </p>
        </div>
        <div className="w-72">
          <Field label="Data">
            <Select value={runId} onChange={(e) => setRunId(e.target.value)}>
              <option value="">All my sessions</option>
              {pipelineRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  Eval run: {r.label} ({r._count.sessions} sessions)
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>

      {latency && latency.rows.length > 0 ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="End-to-end latency: user stops speaking → first audio">
              <EndToEndChart rows={latency.rows} />
            </Card>
            <Card title="Median latency by stage">
              <StageChart rows={latency.rows} />
            </Card>
          </div>
          <Card title="Latency table" className="mt-4">
            <div className="overflow-x-auto">
              <table className="tabular w-full text-sm">
                <thead className="text-left text-xs text-ink-2">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Pipeline</th>
                    <th className="py-2 pr-4 font-medium">Turns</th>
                    <th className="py-2 pr-4 font-medium">E2E p50 / p95</th>
                    <th className="py-2 pr-4 font-medium">STT p50</th>
                    <th className="py-2 pr-4 font-medium">Retrieval p50</th>
                    <th className="py-2 pr-4 font-medium">LLM TTFT p50</th>
                    <th className="py-2 pr-4 font-medium">TTS TTFB p50</th>
                    <th className="py-2 pr-4 font-medium">Within {latency.budgetMs} ms</th>
                    <th className="py-2 font-medium">Barge-ins</th>
                  </tr>
                </thead>
                <tbody>
                  {latency.rows.map((r) => (
                    <tr key={r.pipeline} className="border-t border-line">
                      <td className="py-2 pr-4">{PIPELINE_LABEL[r.pipeline]}</td>
                      <td className="py-2 pr-4">{r.turns}</td>
                      <td className="py-2 pr-4">
                        {ms(r.endToEnd.p50)} / {ms(r.endToEnd.p95)}
                      </td>
                      <td className="py-2 pr-4">{ms(r.stt.p50)}</td>
                      <td className="py-2 pr-4">{ms(r.retrieval.p50)}</td>
                      <td className="py-2 pr-4">{ms(r.llmFirstToken.p50)}</td>
                      <td className="py-2 pr-4">{ms(r.ttsFirstAudio.p50)}</td>
                      <td className="py-2 pr-4">{pct(r.underBudgetRate)}</td>
                      <td className="py-2">{pct(r.bargeInRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-ink-2">
              Latency depends on network, provider load and hardware; compare runs made on the same setup.
            </p>
          </Card>
        </>
      ) : (
        <Empty title="No measured voice turns yet">Run an interview or the replay harness to populate latency.</Empty>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Retrieval quality (offline benchmark)">
          {evalModes.length ? (
            <>
              <table className="tabular w-full text-sm">
                <thead className="text-left text-xs text-ink-2">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Mode</th>
                    {Object.keys(evalModes[0].recallAtK).map((k) => (
                      <th key={k} className="py-2 pr-4 font-medium">
                        Recall@{k}
                      </th>
                    ))}
                    <th className="py-2 pr-4 font-medium">MRR</th>
                    <th className="py-2 font-medium">p50 / p95</th>
                  </tr>
                </thead>
                <tbody>
                  {evalModes.map((m) => (
                    <tr key={m.mode} className="border-t border-line">
                      <td className="py-2 pr-4">{m.mode}</td>
                      {Object.values(m.recallAtK).map((v, i) => (
                        <td key={i} className="py-2 pr-4">
                          {v.toFixed(2)}
                        </td>
                      ))}
                      <td className="py-2 pr-4">{m.mrr.toFixed(2)}</td>
                      <td className="py-2">
                        {ms(m.latencyP50Ms)} / {ms(m.latencyP95Ms)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-xs text-ink-2">
                {retrieval?.latestEval?.label} · {retrieval?.latestEval && dateTime(retrieval.latestEval.createdAt)}
              </p>
            </>
          ) : (
            <Empty title="No retrieval benchmark yet">
              Run <code>python -m eval.retrieval_eval</code> to measure recall@k and MRR.
            </Empty>
          )}
        </Card>
        <Card title="Live retrieval during interviews">
          {retrieval?.live.length ? (
            <table className="tabular w-full text-sm">
              <thead className="text-left text-xs text-ink-2">
                <tr>
                  <th className="py-2 pr-4 font-medium">Collection</th>
                  <th className="py-2 pr-4 font-medium">Mode</th>
                  <th className="py-2 pr-4 font-medium">Calls</th>
                  <th className="py-2 pr-4 font-medium">p50 / p95</th>
                  <th className="py-2 font-medium">Timeouts</th>
                </tr>
              </thead>
              <tbody>
                {retrieval.live.map((l) => (
                  <tr key={`${l.collection}-${l.mode}`} className="border-t border-line">
                    <td className="py-2 pr-4">{l.collection}</td>
                    <td className="py-2 pr-4">{l.mode}</td>
                    <td className="py-2 pr-4">{l.calls}</td>
                    <td className="py-2 pr-4">
                      {ms(l.p50Ms)} / {ms(l.p95Ms)}
                    </td>
                    <td className="py-2">{pct(l.timeoutRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title="No retrievals logged yet" />
          )}
        </Card>
      </div>

      <Card title="Evaluation runs" className="mt-4">
        {runs.length ? (
          <ul className="divide-y divide-line text-sm">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{r.label}</span>{' '}
                  <span className="text-ink-2">
                    · {r.kind.toLowerCase()}
                    {r.pipeline ? ` · ${r.pipeline.toLowerCase()}` : ''} · {r._count.sessions} sessions
                  </span>
                </span>
                <span className="text-xs text-ink-2">{dateTime(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No evaluation runs" />
        )}
      </Card>
    </AppShell>
  );
}
