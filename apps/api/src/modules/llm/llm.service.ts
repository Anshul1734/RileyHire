import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { AnthropicBackend } from './anthropic.backend.js';
import { HeuristicBackend } from './heuristic.backend.js';
import { OpenAiCompatibleBackend } from './openai-compatible.backend.js';
import type { JudgeInput, JudgeResult, LlmBackend } from './llm.types.js';

/** Provider-agnostic facade: the scoring worker and the reranker depend on this, not on an SDK. */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  readonly backend: LlmBackend;

  constructor(
    @Inject(ENV) env: Env,
    private readonly metrics: MetricsService,
  ) {
    this.backend = createBackend(env);
    this.logger.log(`LLM backend: ${this.backend.name}`);
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    const result = await this.backend.judge(input);
    this.metrics.llmTokens.inc({ component: 'judge', direction: 'input' }, result.usage.inputTokens);
    this.metrics.llmTokens.inc({ component: 'judge', direction: 'output' }, result.usage.outputTokens);
    return result;
  }

  rerank(query: string, passages: string[]): Promise<number[]> {
    return this.backend.rerank(query, passages);
  }
}

function createBackend(env: Env): LlmBackend {
  switch (env.LLM_PROVIDER) {
    case 'fake':
      return new HeuristicBackend();
    case 'openai_compatible':
      return new OpenAiCompatibleBackend({
        baseUrl: env.LLM_BASE_URL,
        apiKey: env.LLM_API_KEY,
        judgeModel: env.JUDGE_MODEL,
        rerankModel: env.RERANK_MODEL,
      });
    case 'anthropic':
      return new AnthropicBackend(env.ANTHROPIC_API_KEY, env.JUDGE_MODEL, env.JUDGE_EFFORT, env.RERANK_MODEL);
  }
}

@Global()
@Module({ providers: [LlmService], exports: [LlmService] })
export class LlmModule {}
