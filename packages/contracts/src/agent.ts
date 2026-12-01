import { z } from 'zod';
import {
  CollectionSchema,
  DifficultySchema,
  DocumentKindSchema,
  InterviewTypeSchema,
  PipelineKindSchema,
  RetrievalModeSchema,
  RoleTrackSchema,
  SpeakerSchema,
} from './enums.js';

/**
 * Contracts between the Python voice agent and the API's /internal/* routes.
 * The agent is treated as untrusted input: every field is bounded.
 * JSON Schema is exported from these definitions (scripts/export-json-schema.mjs)
 * and the agent's pytest suite validates its payloads against it.
 */

const id = z.string().min(1).max(64);
const ms = z.number().int().min(0).max(86_400_000);

// ---------------------------------------------------------------------------
// Events: POST /internal/events
// ---------------------------------------------------------------------------

export const StageTimingsSchema = z.object({
  /** User stopped speaking -> final transcript available. */
  sttMs: ms,
  /** Time spent in retrieval tool calls while producing this reply (null when none ran). */
  retrievalMs: ms.nullable().optional(),
  /** LLM request start -> first token. */
  llmFirstTokenMs: ms,
  /** TTS request start -> first audio byte. */
  ttsFirstAudioMs: ms,
  /** User stopped speaking -> first agent audio. The headline latency number. */
  endToEndMs: ms,
  /** The user interrupted this reply. */
  bargeIn: z.boolean().default(false),
});
export type StageTimings = z.infer<typeof StageTimingsSchema>;

export const UsageSchema = z.object({
  llmInputTokens: z.number().int().min(0).max(10_000_000).optional(),
  llmOutputTokens: z.number().int().min(0).max(10_000_000).optional(),
  sttAudioMs: ms.optional(),
  ttsCharacters: z.number().int().min(0).max(1_000_000).optional(),
});
export type Usage = z.infer<typeof UsageSchema>;

export const TurnEventSchema = z.object({
  type: z.literal('turn'),
  sessionId: id,
  /** Monotonic per session; (sessionId, index) is the idempotency key. */
  index: z.number().int().min(0).max(10_000),
  speaker: SpeakerSchema,
  text: z.string().max(20_000),
  /** Milliseconds since the session started. */
  startedAtMs: ms,
  endedAtMs: ms.nullable().optional(),
  /** Present on interviewer turns: the latency of producing this reply. */
  metrics: StageTimingsSchema.optional(),
  usage: UsageSchema.optional(),
  /** Question-bank id when this interviewer turn asked a bank question. */
  questionId: z.string().max(64).optional(),
});
export type TurnEvent = z.infer<typeof TurnEventSchema>;

/** Ephemeral live caption, relayed to the browser and never persisted. */
export const CaptionEventSchema = z.object({
  type: z.literal('caption'),
  sessionId: id,
  speaker: SpeakerSchema,
  text: z.string().max(5_000),
  final: z.boolean(),
});
export type CaptionEvent = z.infer<typeof CaptionEventSchema>;

export const AgentStateSchema = z.enum(['initializing', 'listening', 'thinking', 'speaking']);
export type AgentState = z.infer<typeof AgentStateSchema>;

export const AgentStateEventSchema = z.object({
  type: z.literal('agent_state'),
  sessionId: id,
  state: AgentStateSchema,
});
export type AgentStateEvent = z.infer<typeof AgentStateEventSchema>;

/** conduct: the interviewer ended the session because the candidate was abusive. */
export const SessionEndReasonSchema = z.enum(['completed', 'time_limit', 'user_left', 'error', 'conduct']);
export type SessionEndReason = z.infer<typeof SessionEndReasonSchema>;

export const SessionEndEventSchema = z.object({
  type: z.literal('session_end'),
  sessionId: id,
  reason: SessionEndReasonSchema,
  detail: z.string().max(500).optional(),
});
export type SessionEndEvent = z.infer<typeof SessionEndEventSchema>;

