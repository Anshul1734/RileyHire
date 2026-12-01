import { Inject, Injectable, Logger } from '@nestjs/common';
import { QdrantClient } from '@qdrant/js-client-rest';
import type { Collection } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import type { SparseVector } from './sparse.js';

export const COLLECTIONS: readonly Collection[] = ['question_bank', 'user_context', 'session_memory'];

const PAYLOAD_INDEXES: Record<Collection, string[]> = {
  question_bank: ['questionId', 'topic', 'difficulty', 'tracks', 'interviewTypes'],
  user_context: ['userId', 'documentId', 'kind', 'targetId'],
  session_memory: ['userId', 'sessionId'],
};

export interface VectorPoint {
  id: string;
  dense: number[];
  sparse: SparseVector;
  payload: Record<string, unknown>;
}

export interface FieldCondition {
  key: string;
  match: { value: string | number | boolean } | { any: string[] } | { except: string[] };
}

/** A Qdrant filter; nested filters express OR-groups inside an AND (must: [{ should: [...] }]). */
export interface Filter {
  must?: (FieldCondition | Filter)[];
  should?: (FieldCondition | Filter)[];
  must_not?: (FieldCondition | Filter)[];
}

export interface ScoredPoint {
  id: string;
  score: number;
  payload: Record<string, unknown>;
}

/**
 * Thin wrapper over Qdrant. Each collection stores a named dense vector and a
 * named sparse vector (IDF applied server-side) so dense, hybrid and
 * hybrid+rerank retrieval can be compared on the same data.
 */
@Injectable()
export class QdrantService {
  private readonly logger = new Logger(QdrantService.name);
  readonly client: QdrantClient;
  /** Physical collection names are prefixed (QDRANT_COLLECTION_PREFIX) so tests and eval runs can be isolated. */
  private readonly prefix: string;
  private ensured: Promise<void> | null = null;

  constructor(
    @Inject(ENV) env: Env,
    private readonly embeddings: EmbeddingsService,
  ) {
    const url = new URL(env.QDRANT_URL);
    this.client = new QdrantClient({
      url: env.QDRANT_URL,
      port: url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 6333,
      apiKey: env.QDRANT_API_KEY,
      checkCompatibility: false,
    });
    this.prefix = env.QDRANT_COLLECTION_PREFIX;
  }

  name(collection: Collection): string {
    return `${this.prefix}${collection}`;
  }

  /** Creates collections and payload indexes if missing. Safe to call repeatedly. */
  ensureCollections(): Promise<void> {
    this.ensured ??= this.doEnsure().catch((err) => {
      this.ensured = null;
      throw err;
    });
    return this.ensured;
  }

  private async doEnsure(): Promise<void> {
    const size = this.embeddings.dimensions;
    const existing = new Set((await this.client.getCollections()).collections.map((c) => c.name));
    for (const name of COLLECTIONS) {
      if (existing.has(this.name(name))) {
        const info = await this.client.getCollection(this.name(name));
        const vectors = info.config.params.vectors as Record<string, { size: number }> | undefined;
        const actual = vectors?.dense?.size;
        if (actual !== size) {
          throw new Error(
            `Qdrant collection "${this.name(name)}" has dense size ${actual}, but the embedding provider ` +
              `${this.embeddings.provider.id} produces ${size}. Run \`npm run cli -w @vic/api -- reindex\` ` +
              'to recreate collections and re-ingest documents.',
          );
        }
        // Index creation is idempotent; this adds indexes introduced after the collection was created.
        for (const field of PAYLOAD_INDEXES[name]) {
          await this.client.createPayloadIndex(this.name(name), { field_name: field, field_schema: 'keyword', wait: true });
        }
      } else {
        await this.createCollection(name, size);
      }
    }
  }

  async createCollection(name: Collection, size: number): Promise<void> {
    await this.client.createCollection(this.name(name), {
      vectors: { dense: { size, distance: 'Cosine' } },
      sparse_vectors: { sparse: { modifier: 'idf' } },
    });
    for (const field of PAYLOAD_INDEXES[name]) {
      await this.client.createPayloadIndex(this.name(name), { field_name: field, field_schema: 'keyword', wait: true });
    }
    this.logger.log(`created collection ${this.name(name)} (${size} dims)`);
  }

  async recreateAll(): Promise<void> {
    for (const name of COLLECTIONS) {
      await this.client.deleteCollection(this.name(name)).catch(() => undefined);
      await this.createCollection(name, this.embeddings.dimensions);
    }
    this.ensured = Promise.resolve();
  }

  async upsert(collection: Collection, points: VectorPoint[]): Promise<void> {
    if (points.length === 0) return;
    await this.ensureCollections();
    await this.client.upsert(this.name(collection), {
      wait: true,
      points: points.map((p) => ({
        id: p.id,
        vector: { dense: p.dense, sparse: p.sparse },
        payload: p.payload,
      })),
    });
  }

  async deleteByFilter(collection: Collection, filter: Filter): Promise<void> {
    await this.ensureCollections();
    await this.client.delete(this.name(collection), { wait: true, filter });
  }

  async deleteIds(collection: Collection, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.client.delete(this.name(collection), { wait: true, points: ids });
  }

  async searchDense(collection: Collection, vector: number[], filter: Filter, limit: number): Promise<ScoredPoint[]> {
    const res = await this.client.query(this.name(collection), {
      query: vector,
      using: 'dense',
      filter,
      limit,
      with_payload: true,
    });
    return res.points.map(toScored);
  }

  /** Dense + sparse candidates fused with reciprocal rank fusion inside Qdrant. */
  async searchHybrid(
    collection: Collection,
    vector: number[],
    sparse: SparseVector,
    filter: Filter,
    limit: number,
  ): Promise<ScoredPoint[]> {
    const candidates = Math.max(limit * 4, 20);
    const res = await this.client.query(this.name(collection), {
      prefetch: [
        { query: vector, using: 'dense', filter, limit: candidates },
        { query: sparse, using: 'sparse', filter, limit: candidates },
      ],
      query: { fusion: 'rrf' },
      limit,
      with_payload: true,
    });
    return res.points.map(toScored);
  }

  async scroll(collection: Collection, filter: Filter, limit: number): Promise<ScoredPoint[]> {
    const res = await this.client.scroll(this.name(collection), { filter, limit, with_payload: true, with_vector: false });
    return res.points.map((p) => ({ id: String(p.id), score: 0, payload: (p.payload ?? {}) as Record<string, unknown> }));
  }

  async count(collection: Collection, filter?: Filter): Promise<number> {
    const res = await this.client.count(this.name(collection), { filter, exact: true });
    return res.count;
  }

  async healthy(): Promise<boolean> {
    await this.client.getCollections();
    return true;
  }
}

function toScored(p: { id: string | number; score: number; payload?: Record<string, unknown> | null }): ScoredPoint {
  return { id: String(p.id), score: p.score, payload: (p.payload ?? {}) as Record<string, unknown> };
}
