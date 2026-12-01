import type { DefaultJobOptions } from 'bullmq';

export const QUEUES = {
  ingestion: 'ingestion',
  scoring: 'scoring',
  maintenance: 'maintenance',
} as const;

export interface IngestionJob {
  documentId: string;
}

export interface ScoringJob {
  sessionId: string;
  /** When the session ended (ISO); written as endedAt during finalization. */
  endedAt: string;
}

export const JOB_DEFAULTS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/** Deterministic job ids: enqueueing the same work twice is a no-op while the first is pending. */
export const jobIds = {
  ingest: (documentId: string, version = 0) => `ingest-${documentId}-${version}`,
  score: (sessionId: string) => `score-${sessionId}`,
};

/** True when this attempt is the job's last one, so failure handlers can mark rows FAILED. */
export function isFinalAttempt(job: { attemptsMade: number; opts: { attempts?: number } }): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}
