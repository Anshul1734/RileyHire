import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { JudgeOutputSchema } from '../scoring/rubrics.js';
import type { JudgeInput, JudgeResult, LlmBackend } from './llm.types.js';
import { judgeSystemPrompt, judgeUserPrompt, rerankPrompt } from './prompts.js';

const RerankSchema = z.object({ ranking: z.array(z.number().int()) });

/** Server-side fallback: if the model declines for policy reasons, the API retries on a server-chosen model. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export class AnthropicBackend implements LlmBackend {
  readonly name = 'anthropic';
  private readonly client: Anthropic;

  constructor(
    apiKey: string | undefined,
    private readonly judgeModel: string,
    private readonly judgeEffort: Effort,
    private readonly rerankModel: string,
  ) {
    // Without an explicit key the SDK resolves credentials from the environment.
    this.client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    const response = await this.client.beta.messages.parse({
      model: this.judgeModel,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      system: judgeSystemPrompt(input),
      messages: [{ role: 'user', content: judgeUserPrompt(input) }],
      output_config: { effort: this.judgeEffort, format: betaZodOutputFormat(JudgeOutputSchema) },
    });
    if (response.stop_reason === 'refusal') {
      throw new Error(`judge declined (${response.stop_details?.category ?? 'unknown'})`);
    }
    if (response.stop_reason === 'max_tokens') throw new Error('judge output truncated at max_tokens');
    if (!response.parsed_output) throw new Error('judge returned no parseable output');
    return {
      output: response.parsed_output,
      model: response.model,
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
    };
  }

  async rerank(query: string, passages: string[]): Promise<number[]> {
    const response = await this.client.beta.messages.parse({
      model: this.rerankModel,
      max_tokens: 2000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      messages: [{ role: 'user', content: rerankPrompt(query, passages) }],
      // Ranking a handful of passages needs little deliberation; low effort keeps latency down.
      output_config: { effort: 'low', format: betaZodOutputFormat(RerankSchema) },
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      return passages.map((_, i) => i);
    }
    return completeRanking(response.parsed_output.ranking, passages.length);
  }
}

/** Keeps valid, unique indices from the model's ranking and appends any it left out, in original order. */
export function completeRanking(ranking: number[], n: number): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const i of ranking) {
    if (Number.isInteger(i) && i >= 0 && i < n && !seen.has(i)) {
      seen.add(i);
      out.push(i);
    }
  }
  for (let i = 0; i < n; i++) if (!seen.has(i)) out.push(i);
  return out;
}
