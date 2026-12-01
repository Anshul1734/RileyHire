import { z } from 'zod';
import { JudgeOutputSchema, RUBRICS } from '../scoring/rubrics.js';
import { completeRanking } from './anthropic.backend.js';
import type { JudgeInput, JudgeResult, LlmBackend } from './llm.types.js';
import { judgeSystemPrompt, judgeUserPrompt, rerankPrompt } from './prompts.js';

const RerankSchema = z.object({ ranking: z.array(z.number().int()) });

const ChatCompletionSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() })
    .optional(),
});

interface Completion {
  text: string;
  model: string;
  finishReason: string | null;
  inputTokens: number;
  outputTokens: number;
}

export class LlmHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message);
  }
}

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string | undefined;
  judgeModel: string;
  rerankModel: string;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const JUDGE_ATTEMPTS = 3;
const MAX_RATE_LIMIT_WAIT_MS = 30_000;

/**
 * Judge and reranker over any OpenAI-compatible chat endpoint: Groq's free tier by default,
 * or Gemini, OpenRouter, Cerebras, or a local Ollama. These hosts do not share one
 * structured-output feature, so the backend asks for a JSON object (JSON mode), puts the
 * schema in the prompt, and validates the reply itself; the rubric check downstream is
 * the same one the Anthropic backend's output goes through.
 */
export class OpenAiCompatibleBackend implements LlmBackend {
  readonly name = 'openai_compatible';
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly endpoint: string;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.endpoint = `${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    const system = `${judgeSystemPrompt(input)}

Reply with one JSON object and nothing else. It must match this JSON Schema:
${JSON.stringify(z.toJSONSchema(JudgeOutputSchema))}
For dimensions[].key use the lowercase key before the parentheses above (for example "${RUBRICS[input.interviewType][0]!.key}"), one entry per dimension, and give every score as an integer.`;
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: judgeUserPrompt(input) },
    ];

    let usage = { inputTokens: 0, outputTokens: 0 };
    let lastError: unknown;
    // Scoring runs in a background worker, so waiting out a free-tier rate limit is fine here.
    for (let attempt = 1; attempt <= JUDGE_ATTEMPTS; attempt++) {
      try {
        // Headroom for reasoning models (gpt-oss), whose hidden reasoning counts against max_tokens.
        const res = await this.complete(this.opts.judgeModel, messages, 8192, 90_000);
        usage = { inputTokens: usage.inputTokens + res.inputTokens, outputTokens: usage.outputTokens + res.outputTokens };
        if (res.finishReason === 'length') throw new Error('judge output truncated at max_tokens');
        const parsed = JudgeOutputSchema.safeParse(extractJson(res.text));
        if (!parsed.success) throw new Error(`judge output shape: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
        return { output: parsed.data, model: res.model, usage };
      } catch (err) {
        lastError = err;
        if (attempt === JUDGE_ATTEMPTS) break;
        if (err instanceof LlmHttpError) {
          if (err.status === 429) {
            await this.sleep(Math.min(err.retryAfterMs ?? 5_000, MAX_RATE_LIMIT_WAIT_MS));
            continue;
          }
          if (err.status < 500) throw err; // bad key, unknown model: retrying will not help
        }
        await this.sleep(1_000 * attempt);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async rerank(query: string, passages: string[]): Promise<number[]> {
    // Reranking sits on the latency path and the caller has its own timeout: one attempt,
    // and any failure keeps the retrieval order.
    try {
      const res = await this.complete(
        this.opts.rerankModel,
        [
          {
            role: 'user',
            content: `${rerankPrompt(query, passages)}\n\nReply with only a JSON object of the form {"ranking": [indices]}.`,
          },
        ],
        2048,
        10_000,
      );
      const parsed = RerankSchema.safeParse(extractJson(res.text));
      if (!parsed.success) return passages.map((_, i) => i);
      return completeRanking(parsed.data.ranking, passages.length);
    } catch {
      return passages.map((_, i) => i);
    }
  }

  private async complete(
    model: string,
    messages: Array<{ role: string; content: string }>,
    maxTokens: number,
    timeoutMs: number,
  ): Promise<Completion> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        max_tokens: maxTokens,
        temperature: 0,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const body = (await response.text().catch(() => '')).slice(0, 300);
      throw new LlmHttpError(
        response.status,
        `LLM endpoint returned ${response.status}: ${body}`,
        parseRetryAfter(response.headers.get('retry-after')),
      );
    }
    const data = ChatCompletionSchema.parse(await response.json());
    const choice = data.choices[0]!;
    return {
      text: choice.message.content ?? '',
      model: data.model ?? model,
      finishReason: choice.finish_reason ?? null,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    };
  }
}

/** Parses a JSON object from a reply, tolerating code fences or a sentence around it. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}
