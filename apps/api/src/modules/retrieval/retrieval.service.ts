import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type {
  Collection,
  DocumentKind,
  InterviewType,
  RetrievalMode,
  RetrievedChunk,
  RetrieveResponse,
  RoleTrack,
} from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys, SESSION_TTL_SEC } from '../../common/redis/keys.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import { LlmService } from '../llm/llm.service.js';
import { bankFilter } from '../question-bank/question-bank.service.js';
import { QdrantService, type Filter, type ScoredPoint } from '../vector/qdrant.service.js';
import { toSparseVector } from '../vector/sparse.js';

export interface RetrievalScope {
  userId: string;
  interviewType?: InterviewType;
  track?: RoleTrack;
  /** When set, job descriptions from other targets are excluded. */
  targetId?: string | null;
}

export interface RetrievalQuery {
  query: string;
  collection: Collection;
  k: number;
  mode?: RetrievalMode;
  kind?: DocumentKind;
  /** Overrides the default hard timeout (the eval harness disables it). */
  timeoutMs?: number | null;
}

export interface StashedRetrieval {
  collection: string;
  mode: string;
  query: string;
  chunkIds: string[];
  scores: number[];
  latencyMs: number;
  timedOut: boolean;
}

class RetrievalTimeout extends Error {}

/**
 * Retrieval is a fast tool call, not a heavy pipeline: it must fit inside the
 * voice latency budget. Every query is scoped to the user server-side (the
 * agent never supplies a user id), runs under a hard timeout, and returns a
 * handful of chunks with source metadata.
 */
@Injectable()
export class RetrievalService {
  private readonly logger = new Logger(RetrievalService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly embeddings: EmbeddingsService,
    private readonly qdrant: QdrantService,
    private readonly llm: LlmService,
    private readonly metrics: MetricsService,
  ) {}

  filterFor(scope: RetrievalScope, q: Pick<RetrievalQuery, 'collection' | 'kind'>): Filter {
    switch (q.collection) {
      case 'user_context':
        return {
          must: [
            { key: 'userId', match: { value: scope.userId } },
            ...(q.kind ? [{ key: 'kind', match: { value: q.kind } }] : []),
            ...(scope.targetId && q.kind !== 'RESUME' && q.kind !== 'NOTES'
              ? [
                  {
                    should: [
                      { key: 'kind', match: { except: ['JOB_DESCRIPTION'] } },
                      { key: 'targetId', match: { value: scope.targetId } },
                    ],
                  },
                ]
              : []),
          ],
        };
      case 'session_memory':
        return { must: [{ key: 'userId', match: { value: scope.userId } }] };
      case 'question_bank':
        return scope.interviewType && scope.track ? bankFilter(scope.interviewType, scope.track) : {};
    }
  }

  async retrieve(scope: RetrievalScope, q: RetrievalQuery): Promise<RetrieveResponse> {
    const mode = q.mode ?? this.env.RETRIEVAL_MODE;
    const timeoutMs =
      q.timeoutMs === null
        ? null
        : (q.timeoutMs ?? (mode === 'hybrid_rerank' ? this.env.RETRIEVAL_RERANK_TIMEOUT_MS : this.env.RETRIEVAL_TIMEOUT_MS));
    const started = performance.now();
    let timedOut = false;
    let chunks: RetrievedChunk[] = [];
    try {
      const work = this.search(scope, q, mode);
      chunks = timeoutMs === null ? await work : await withTimeout(work, timeoutMs);
    } catch (err) {
      if (err instanceof RetrievalTimeout) {
        // The agent continues without context; the timeout is logged and counted.
        timedOut = true;
        this.logger.warn({ collection: q.collection, mode, timeoutMs }, 'retrieval timed out');
      } else {
        throw err;
      }
    }
    const latencyMs = Math.round(performance.now() - started);
    this.metrics.retrievalLatency.observe(
      { collection: q.collection, mode, outcome: timedOut ? 'timeout' : 'ok' },
      latencyMs,
    );
    return { chunks, mode, latencyMs, timedOut };
  }

  private async search(scope: RetrievalScope, q: RetrievalQuery, mode: RetrievalMode): Promise<RetrievedChunk[]> {
    await this.qdrant.ensureCollections();
    const filter = this.filterFor(scope, q);
    const { vector } = await this.embeddings.embedQuery(q.query);
    let points: ScoredPoint[];
    if (mode === 'dense') {
      points = await this.qdrant.searchDense(q.collection, vector, filter, q.k);
    } else {
      const candidates = mode === 'hybrid_rerank' ? Math.max(q.k * 3, 10) : q.k;
      points = await this.qdrant.searchHybrid(q.collection, vector, toSparseVector(q.query), filter, candidates);
      if (mode === 'hybrid_rerank' && points.length > q.k) {
        const order = await this.llm.rerank(q.query, points.map((p) => String(p.payload.text ?? '')));
        points = order.slice(0, q.k).map((i, rank) => ({ ...points[i], score: 1 - rank / q.k }));
      }
    }
    return points.slice(0, q.k).map((p) => toChunk(q.collection, p));
  }

  /**
   * Remembers what was retrieved while producing interviewer turn N; the turn
   * event writes these as RetrievalLog rows in the same transaction as the Turn.
   */
  async stash(sessionId: string, turnIndex: number, q: RetrievalQuery, res: RetrieveResponse): Promise<void> {
    const entry: StashedRetrieval = {
      collection: q.collection,
      mode: res.mode,
      query: q.query.slice(0, 1000),
      chunkIds: res.chunks.map((c) => c.id),
      scores: res.chunks.map((c) => Number(c.score.toFixed(5))),
      latencyMs: res.latencyMs,
      timedOut: res.timedOut,
    };
    const key = keys.retrievalStash(sessionId, turnIndex);
    await this.redis.multi().rpush(key, JSON.stringify(entry)).expire(key, SESSION_TTL_SEC).exec();
  }

  async takeStash(sessionId: string, turnIndex: number): Promise<{ key: string; entries: StashedRetrieval[] }> {
    const key = keys.retrievalStash(sessionId, turnIndex);
    const raw = await this.redis.lrange(key, 0, -1);
    return { key, entries: raw.map((r) => JSON.parse(r) as StashedRetrieval) };
  }
}

function toChunk(collection: Collection, p: ScoredPoint): RetrievedChunk {
  const pl = p.payload;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return {
    id: collection === 'question_bank' ? (str(pl.questionId) ?? p.id) : p.id,
    text: str(pl.text) ?? '',
    score: p.score,
    source: {
      collection,
      documentId: str(pl.documentId),
      kind: str(pl.kind) as RetrievedChunk['source']['kind'],
      section: str(pl.section),
      questionId: str(pl.questionId),
      topic: str(pl.topic),
      sessionId: str(pl.sessionId),
    },
  };
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RetrievalTimeout()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    work.catch(() => undefined); // the losing promise must not surface as an unhandled rejection
  }
}
