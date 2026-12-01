import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  CollectionSchema,
  DocumentKindSchema,
  RetrievalModeSchema,
  RetrieveRequestSchema,
  type RetrieveResponse,
} from '@vic/contracts';
import { CurrentUser, type AuthUser } from '../../common/auth/auth-user.js';
import { Internal } from '../../common/auth/public.decorator.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import { LlmService } from '../llm/llm.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { RetrievalService } from './retrieval.service.js';

const SearchSchema = z.object({
  query: z.string().trim().min(1).max(1_000),
  collection: CollectionSchema,
  k: z.number().int().min(1).max(20).default(5),
  mode: RetrievalModeSchema.optional(),
  kind: DocumentKindSchema.optional(),
  interviewType: z.enum(['BEHAVIORAL', 'DSA_DISCUSSION', 'PROJECT_DEEP_DIVE']).optional(),
  track: z.enum(['SOFTWARE', 'AI_ML', 'DATA']).optional(),
  /** The eval harness measures raw latency, so it may disable the voice-path timeout. */
  noTimeout: z.boolean().default(false),
});

@Controller()
export class RetrievalController {
  constructor(
    private readonly retrieval: RetrievalService,
    private readonly sessions: SessionsService,
    private readonly embeddings: EmbeddingsService,
    private readonly llm: LlmService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The retrieval setup, recorded alongside every benchmark result so numbers are never reported without it. */
  @Get('retrieval/config')
  config() {
    return {
      embeddingProvider: this.embeddings.provider.id,
      dimensions: this.embeddings.dimensions,
      defaultMode: this.env.RETRIEVAL_MODE,
      timeoutMs: this.env.RETRIEVAL_TIMEOUT_MS,
      rerankBackend: this.llm.backend.name === 'anthropic' ? `anthropic:${this.env.RERANK_MODEL}` : this.llm.backend.name,
    };
  }

  /**
   * The retrieve_context tool. The user scope is derived from the session id on
   * the server; nothing in the request can widen it to another user's data.
   */
  @Internal()
  @SkipThrottle()
  @Post('internal/retrieve')
  @HttpCode(200)
  async internalRetrieve(
    @Body({ schema: RetrieveRequestSchema }) body: z.output<typeof RetrieveRequestSchema>,
  ): Promise<RetrieveResponse> {
    const session = await this.sessions.requireLiveSession(body.sessionId);
    const query = { query: body.query, collection: body.collection, k: body.k, mode: body.mode, kind: body.kind };
    const res = await this.retrieval.retrieve(
      { userId: session.userId, interviewType: session.interviewType, track: session.track, targetId: session.targetId },
      query,
    );
    if (body.turnIndex !== undefined) await this.retrieval.stash(session.id, body.turnIndex, query, res);
    return res;
  }

  /** Signed-in search over the user's own data; used by the evaluation harness and for debugging. */
  @Post('retrieval/search')
  @HttpCode(200)
  search(
    @CurrentUser() user: AuthUser,
    @Body({ schema: SearchSchema }) body: z.output<typeof SearchSchema>,
  ): Promise<RetrieveResponse> {
    return this.retrieval.retrieve(
      { userId: user.id, interviewType: body.interviewType, track: body.track },
      {
        query: body.query,
        collection: body.collection,
        k: body.k,
        mode: body.mode,
        kind: body.kind,
        timeoutMs: body.noTimeout ? null : undefined,
      },
    );
  }
}
