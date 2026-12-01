import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys } from '../../common/redis/keys.js';
import type { EmbeddingProvider } from './embedding.provider.js';
import {
  HashEmbeddingProvider,
  LocalEmbeddingProvider,
  OpenAIEmbeddingProvider,
  VoyageEmbeddingProvider,
} from './providers.js';

const QUERY_CACHE_TTL_SEC = 7 * 24 * 3600;
const BATCH_SIZE = 32;

export function encodeVector(vector: number[]): Buffer {
  return Buffer.from(new Float32Array(vector).buffer);
}

/**
 * ioredis returns Buffers that can start at any offset inside Node's shared buffer pool, and a
 * Float32Array view needs 4-byte alignment, so copy into a fresh buffer before viewing it.
 */
export function decodeVector(buf: Buffer): number[] | null {
  if (buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null;
  return Array.from(new Float32Array(new Uint8Array(buf).buffer));
}

export function createEmbeddingProvider(env: Env): EmbeddingProvider {
  switch (env.EMBEDDING_PROVIDER) {
    case 'openai':
      if (!env.OPENAI_API_KEY) throw new Error('EMBEDDING_PROVIDER=openai requires OPENAI_API_KEY');
      return new OpenAIEmbeddingProvider(env.OPENAI_API_KEY, env.EMBEDDING_MODEL);
    case 'voyage':
      if (!env.VOYAGE_API_KEY) throw new Error('EMBEDDING_PROVIDER=voyage requires VOYAGE_API_KEY');
      return new VoyageEmbeddingProvider(env.VOYAGE_API_KEY, env.EMBEDDING_MODEL);
    case 'hash':
      return new HashEmbeddingProvider();
    case 'local':
    default:
      return new LocalEmbeddingProvider(env.EMBEDDING_MODEL ?? 'Xenova/all-MiniLM-L6-v2', env.TRANSFORMERS_CACHE_DIR);
  }
}

@Injectable()
export class EmbeddingsService {
  private readonly logger = new Logger(EmbeddingsService.name);
  readonly provider: EmbeddingProvider;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.provider = createEmbeddingProvider(env);
    this.logger.log(`embedding provider ${this.provider.id} (${this.provider.dimensions} dims)`);
  }

  get dimensions(): number {
    return this.provider.dimensions;
  }

  /** Embeds documents in batches (ingestion path). */
  async embedDocuments(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      out.push(...(await this.provider.embed(texts.slice(i, i + BATCH_SIZE), 'document')));
    }
    return out;
  }

  /** Embeds a query, caching repeated queries in Redis (hot path during an interview). */
  async embedQuery(text: string): Promise<{ vector: number[]; cached: boolean }> {
    const hash = createHash('sha1').update(text.trim().toLowerCase()).digest('hex');
    const key = keys.embedding(this.provider.id, hash);
    try {
      const hit = await this.redis.getBuffer(key);
      const vector = hit ? decodeVector(hit) : null;
      if (vector) return { vector, cached: true };
    } catch (err) {
      this.logger.warn(`embedding cache read failed: ${(err as Error).message}`);
    }
    const [vector] = await this.provider.embed([text], 'query');
    void this.redis
      .set(key, encodeVector(vector), 'EX', QUERY_CACHE_TTL_SEC)
      .catch(() => undefined);
    return { vector, cached: false };
  }
}
