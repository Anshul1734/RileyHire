import { z } from 'zod';
import { RetrievalModeSchema } from '@vic/contracts';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * Every setting the API reads, validated once at startup. Secrets come from the
 * environment (or a secrets manager that populates it), never from the repo.
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** api: HTTP + WebSocket only; worker: BullMQ processors only; all: both (local dev). */
  APP_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  PORT: z.coerce.number().int().default(4000),
  WORKER_PORT: z.coerce.number().int().default(4001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  QDRANT_URL: z.string().default('http://localhost:6333'),
  QDRANT_API_KEY: z.string().optional(),
  QDRANT_COLLECTION_PREFIX: z.string().regex(/^[a-z0-9_]*$/).default(''),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SEC: z.coerce.number().int().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().default(30),
  REFRESH_COOKIE_PATH: z.string().default('/'),
  COOKIE_SECURE: bool.default(false),
  /** Salt for hashing user ids in logs. */
  LOG_HASH_SALT: z.string().default('vic-log-salt'),

  /** Shared secret the Python agent presents on /internal/* routes. */
  AGENT_SERVICE_TOKEN: z.string().min(24, 'AGENT_SERVICE_TOKEN must be at least 24 characters'),

  LIVEKIT_URL: z.string().default('http://localhost:7880'),
  LIVEKIT_PUBLIC_URL: z.string().default('ws://localhost:7880'),
  LIVEKIT_API_KEY: z.string().default('devkey'),
  LIVEKIT_API_SECRET: z.string().default('secret'),
  LIVEKIT_AGENT_NAME: z.string().default('interviewer'),

  EMBEDDING_PROVIDER: z.enum(['local', 'openai', 'voyage', 'hash']).default('local'),
  EMBEDDING_MODEL: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  VOYAGE_API_KEY: z.string().optional(),
  TRANSFORMERS_CACHE_DIR: z.string().default('./.cache/transformers'),

  /** openai_compatible: Groq (free tier), Gemini, OpenRouter, Cerebras or Ollama via LLM_BASE_URL. */
  LLM_PROVIDER: z.enum(['anthropic', 'openai_compatible', 'fake']).default('anthropic'),
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_BASE_URL: z.url().default('https://api.groq.com/openai/v1'),
  LLM_API_KEY: z.string().optional(),
  JUDGE_MODEL: z.string().default('claude-opus-5-5'),
  JUDGE_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  RERANK_MODEL: z.string().default('claude-opus-5-5'),

  RETRIEVAL_MODE: RetrievalModeSchema.default('dense'),
  RETRIEVAL_TIMEOUT_MS: z.coerce.number().int().default(350),
  RETRIEVAL_RERANK_TIMEOUT_MS: z.coerce.number().int().default(2500),

  UPLOAD_DIR: z.string().default('./data/uploads'),
  MAX_UPLOAD_MB: z.coerce.number().default(5),
  QUESTION_BANK_PATH: z.string().default('../../data/question_bank/questions.jsonl'),

  INGESTION_CONCURRENCY: z.coerce.number().int().default(2),
  SCORING_CONCURRENCY: z.coerce.number().int().default(2),
  SESSION_SWEEP_GRACE_SEC: z.coerce.number().int().default(300),
  TARGET_MAIN_QUESTIONS: z.coerce.number().int().min(1).max(10).default(5),

  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_SERVICE_NAME: z.string().default('vic-api'),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}