export const AgentEventSchema = z.discriminatedUnion('type', [
  TurnEventSchema,
  CaptionEventSchema,
  AgentStateEventSchema,
  SessionEndEventSchema,
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

export const AgentEventBatchSchema = z.object({
  events: z.array(AgentEventSchema).min(1).max(100),
});
export type AgentEventBatch = z.infer<typeof AgentEventBatchSchema>;

export const AgentEventBatchResultSchema = z.object({
  accepted: z.number().int(),
  duplicates: z.number().int(),
  /** Events for unknown or already-finalized sessions; the agent drops these instead of retrying. */
  rejected: z.number().int(),
});
export type AgentEventBatchResult = z.infer<typeof AgentEventBatchResultSchema>;

// ---------------------------------------------------------------------------
// Retrieval: POST /internal/retrieve
// ---------------------------------------------------------------------------

export const RetrieveRequestSchema = z.object({
  sessionId: id,
  /** Index of the interviewer turn being produced; links the RetrievalLog row. */
  turnIndex: z.number().int().min(0).max(10_000).optional(),
  query: z.string().trim().min(1).max(1_000),
  collection: CollectionSchema,
  k: z.number().int().min(1).max(8).default(4),
  mode: RetrievalModeSchema.optional(),
  /** Only meaningful for user_context. */
  kind: DocumentKindSchema.optional(),
});
export type RetrieveRequest = z.input<typeof RetrieveRequestSchema>;

export const ChunkSourceSchema = z.object({
  collection: CollectionSchema,
  documentId: z.string().optional(),
  kind: DocumentKindSchema.optional(),
  section: z.string().optional(),
  questionId: z.string().optional(),
  topic: z.string().optional(),
  sessionId: z.string().optional(),
});

export const RetrievedChunkSchema = z.object({
  id: z.string(),
  text: z.string(),
  score: z.number(),
  source: ChunkSourceSchema,
});
export type RetrievedChunk = z.infer<typeof RetrievedChunkSchema>;

export const RetrieveResponseSchema = z.object({
  chunks: z.array(RetrievedChunkSchema),
  mode: RetrievalModeSchema,
  latencyMs: z.number().int(),
  timedOut: z.boolean(),
});
export type RetrieveResponse = z.infer<typeof RetrieveResponseSchema>;

// ---------------------------------------------------------------------------
// Question bank: POST /internal/next-question
// ---------------------------------------------------------------------------

export const NextQuestionRequestSchema = z.object({
  sessionId: id,
  topic: z.string().trim().max(200).optional(),
  turnIndex: z.number().int().min(0).max(10_000).optional(),
});
export type NextQuestionRequest = z.infer<typeof NextQuestionRequestSchema>;

/** What the agent sees of a bank question. The rubric stays server-side. */
export const InterviewQuestionSchema = z.object({
  id: z.string(),
  text: z.string(),
  topic: z.string(),
  difficulty: DifficultySchema,
  followUps: z.array(z.string()),
});
export type InterviewQuestion = z.infer<typeof InterviewQuestionSchema>;

export const NextQuestionResponseSchema = z.object({
  question: InterviewQuestionSchema.nullable(),
  mainQuestionsAsked: z.number().int(),
});
export type NextQuestionResponse = z.infer<typeof NextQuestionResponseSchema>;

// ---------------------------------------------------------------------------
// Session context and resumable state: /internal/sessions/:id/{context,state}
// ---------------------------------------------------------------------------

export const InterviewPhaseSchema = z.enum(['opening', 'main', 'closing', 'ended']);
export type InterviewPhase = z.infer<typeof InterviewPhaseSchema>;

export const InterviewStateSchema = z.object({
  nextTurnIndex: z.number().int().min(0).max(10_000),
  phase: InterviewPhaseSchema,
  askedQuestionIds: z.array(z.string().max(64)).max(100),
  mainQuestionsAsked: z.number().int().min(0).max(100),
  topicsCovered: z.array(z.string().max(100)).max(100),
  /** Epoch ms when the interviewer first spoke; drives the time limit after a restart. */
  startedAtEpochMs: z.number().int().min(0).nullable(),
  consecutiveFailures: z.number().int().min(0).max(100).default(0),
});
export type InterviewState = z.infer<typeof InterviewStateSchema>;

export const SessionContextSchema = z.object({
  sessionId: z.string(),
  role: z.string(),
  company: z.string().nullable(),
  interviewType: InterviewTypeSchema,
  track: RoleTrackSchema,
  pipeline: PipelineKindSchema,
  timeLimitSec: z.number().int(),
  targetMainQuestions: z.number().int(),
  resumeHighlights: z.array(RetrievedChunkSchema),
  jobDescriptionHighlights: z.array(RetrievedChunkSchema),
  weakAreas: z.array(z.string()),
  openingQuestions: z.array(InterviewQuestionSchema),
  state: InterviewStateSchema.nullable(),
  traceparent: z.string().nullable(),
  /** Salted hash of the user id, so agent log lines can be correlated without identifying anyone. */
  userHash: z.string(),
});
export type SessionContext = z.infer<typeof SessionContextSchema>;

export const PutStateRequestSchema = z.object({ state: InterviewStateSchema });
export type PutStateRequest = z.infer<typeof PutStateRequestSchema>;

/** Metadata the API attaches to the LiveKit agent dispatch. */
export const DispatchMetadataSchema = z.object({
  sessionId: z.string(),
  pipeline: PipelineKindSchema,
  traceparent: z.string().nullable(),
  evalRunId: z.string().nullable().optional(),
});
export type DispatchMetadata = z.infer<typeof DispatchMetadataSchema>;
