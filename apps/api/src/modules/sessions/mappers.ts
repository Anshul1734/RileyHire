import type { Scorecard as ScorecardDto, SessionDetail, SessionSummary, TurnDto } from '@vic/contracts';
import { ScorecardRubricSchema } from '@vic/contracts';
import type { Prisma } from '../../generated/prisma/client.js';

/** The select used for list views: counts and overall only, no turn rows (avoids N+1 and over-fetching). */
export const sessionSummarySelect = {
  id: true,
  role: true,
  company: true,
  interviewType: true,
  track: true,
  pipeline: true,
  status: true,
  startedAt: true,
  endedAt: true,
  timeLimitSec: true,
  scorecard: { select: { overall: true } },
  _count: { select: { turns: true } },
} satisfies Prisma.InterviewSessionSelect;

export type SessionSummaryRow = Prisma.InterviewSessionGetPayload<{ select: typeof sessionSummarySelect }>;

export function toSessionSummary(s: SessionSummaryRow): SessionSummary {
  return {
    id: s.id,
    role: s.role,
    company: s.company,
    interviewType: s.interviewType,
    track: s.track,
    pipeline: s.pipeline,
    status: s.status,
    startedAt: s.startedAt.toISOString(),
    endedAt: s.endedAt?.toISOString() ?? null,
    timeLimitSec: s.timeLimitSec,
    overall: s.scorecard?.overall ?? null,
    turnCount: s._count.turns,
  };
}

/** One query for the detail page: turns with metric and retrievals, plus the scorecard. */
export const sessionDetailInclude = {
  scorecard: true,
  _count: { select: { turns: true } },
  turns: {
    orderBy: { index: 'asc' },
    include: { metric: true, retrievals: { orderBy: { createdAt: 'asc' } } },
  },
} satisfies Prisma.InterviewSessionInclude;

export type SessionDetailRow = Prisma.InterviewSessionGetPayload<{ include: typeof sessionDetailInclude }>;
export type TurnRow = SessionDetailRow['turns'][number];

export function toTurnDto(t: TurnRow): TurnDto {
  return {
    index: t.index,
    speaker: t.speaker,
    text: t.text,
    startedAtMs: t.startedAtMs,
    endedAtMs: t.endedAtMs,
    questionId: t.questionId,
    metric: t.metric
      ? {
          sttMs: t.metric.sttMs,
          retrievalMs: t.metric.retrievalMs,
          llmFirstTokenMs: t.metric.llmFirstTokenMs,
          ttsFirstAudioMs: t.metric.ttsFirstAudioMs,
          endToEndMs: t.metric.endToEndMs,
          bargeIn: t.metric.bargeIn,
          llmInputTokens: t.metric.llmInputTokens,
          llmOutputTokens: t.metric.llmOutputTokens,
          sttAudioMs: t.metric.sttAudioMs,
          ttsCharacters: t.metric.ttsCharacters,
        }
      : null,
    retrievals: t.retrievals.map((r) => ({
      collection: r.collection,
      mode: r.mode,
      query: r.query,
      chunkIds: r.chunkIds,
      scores: r.scores,
      latencyMs: r.latencyMs,
      timedOut: r.timedOut,
    })),
  };
}

export function toScorecardDto(c: NonNullable<SessionDetailRow['scorecard']>): ScorecardDto {
  return {
    overall: c.overall,
    rubric: ScorecardRubricSchema.parse(c.rubric),
    strengths: c.strengths,
    improvements: c.improvements,
    judgeModel: c.judgeModel,
    fillerWordCount: c.fillerWordCount,
    wordsPerMinute: c.wordsPerMinute,
    createdAt: c.createdAt.toISOString(),
  };
}

export function toSessionDetail(s: SessionDetailRow): SessionDetail {
  return {
    ...toSessionSummary({ ...s, scorecard: s.scorecard ? { overall: s.scorecard.overall } : null }),
    endReason: s.endReason,
    turns: s.turns.map(toTurnDto),
    scorecard: s.scorecard ? toScorecardDto(s.scorecard) : null,
  };
}
