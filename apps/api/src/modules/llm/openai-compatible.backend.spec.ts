import { describe, expect, it, vi } from 'vitest';
import { RUBRICS, validateJudgeOutput } from '../scoring/rubrics.js';
import type { JudgeInput } from './llm.types.js';
import { extractJson, LlmHttpError, OpenAiCompatibleBackend } from './openai-compatible.backend.js';

const input: JudgeInput = {
  interviewType: 'BEHAVIORAL',
  role: 'Backend Engineer',
  company: null,
  transcript: [
    { speaker: 'INTERVIEWER', text: 'Tell me about a disagreement.' },
    { speaker: 'USER', text: 'I wrote a benchmark to settle it.' },
  ],
};

const judgeJson = () =>
  JSON.stringify({
    dimensions: RUBRICS.BEHAVIORAL.map((d) => ({ key: d.key, score: 4, evidence: 'benchmark', suggestion: 'Quantify.' })),
    strengths: ['You used data.'],
    improvements: ['Lead with the result.'],
    summary: 'Solid.',
    weakTopics: ['impact'],
    questionFeedback: [{ question: 'Disagreement', feedback: 'Clear.' }],
  });

const completion = (content: string, finish = 'stop') =>
  new Response(
    JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      choices: [{ message: { content }, finish_reason: finish }],
      usage: { prompt_tokens: 900, completion_tokens: 300 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

function backend(responses: Array<Response | Error>) {
  const fetchImpl = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    return next;
  });
  const sleep = vi.fn(async () => {});
  const b = new OpenAiCompatibleBackend({
    baseUrl: 'https://api.groq.com/openai/v1/',
    apiKey: 'gsk_test',
    judgeModel: 'llama-3.3-70b-versatile',
    rerankModel: 'llama-3.1-8b-instant',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    sleep,
  });
  return { b, fetchImpl, sleep };
}

describe('OpenAiCompatibleBackend', () => {
  it('sends a JSON-mode chat completion and returns output the rubric check accepts', async () => {
    const { b, fetchImpl } = backend([completion('```json\n' + judgeJson() + '\n```')]);
    const res = await b.judge(input);

    expect(() => validateJudgeOutput(res.output, 'BEHAVIORAL')).not.toThrow();
    expect(res.usage).toEqual({ inputTokens: 900, outputTokens: 300 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer gsk_test');
    const body = JSON.parse(String(init.body));
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain('JSON Schema');
  });

  it('retries malformed output and adds up usage across attempts', async () => {
    const { b } = backend([completion('Here you go: not json'), completion(judgeJson())]);
    const res = await b.judge(input);
    expect(res.output.summary).toBe('Solid.');
    expect(res.usage.inputTokens).toBe(1800);
  });

  it('waits out a free-tier rate limit using Retry-After, capped', async () => {
    const limited = new Response('rate limited', { status: 429, headers: { 'retry-after': '120' } });
    const { b, sleep } = backend([limited, completion(judgeJson())]);
    await b.judge(input);
    expect(sleep).toHaveBeenCalledWith(30_000);
  });

  it('does not retry a rejected key', async () => {
    const { b, fetchImpl } = backend([new Response('invalid api key', { status: 401 })]);
    await expect(b.judge(input)).rejects.toBeInstanceOf(LlmHttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('treats truncated output as a failure', async () => {
    const { b } = backend([completion('{"dimensions": [', 'length'), completion('{', 'length'), completion('{', 'length')]);
    await expect(b.judge(input)).rejects.toThrow(/truncated/);
  });

  it('reranks, and falls back to the retrieval order on any failure', async () => {
    const ok = backend([completion('{"ranking": [2, 0, 2, 9]}')]);
    expect(await ok.b.rerank('q', ['a', 'b', 'c'])).toEqual([2, 0, 1]);

    const down = backend([new Error('network down')]);
    expect(await down.b.rerank('q', ['a', 'b', 'c'])).toEqual([0, 1, 2]);
  });

  it('extracts JSON wrapped in prose or fences', () => {
    expect(extractJson('Sure! {"a": 1} hope that helps')).toEqual({ a: 1 });
    expect(extractJson('no json here')).toBeUndefined();
  });
});
