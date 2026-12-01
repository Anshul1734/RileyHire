import { z } from 'zod';

// These enums mirror the Prisma enums in apps/api/prisma/schema.prisma.
// A unit test in the API asserts that both sides stay in sync.

export const InterviewTypeSchema = z.enum(['BEHAVIORAL', 'DSA_DISCUSSION', 'PROJECT_DEEP_DIVE']);
export type InterviewType = z.infer<typeof InterviewTypeSchema>;

export const RoleTrackSchema = z.enum(['SOFTWARE', 'AI_ML', 'DATA']);
export type RoleTrack = z.infer<typeof RoleTrackSchema>;

export const PipelineKindSchema = z.enum(['CASCADE', 'SPEECH_TO_SPEECH']);
export type PipelineKind = z.infer<typeof PipelineKindSchema>;

export const SessionStatusSchema = z.enum(['ACTIVE', 'ENDING', 'COMPLETED', 'ABANDONED']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const SpeakerSchema = z.enum(['USER', 'INTERVIEWER']);
export type Speaker = z.infer<typeof SpeakerSchema>;

export const DocumentKindSchema = z.enum(['RESUME', 'JOB_DESCRIPTION', 'NOTES']);
export type DocumentKind = z.infer<typeof DocumentKindSchema>;

export const IngestStatusSchema = z.enum(['PENDING', 'PROCESSING', 'READY', 'FAILED']);
export type IngestStatus = z.infer<typeof IngestStatusSchema>;

export const DifficultySchema = z.enum(['easy', 'medium', 'hard']);
export type Difficulty = z.infer<typeof DifficultySchema>;

/** Qdrant collections the agent may retrieve from. */
export const CollectionSchema = z.enum(['question_bank', 'user_context', 'session_memory']);
export type Collection = z.infer<typeof CollectionSchema>;

/** Retrieval configurations compared by the evaluation harness. */
export const RetrievalModeSchema = z.enum(['dense', 'hybrid', 'hybrid_rerank']);
export type RetrievalMode = z.infer<typeof RetrievalModeSchema>;

export const EvalKindSchema = z.enum(['RETRIEVAL', 'PIPELINE', 'JUDGE']);
export type EvalKind = z.infer<typeof EvalKindSchema>;
