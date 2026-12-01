import { z } from 'zod';
import type { InterviewType, ScorecardRubric } from '@vic/contracts';

export const RUBRIC_VERSION = '2026-11-v1';

export interface RubricDimension {
  key: string;
  label: string;
  /** What a 5 looks like; the judge scores 1-5 against this. */
  description: string;
  weight: number;
}

/** A fixed rubric per interview type keeps judge scores comparable across sessions. */
export const RUBRICS: Record<InterviewType, RubricDimension[]> = {
  BEHAVIORAL: [
    { key: 'structure', label: 'Structure', description: 'Brief situation and task, most time on own actions, ends with a clear result (STAR).', weight: 1 },
    { key: 'specificity', label: 'Specificity', description: 'Concrete details: systems, people, numbers, timelines; no generic claims.', weight: 1 },
    { key: 'ownership', label: 'Ownership', description: 'Clear personal contribution and decisions ("I" not only "we"), including trade-offs made.', weight: 1 },
    { key: 'impact', label: 'Impact', description: 'Quantified or clearly described outcome and why it mattered.', weight: 1 },
    { key: 'reflection', label: 'Reflection', description: 'Lessons learned and what they would do differently.', weight: 0.75 },
    { key: 'communication', label: 'Communication', description: 'Concise, well-paced, answers the question that was asked, few filler words.', weight: 1 },
  ],
  DSA_DISCUSSION: [
    { key: 'problem_understanding', label: 'Problem understanding', description: 'Restates the problem, asks clarifying questions, identifies constraints and inputs.', weight: 1 },
    { key: 'approach', label: 'Approach', description: 'Starts from a baseline, improves it, compares alternatives with trade-offs.', weight: 1.25 },
    { key: 'complexity', label: 'Complexity analysis', description: 'Correct time and space complexity with justification.', weight: 1 },
    { key: 'correctness', label: 'Correctness', description: 'Handles edge cases, walks through an example, reasons about why it works.', weight: 1 },
    { key: 'communication', label: 'Communication', description: 'Thinks aloud clearly, structured explanation, responds well to hints.', weight: 1 },
  ],
  PROJECT_DEEP_DIVE: [
    { key: 'technical_depth', label: 'Technical depth', description: 'Explains architecture and internals accurately, goes deeper when probed.', weight: 1.25 },
    { key: 'decisions', label: 'Design decisions', description: 'Explains why choices were made, alternatives considered and trade-offs accepted.', weight: 1 },
    { key: 'ownership', label: 'Ownership', description: 'Clear about own role, what they built versus what the team built.', weight: 1 },
    { key: 'impact', label: 'Impact', description: 'Results, metrics, users affected, what they would improve next.', weight: 1 },
    { key: 'communication', label: 'Communication', description: 'Explains complex ideas simply, adapts to the interviewer, stays on point.', weight: 1 },
  ],
};

/**
 * Shape requested from the judge via structured output. Kept free of numeric
 * bounds (not every bound is expressible in structured-output schemas);
 * validateJudgeOutput enforces the real constraints afterwards.
 */
export const JudgeOutputSchema = z.object({
  dimensions: z.array(
    z.object({
      key: z.string(),
      score: z.number(),
      evidence: z.string(),
      suggestion: z.string(),
    }),
  ),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  summary: z.string(),
  weakTopics: z.array(z.string()),
  questionFeedback: z.array(z.object({ question: z.string(), feedback: z.string() })),
});
export type JudgeOutput = z.infer<typeof JudgeOutputSchema>;

export class InvalidJudgeOutputError extends Error {}

const clean = (items: string[], max: number) =>
  items
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, max);

/**
 * Validates and normalises raw judge output against the rubric: every dimension
 * scored exactly once with an integer 1-5. The overall score is computed here
 * from the dimension scores, never taken from the model.
 */
export function validateJudgeOutput(
  raw: unknown,
  interviewType: InterviewType,
): { rubric: ScorecardRubric; overall: number; strengths: string[]; improvements: string[] } {
  const parsed = JudgeOutputSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidJudgeOutputError(`judge output shape: ${parsed.error.issues[0]?.message}`);
  const out = parsed.data;
  const dims = RUBRICS[interviewType];
  // Models sometimes echo the label ("Complexity analysis") or change case or separators;
  // map those back to the rubric key, and reject anything that is not a rubric dimension.
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  const canonical = (raw: string) => dims.find((r) => norm(r.key) === norm(raw) || norm(r.label) === norm(raw))?.key;
  const byKey = new Map<string, (typeof out.dimensions)[number]>();
  const unknown: string[] = [];
  for (const d of out.dimensions) {
    const key = canonical(d.key);
    if (!key) unknown.push(d.key);
    else if (!byKey.has(key)) byKey.set(key, d);
  }
  if (unknown.length) throw new InvalidJudgeOutputError(`unknown dimension(s): ${unknown.join(', ')}`);

  const scored = dims.map((dim) => {
    const d = byKey.get(dim.key);
    if (!d) throw new InvalidJudgeOutputError(`missing dimension: ${dim.key}`);
    if (!Number.isInteger(d.score) || d.score < 1 || d.score > 5) {
      throw new InvalidJudgeOutputError(`dimension ${dim.key} score must be an integer 1-5, got ${d.score}`);
    }
    return { key: dim.key, label: dim.label, score: d.score, evidence: d.evidence.trim(), suggestion: d.suggestion.trim() };
  });

  const strengths = clean(out.strengths, 5);
  const improvements = clean(out.improvements, 5);
  if (strengths.length === 0 || improvements.length === 0) {
    throw new InvalidJudgeOutputError('judge must list at least one strength and one improvement');
  }

  return {
    overall: computeOverall(scored, interviewType),
    strengths,
    improvements,
    rubric: {
      version: RUBRIC_VERSION,
      dimensions: scored,
      summary: out.summary.trim(),
      weakTopics: clean(out.weakTopics, 6),
      questionFeedback: out.questionFeedback.slice(0, 10).map((q) => ({ question: q.question.trim(), feedback: q.feedback.trim() })),
    },
  };
}

/** Weighted mean of 1-5 scores, mapped to 0-100. */
export function computeOverall(scores: { key: string; score: number }[], interviewType: InterviewType): number {
  const dims = RUBRICS[interviewType];
  let total = 0;
  let weights = 0;
  for (const dim of dims) {
    const s = scores.find((x) => x.key === dim.key);
    if (!s) continue;
    total += s.score * dim.weight;
    weights += dim.weight;
  }
  if (weights === 0) return 0;
  const mean = total / weights;
  return Math.round(((mean - 1) / 4) * 1000) / 10;
}
