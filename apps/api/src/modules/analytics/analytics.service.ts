import { Injectable } from '@nestjs/common';
import {
  LATENCY_BUDGET_MS,
  ScorecardRubricSchema,
  type LatencyResponse,
  type RetrievalStats,
  type TrendsResponse,
} from '@vic/contracts';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';

interface Range {
  from?: string;
  to?: string;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);

function bounds(range: Range): { from: Date; to: Date } {
  return {
    from: range.from ? new Date(range.from) : new Date(0),
    to: range.to ? new Date(range.to) : new Date(Date.now() + 60_000),
  };
}

interface LatencyRowRaw {
  pipeline: 'CASCADE' | 'SPEECH_TO_SPEECH';
  turns: number;
  sessions: number;
  e2e_p50: number | null;
  e2e_p95: number | null;
  stt_p50: number | null;
  stt_p95: number | null;
  ret_p50: number | null;
  ret_p95: number | null;
  llm_p50: number | null;
  llm_p95: number | null;
  tts_p50: number | null;
  tts_p95: number | null;
  barge_in_rate: number | null;
  under_budget_rate: number | null;
}

/**
 * Analytics over the data the app already stores. Percentiles and rolling
 * averages need window and ordered-set aggregates, so those use $queryRaw;
 * simpler rollups use Prisma's groupBy and aggregate.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** p50/p95 per pipeline and per stage. evalRunId narrows to one evaluation run. */
  async latency(userId: string, range: Range & { evalRunId?: string }): Promise<LatencyResponse> {
    const { from, to } = bounds(range);
    const runFilter = range.evalRunId ? Prisma.sql`AND s."evalRunId" = ${range.evalRunId}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<LatencyRowRaw[]>`
      SELECT s."pipeline"::text AS pipeline,
        COUNT(*)::int AS turns,
        COUNT(DISTINCT s."id")::int AS sessions,
        percentile_cont(0.5)  WITHIN GROUP (ORDER BY m."endToEndMs")      AS e2e_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY m."endToEndMs")      AS e2e_p95,
        percentile_cont(0.5)  WITHIN GROUP (ORDER BY m."sttMs")           AS stt_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY m."sttMs")           AS stt_p95,
        percentile_cont(0.5)  WITHIN GROUP (ORDER BY m."retrievalMs")     AS ret_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY m."retrievalMs")     AS ret_p95,
        percentile_cont(0.5)  WITHIN GROUP (ORDER BY m."llmFirstTokenMs") AS llm_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY m."llmFirstTokenMs") AS llm_p95,
        percentile_cont(0.5)  WITHIN GROUP (ORDER BY m."ttsFirstAudioMs") AS tts_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY m."ttsFirstAudioMs") AS tts_p95,
        AVG(CASE WHEN m."bargeIn" THEN 1.0 ELSE 0.0 END)::float AS barge_in_rate,
        AVG(CASE WHEN m."endToEndMs" <= ${LATENCY_BUDGET_MS} THEN 1.0 ELSE 0.0 END)::float AS under_budget_rate
      FROM "TurnMetric" m
      JOIN "Turn" t ON t."id" = m."turnId"
      JOIN "InterviewSession" s ON s."id" = t."sessionId"
      WHERE s."userId" = ${userId}
        AND s."startedAt" >= ${from} AND s."startedAt" < ${to}
        ${runFilter}
      GROUP BY s."pipeline"
      ORDER BY s."pipeline"`;
    const p = (a: number | null, b: number | null) => ({ p50: num(a), p95: num(b) });
    return {
      budgetMs: LATENCY_BUDGET_MS,
      rows: rows.map((r) => ({
        pipeline: r.pipeline,
        turns: r.turns,
        sessions: r.sessions,
        endToEnd: p(r.e2e_p50, r.e2e_p95),
        stt: p(r.stt_p50, r.stt_p95),
        retrieval: p(r.ret_p50, r.ret_p95),
        llmFirstToken: p(r.llm_p50, r.llm_p95),
        ttsFirstAudio: p(r.tts_p50, r.tts_p95),
        bargeInRate: num(r.barge_in_rate),
        underBudgetRate: num(r.under_budget_rate),
      })),
    };
  }

  /** Scores over time with a 3-session rolling average, plus the weakest rubric dimensions. */
  async trends(userId: string, range: Range): Promise<TrendsResponse> {
    const { from, to } = bounds(range);
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        startedAt: Date;
        interviewType: TrendsResponse['points'][number]['interviewType'];
        role: string;
        overall: number;
        rolling: number;
        rubric: unknown;
        wordsPerMinute: number | null;
      }[]
    >`
      SELECT s."id", s."startedAt", s."interviewType"::text AS "interviewType", s."role",
        c."overall", c."rubric", c."wordsPerMinute",
        AVG(c."overall") OVER (ORDER BY s."startedAt" ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)::float AS rolling
      FROM "InterviewSession" s
      JOIN "Scorecard" c ON c."sessionId" = s."id"
      WHERE s."userId" = ${userId} AND s."evalRunId" IS NULL
        AND s."startedAt" >= ${from} AND s."startedAt" < ${to}
      ORDER BY s."startedAt" ASC
      LIMIT 500`;

    const dimTotals = new Map<string, { label: string; sum: number; n: number }>();
    const points = rows.map((r) => {
      const parsed = ScorecardRubricSchema.safeParse(r.rubric);
      const dimensions: Record<string, number> = {};
      let fillerWordsPerMin: number | null = null;
      if (parsed.success) {
        for (const d of parsed.data.dimensions) {
          dimensions[d.key] = d.score;
          const t = dimTotals.get(d.key) ?? { label: d.label, sum: 0, n: 0 };
          t.sum += d.score;
          t.n += 1;
          dimTotals.set(d.key, t);
        }
      }
      const speech = (r.rubric as { speech?: { fillerWordsPerMin?: number | null } } | null)?.speech;
      fillerWordsPerMin = speech?.fillerWordsPerMin ?? null;
      return {
        sessionId: r.id,
        startedAt: r.startedAt.toISOString(),
        interviewType: r.interviewType,
        role: r.role,
        overall: r.overall,
        rollingOverall: Math.round(r.rolling * 10) / 10,
        dimensions,
        fillerWordsPerMin,
        wordsPerMinute: r.wordsPerMinute,
      };
    });
    const weakestDimensions = [...dimTotals.entries()]
      .map(([key, t]) => ({ key, label: t.label, average: Math.round((t.sum / t.n) * 100) / 100 }))
      .sort((a, b) => a.average - b.average)
      .slice(0, 3);
    return { points, weakestDimensions };
  }

  /** Session counts by type and status, and score aggregates, using Prisma groupBy/aggregate. */
  async summary(userId: string) {
    const [byType, scores, documents] = await Promise.all([
      this.prisma.interviewSession.groupBy({
        by: ['interviewType', 'status'],
        where: { userId, evalRunId: null },
        _count: { _all: true },
      }),
      this.prisma.scorecard.aggregate({
        where: { session: { userId, evalRunId: null } },
        _avg: { overall: true },
        _max: { overall: true },
        _count: { _all: true },
      }),
      this.prisma.document.groupBy({ by: ['status'], where: { userId }, _count: { _all: true } }),
    ]);
    return {
      sessions: byType.map((r) => ({ interviewType: r.interviewType, status: r.status, count: r._count._all })),
      scored: scores._count._all,
      averageOverall: num(scores._avg.overall),
      bestOverall: num(scores._max.overall),
      documents: documents.map((d) => ({ status: d.status, count: d._count._all })),
    };
  }

  /** Live retrieval health from RetrievalLog plus the latest offline retrieval evaluation. */
  async retrieval(userId: string): Promise<RetrievalStats> {
    const live = await this.prisma.$queryRaw<
      { collection: string; mode: string; calls: number; p50: number | null; p95: number | null; timeout_rate: number; top: number | null }[]
    >`
      SELECT r."collection", r."mode", COUNT(*)::int AS calls,
        percentile_cont(0.5)  WITHIN GROUP (ORDER BY r."latencyMs") AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY r."latencyMs") AS p95,
        AVG(CASE WHEN r."timedOut" THEN 1.0 ELSE 0.0 END)::float AS timeout_rate,
        AVG(r."scores"[1])::float AS top
      FROM "RetrievalLog" r
      JOIN "Turn" t ON t."id" = r."turnId"
      JOIN "InterviewSession" s ON s."id" = t."sessionId"
      WHERE s."userId" = ${userId}
      GROUP BY r."collection", r."mode"
      ORDER BY calls DESC`;
    const latest = await this.prisma.evalRun.findFirst({
      where: { userId, kind: 'RETRIEVAL', results: { not: Prisma.AnyNull } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      live: live.map((l) => ({
        collection: l.collection,
        mode: l.mode,
        calls: l.calls,
        p50Ms: num(l.p50),
        p95Ms: num(l.p95),
        timeoutRate: num(l.timeout_rate) ?? 0,
        meanTopScore: num(l.top),
      })),
      latestEval: latest
        ? { runId: latest.id, label: latest.label, createdAt: latest.createdAt.toISOString(), results: latest.results }
        : null,
    };
  }
}
