import { z } from 'zod';
import {
  DocumentKindSchema,
  EvalKindSchema,
  IngestStatusSchema,
  InterviewTypeSchema,
  PipelineKindSchema,
  RoleTrackSchema,
  SessionStatusSchema,
  SpeakerSchema,
} from './enums.js';
import { AgentStateSchema } from './agent.js';

/** Contracts between the web client and the public API. */

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const CredentialsSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(8, 'Use at least 8 characters').max(128),
});
export type Credentials = z.input<typeof CredentialsSchema>;

export const UserSchema = z.object({
  id: z.string(),
  email: z.string(),
  retainAudio: z.boolean(),
  createdAt: z.string(),
});
export type User = z.infer<typeof UserSchema>;

export const AuthResponseSchema = z.object({
  accessToken: z.string(),
  /** Seconds until the access token expires. */
  expiresIn: z.number().int(),
  user: UserSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const UpdateSettingsSchema = z.object({
  retainAudio: z.boolean().optional(),
});
export type UpdateSettings = z.infer<typeof UpdateSettingsSchema>;

// ---------------------------------------------------------------------------
// Interview targets
// ---------------------------------------------------------------------------

export const CreateTargetSchema = z.object({
  role: z.string().trim().min(2).max(120),
  company: z.string().trim().max(120).optional().transform((v) => (v ? v : undefined)),
  track: RoleTrackSchema,
  interviewType: InterviewTypeSchema,
});
export type CreateTarget = z.input<typeof CreateTargetSchema>;

export const TargetSchema = z.object({
  id: z.string(),
  role: z.string(),
  company: z.string().nullable(),
  track: RoleTrackSchema,
  interviewType: InterviewTypeSchema,
  createdAt: z.string(),
});
export type Target = z.infer<typeof TargetSchema>;

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

/** Multipart fields for POST /documents (the file part is separate). */
export const UploadDocumentFieldsSchema = z.object({
  kind: DocumentKindSchema,
  targetId: z.string().max(64).optional(),
  /** Pasted text, e.g. a job description. Either this or a file is required. */
  text: z.string().max(100_000).optional(),
  title: z.string().max(200).optional(),
});
export type UploadDocumentFields = z.infer<typeof UploadDocumentFieldsSchema>;

export const DocumentSchema = z.object({
  id: z.string(),
  kind: DocumentKindSchema,
  filename: z.string(),
  status: IngestStatusSchema,
  chunkCount: z.number().int(),
  error: z.string().nullable(),
  targetId: z.string().nullable(),
  createdAt: z.string(),
});
export type Document = z.infer<typeof DocumentSchema>;

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export const CreateSessionSchema = z.object({
  targetId: z.string().max(64),
  pipeline: PipelineKindSchema.default('CASCADE'),
  timeLimitMin: z.number().int().min(3).max(45).default(15),
  /** Tags the session as part of an evaluation run. */
  evalRunId: z.string().max(64).optional(),
});
export type CreateSession = z.input<typeof CreateSessionSchema>;

export const SessionSummarySchema = z.object({
  id: z.string(),
  role: z.string(),
  company: z.string().nullable(),
  interviewType: InterviewTypeSchema,
  track: RoleTrackSchema,
  pipeline: PipelineKindSchema,
  status: SessionStatusSchema,
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  timeLimitSec: z.number().int(),
  overall: z.number().nullable(),
  turnCount: z.number().int(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const CreateSessionResponseSchema = z.object({
  session: SessionSummarySchema,
  livekit: z.object({ url: z.string(), room: z.string(), token: z.string() }),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

export const TurnMetricSchema = z.object({
  sttMs: z.number(),
  retrievalMs: z.number().nullable(),
  llmFirstTokenMs: z.number(),
  ttsFirstAudioMs: z.number(),
  endToEndMs: z.number(),
  bargeIn: z.boolean(),
  /** Provider usage for this reply; summed per session for cost reporting. */
  llmInputTokens: z.number().nullable().optional(),
  llmOutputTokens: z.number().nullable().optional(),
  sttAudioMs: z.number().nullable().optional(),
  ttsCharacters: z.number().nullable().optional(),
});
export type TurnMetricDto = z.infer<typeof TurnMetricSchema>;

export const RetrievalLogSchema = z.object({
  collection: z.string(),
  mode: z.string(),
  query: z.string(),
  chunkIds: z.array(z.string()),
  scores: z.array(z.number()),
  latencyMs: z.number(),
  timedOut: z.boolean(),
});

export const TurnSchema = z.object({
  index: z.number().int(),
  speaker: SpeakerSchema,
  text: z.string(),
  startedAtMs: z.number().int(),
  endedAtMs: z.number().int().nullable(),
  questionId: z.string().nullable(),
  metric: TurnMetricSchema.nullable(),
  retrievals: z.array(RetrievalLogSchema),
});
export type TurnDto = z.infer<typeof TurnSchema>;

export const RubricDimensionScoreSchema = z.object({
  key: z.string(),
  label: z.string(),
  score: z.number().min(1).max(5),
  evidence: z.string(),
  suggestion: z.string(),
});
export type RubricDimensionScore = z.infer<typeof RubricDimensionScoreSchema>;

export const ScorecardRubricSchema = z.object({
  version: z.string(),
  dimensions: z.array(RubricDimensionScoreSchema),
  summary: z.string(),
  weakTopics: z.array(z.string()),
  questionFeedback: z
    .array(z.object({ question: z.string(), feedback: z.string() }))
    .default([]),
  /** Speaking pace and filler words, computed from the transcript (not by the LLM). */
  speech: z
    .object({
      userWords: z.number(),
      fillerWordCount: z.number(),
      speakingSec: z.number().nullable(),
      wordsPerMinute: z.number().nullable(),
      fillerWordsPerMin: z.number().nullable(),
    })
    .optional(),
});
export type ScorecardRubric = z.infer<typeof ScorecardRubricSchema>;

export const ScorecardSchema = z.object({
  overall: z.number(),
  rubric: ScorecardRubricSchema,
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  judgeModel: z.string(),
  fillerWordCount: z.number().int(),
  wordsPerMinute: z.number().nullable(),
  createdAt: z.string(),
});
export type Scorecard = z.infer<typeof ScorecardSchema>;

export const SessionDetailSchema = SessionSummarySchema.extend({
  endReason: z.string().nullable(),
  turns: z.array(TurnSchema),
  scorecard: ScorecardSchema.nullable(),
});
export type SessionDetail = z.infer<typeof SessionDetailSchema>;

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export const DateRangeQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const LatencyQuerySchema = DateRangeQuerySchema.extend({
  evalRunId: z.string().max(64).optional(),
});
export type LatencyQuery = z.infer<typeof LatencyQuerySchema>;

export const PercentilesSchema = z.object({
  p50: z.number().nullable(),
  p95: z.number().nullable(),
});

export const LatencyRowSchema = z.object({
  pipeline: PipelineKindSchema,
  turns: z.number().int(),
  sessions: z.number().int(),
  endToEnd: PercentilesSchema,
  stt: PercentilesSchema,
  retrieval: PercentilesSchema,
  llmFirstToken: PercentilesSchema,
  ttsFirstAudio: PercentilesSchema,
  bargeInRate: z.number().nullable(),
  underBudgetRate: z.number().nullable(),
});
export type LatencyRow = z.infer<typeof LatencyRowSchema>;

export const LatencyResponseSchema = z.object({
  budgetMs: z.number().int(),
  rows: z.array(LatencyRowSchema),
});
export type LatencyResponse = z.infer<typeof LatencyResponseSchema>;

export const TrendPointSchema = z.object({
  sessionId: z.string(),
  startedAt: z.string(),
  interviewType: InterviewTypeSchema,
  role: z.string(),
  overall: z.number(),
  /** Overall score averaged over this and the previous two sessions. */
  rollingOverall: z.number(),
  dimensions: z.record(z.string(), z.number()),
  fillerWordsPerMin: z.number().nullable(),
  wordsPerMinute: z.number().nullable(),
});
export type TrendPoint = z.infer<typeof TrendPointSchema>;

export const TrendsResponseSchema = z.object({
  points: z.array(TrendPointSchema),
  weakestDimensions: z.array(z.object({ key: z.string(), label: z.string(), average: z.number() })),
});
export type TrendsResponse = z.infer<typeof TrendsResponseSchema>;

export const RetrievalStatsSchema = z.object({
  live: z.array(
    z.object({
      collection: z.string(),
      mode: z.string(),
      calls: z.number().int(),
      p50Ms: z.number().nullable(),
      p95Ms: z.number().nullable(),
      timeoutRate: z.number(),
      meanTopScore: z.number().nullable(),
    }),
  ),
  latestEval: z
    .object({
      runId: z.string(),
      label: z.string(),
      createdAt: z.string(),
      results: z.unknown(),
    })
    .nullable(),
});
export type RetrievalStats = z.infer<typeof RetrievalStatsSchema>;

export const CreateEvalRunSchema = z.object({
  kind: EvalKindSchema,
  label: z.string().min(1).max(120),
  pipeline: PipelineKindSchema.optional(),
  config: z.record(z.string(), z.unknown()).default({}),
  results: z.record(z.string(), z.unknown()).optional(),
});
export type CreateEvalRun = z.input<typeof CreateEvalRunSchema>;

export const UpdateEvalRunSchema = z.object({
  results: z.record(z.string(), z.unknown()),
});

// ---------------------------------------------------------------------------
// Realtime (socket.io) payloads, server -> browser
// ---------------------------------------------------------------------------

export const RealtimeEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('caption'),
    speaker: SpeakerSchema,
    text: z.string(),
    final: z.boolean(),
  }),
  z.object({ type: z.literal('turn'), turn: TurnSchema }),
  z.object({ type: z.literal('agent_state'), state: AgentStateSchema }),
  z.object({ type: z.literal('session_status'), status: SessionStatusSchema, reason: z.string().nullable() }),
  z.object({ type: z.literal('scorecard_ready'), overall: z.number() }),
]);
export type RealtimeEvent = z.infer<typeof RealtimeEventSchema>;

export const ApiErrorSchema = z.object({
  statusCode: z.number(),
  message: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
