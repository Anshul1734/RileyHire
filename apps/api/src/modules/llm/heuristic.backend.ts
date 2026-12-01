import { countFillerWords, countWords } from '@vic/contracts';
import { RUBRICS, type JudgeOutput } from '../scoring/rubrics.js';
import { tokenize } from '../vector/sparse.js';
import type { JudgeInput, JudgeResult, LlmBackend } from './llm.types.js';

/**
 * Deterministic stand-in for the LLM judge, used when LLM_PROVIDER=fake (local
 * development without an API key, CI, and integration tests). It scores from
 * surface features of the candidate's answers; it is not a substitute for the
 * real judge and its scorecards are labelled with judgeModel "heuristic-v1".
 */
export class HeuristicBackend implements LlmBackend {
  readonly name = 'heuristic';

  async judge(input: JudgeInput): Promise<JudgeResult> {
    const answers = input.transcript.filter((t) => t.speaker === 'USER').map((t) => t.text);
    const all = answers.join(' ');
    const lower = all.toLowerCase();
    const words = countWords(all);
    const avgWords = answers.length ? words / answers.length : 0;
    const fillerRate = words ? countFillerWords(all) / words : 0;
    const has = (re: RegExp) => (lower.match(re) ?? []).length;

    const signals: Record<string, number> = {
      length: avgWords < 15 ? 1 : avgWords < 40 ? 2 : avgWords < 80 ? 3 : avgWords < 200 ? 4 : 3,
      numbers: Math.min(5, 1 + has(/\b\d+(\.\d+)?\s?(%|percent|ms|x|users|requests|hours|days|k|m)?\b/g)),
      firstPerson: Math.min(5, 1 + Math.floor(has(/\bi (built|led|designed|decided|wrote|owned|implemented|proposed|fixed|chose)\b/g) * 1.5)),
      tradeoffs: Math.min(5, 1 + has(/\b(trade-?off|instead|alternative|because|so that|downside|versus|vs)\b/g)),
      result: Math.min(5, 1 + has(/\b(result|outcome|reduced|improved|increased|saved|shipped|launched|impact)\b/g)),
      reflection: Math.min(5, 1 + 2 * has(/\b(learned|lesson|differently|next time|in hindsight|would have)\b/g)),
      complexity: Math.min(5, 1 + 2 * has(/\b(o\(|big o|linear|logarithmic|quadratic|log n|n log n|space complexity|time complexity)/g)),
      edges: Math.min(5, 1 + 2 * has(/\b(edge case|empty|null|overflow|duplicate|negative|boundary|test)\b/g)),
      clarify: Math.min(5, 1 + 2 * has(/\b(clarify|assume|constraint|input size|can i ask|do we)\b/g)),
      depth: Math.min(5, 1 + Math.floor(new Set(tokenize(all)).size / 40)),
      fluency: fillerRate > 0.08 ? 2 : fillerRate > 0.04 ? 3 : avgWords < 15 ? 2 : 4,
    };
    const blend = (...keys: string[]) =>
      Math.max(1, Math.min(5, Math.round(keys.reduce((s, k) => s + signals[k], 0) / keys.length)));
    const formula: Record<string, string[]> = {
      structure: ['length', 'result'],
      specificity: ['numbers', 'depth'],
      ownership: ['firstPerson', 'length'],
      impact: ['result', 'numbers'],
      reflection: ['reflection'],
      communication: ['fluency', 'length'],
      problem_understanding: ['clarify', 'length'],
      approach: ['tradeoffs', 'depth'],
      complexity: ['complexity'],
      correctness: ['edges', 'length'],
      technical_depth: ['depth', 'tradeoffs'],
      decisions: ['tradeoffs'],
    };

    const dims = RUBRICS[input.interviewType].map((d) => ({
      key: d.key,
      label: d.label,
      score: answers.length === 0 ? 1 : blend(...(formula[d.key] ?? ['length'])),
    }));
    const sorted = [...dims].sort((a, b) => b.score - a.score);
    const output: JudgeOutput = {
      dimensions: dims.map((d) => ({
        key: d.key,
        score: d.score,
        evidence: answers[0] ? `"${answers[0].slice(0, 140)}${answers[0].length > 140 ? '...' : ''}"` : 'No answer given.',
        suggestion: `Work on ${d.label.toLowerCase()}: ${RUBRICS[input.interviewType].find((r) => r.key === d.key)?.description}`,
      })),
      strengths: sorted.slice(0, 2).map((d) => `Your ${d.label.toLowerCase()} was comparatively strong (${d.score}/5).`),
      improvements: sorted.slice(-2).reverse().map((d) => `Focus on ${d.label.toLowerCase()} next time (${d.score}/5).`),
      summary: `Heuristic assessment of ${answers.length} answer(s), ${Math.round(avgWords)} words on average. Configure an LLM judge for real feedback.`,
      weakTopics: sorted.slice(-2).map((d) => d.label.toLowerCase()),
      questionFeedback: [],
    };
    return { output, model: 'heuristic-v1', usage: { inputTokens: 0, outputTokens: 0 } };
  }

  async rerank(query: string, passages: string[]): Promise<number[]> {
    const q = new Set(tokenize(query));
    return passages
      .map((p, i) => ({ i, overlap: tokenize(p).filter((t) => q.has(t)).length }))
      .sort((a, b) => b.overlap - a.overlap || a.i - b.i)
      .map((x) => x.i);
  }
}
