import { describe, expect, it } from 'vitest';
import { computeOverall, InvalidJudgeOutputError, RUBRICS, validateJudgeOutput } from './rubrics.js';
import { speechStats } from './speech-stats.js';

const goodOutput = () => ({
  dimensions: RUBRICS.BEHAVIORAL.map((d, i) => ({
    key: d.key,
    score: (i % 5) + 1,
    evidence: ' "I wrote a benchmark" ',
    suggestion: 'Quantify the result.',
  })),
  strengths: ['You used data to settle the disagreement.', '  '],
  improvements: ['State the result earlier.'],
  summary: ' Solid answers. ',
  weakTopics: ['impact', 'reflection'],
  questionFeedback: [{ question: 'Q1', feedback: 'Good structure.' }],
});

describe('validateJudgeOutput', () => {
  it('normalises valid output and computes overall from dimension scores', () => {
    const res = validateJudgeOutput(goodOutput(), 'BEHAVIORAL');
    expect(res.rubric.dimensions.map((d) => d.key)).toEqual(RUBRICS.BEHAVIORAL.map((d) => d.key));
    expect(res.rubric.dimensions[0].evidence).toBe('"I wrote a benchmark"');
    expect(res.strengths).toEqual(['You used data to settle the disagreement.']);
    expect(res.rubric.summary).toBe('Solid answers.');
    expect(res.overall).toBe(computeOverall(res.rubric.dimensions, 'BEHAVIORAL'));
  });

  it('rejects a missing dimension', () => {
    const out = goodOutput();
    out.dimensions.pop();
    expect(() => validateJudgeOutput(out, 'BEHAVIORAL')).toThrow(/missing dimension/);
  });

  it('maps labels and case variants back to rubric keys, but still rejects unknown dimensions', () => {
    const dsa = {
      ...goodOutput(),
      dimensions: RUBRICS.DSA_DISCUSSION.map((d, i) => ({
        key: i === 0 ? 'Problem Understanding' : i === 2 ? 'Complexity analysis' : d.key.toUpperCase(),
        score: 3,
        evidence: 'e',
        suggestion: 's',
      })),
    };
    expect(validateJudgeOutput(dsa, 'DSA_DISCUSSION').rubric.dimensions.map((d) => d.key)).toEqual(
      RUBRICS.DSA_DISCUSSION.map((d) => d.key),
    );

    const out = goodOutput();
    out.dimensions[0].key = 'charisma';
    expect(() => validateJudgeOutput(out, 'BEHAVIORAL')).toThrow(/unknown dimension\(s\): charisma/);
  });

  it('rejects scores outside 1-5 or non-integers', () => {
    const out = goodOutput();
    out.dimensions[0].score = 7;
    expect(() => validateJudgeOutput(out, 'BEHAVIORAL')).toThrow(InvalidJudgeOutputError);
    out.dimensions[0].score = 3.5;
    expect(() => validateJudgeOutput(out, 'BEHAVIORAL')).toThrow(/integer/);
  });

  it('rejects dimensions from another rubric', () => {
    const out = goodOutput();
    out.dimensions.push({ key: 'complexity', score: 3, evidence: '', suggestion: '' });
    expect(() => validateJudgeOutput(out, 'BEHAVIORAL')).toThrow(/unknown dimension/);
  });

  it('rejects malformed shapes and empty feedback lists', () => {
    expect(() => validateJudgeOutput({ dimensions: 'nope' }, 'BEHAVIORAL')).toThrow(/shape/);
    expect(() => validateJudgeOutput({ ...goodOutput(), improvements: [] }, 'BEHAVIORAL')).toThrow(/strength/);
  });
});

describe('computeOverall', () => {
  it('maps all-1 to 0 and all-5 to 100', () => {
    const all = (s: number) => RUBRICS.DSA_DISCUSSION.map((d) => ({ key: d.key, score: s }));
    expect(computeOverall(all(1), 'DSA_DISCUSSION')).toBe(0);
    expect(computeOverall(all(5), 'DSA_DISCUSSION')).toBe(100);
    expect(computeOverall(all(3), 'DSA_DISCUSSION')).toBe(50);
  });

  it('weights dimensions', () => {
    // approach has weight 1.25 in the DSA rubric, so raising it moves the score more than raising complexity.
    const base = RUBRICS.DSA_DISCUSSION.map((d) => ({ key: d.key, score: 3 }));
    const withApproach = base.map((d) => (d.key === 'approach' ? { ...d, score: 5 } : d));
    const withComplexity = base.map((d) => (d.key === 'complexity' ? { ...d, score: 5 } : d));
    expect(computeOverall(withApproach, 'DSA_DISCUSSION')).toBeGreaterThan(computeOverall(withComplexity, 'DSA_DISCUSSION'));
  });
});

describe('speechStats', () => {
  it('computes pace and filler rate from timed user turns only', () => {
    const stats = speechStats([
      { speaker: 'INTERVIEWER', text: 'Tell me about yourself.', startedAtMs: 0, endedAtMs: 2000 },
      { speaker: 'USER', text: 'Um so I build backend systems, you know, mostly in Go.', startedAtMs: 3000, endedAtMs: 9000 },
      { speaker: 'USER', text: 'Uh, and some Python.', startedAtMs: 10000, endedAtMs: null },
    ]);
    expect(stats.userWords).toBe(15);
    expect(stats.fillerWordCount).toBe(3);
    expect(stats.speakingSec).toBe(6);
    expect(stats.wordsPerMinute).toBe(110);
  });

  it('returns nulls when nothing is timed', () => {
    const stats = speechStats([{ speaker: 'USER', text: 'hello', startedAtMs: 5, endedAtMs: null }]);
    expect(stats.wordsPerMinute).toBeNull();
    expect(stats.fillerWordsPerMin).toBeNull();
  });
});
