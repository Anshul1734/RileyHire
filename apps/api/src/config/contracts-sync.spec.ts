import { describe, expect, it } from 'vitest';
import * as c from '@vic/contracts';
import * as prismaEnums from '../generated/prisma/enums.js';
import { loadEnv } from './env.js';
import { parseQuestionBank } from '../modules/question-bank/question-bank.service.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('shared contracts stay in sync with the Prisma schema', () => {
  const pairs: [string, readonly string[], Record<string, string>][] = [
    ['InterviewType', c.InterviewTypeSchema.options, prismaEnums.InterviewType],
    ['RoleTrack', c.RoleTrackSchema.options, prismaEnums.RoleTrack],
    ['PipelineKind', c.PipelineKindSchema.options, prismaEnums.PipelineKind],
    ['SessionStatus', c.SessionStatusSchema.options, prismaEnums.SessionStatus],
    ['Speaker', c.SpeakerSchema.options, prismaEnums.Speaker],
    ['DocumentKind', c.DocumentKindSchema.options, prismaEnums.DocumentKind],
    ['IngestStatus', c.IngestStatusSchema.options, prismaEnums.IngestStatus],
    ['EvalKind', c.EvalKindSchema.options, prismaEnums.EvalKind],
  ];
  it.each(pairs)('%s', (_name, zodValues, prismaEnum) => {
    expect([...zodValues].sort()).toEqual(Object.values(prismaEnum).sort());
  });
});

describe('environment validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://x',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    AGENT_SERVICE_TOKEN: 'y'.repeat(24),
  };

  it('applies defaults', () => {
    const env = loadEnv(base);
    expect(env.APP_ROLE).toBe('all');
    expect(env.RETRIEVAL_MODE).toBe('dense');
    expect(env.JUDGE_MODEL).toBe('claude-opus-5-5');
  });

  it('rejects weak secrets with a readable message', () => {
    expect(() => loadEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadEnv({ ...base, AGENT_SERVICE_TOKEN: 'short' })).toThrow(/AGENT_SERVICE_TOKEN/);
  });
});

describe('question bank file', () => {
  const raw = readFileSync(resolve(import.meta.dirname, '../../../../data/question_bank/questions.jsonl'), 'utf8');
  const questions = parseQuestionBank(raw);

  it('has 60-100 valid questions with rubrics', () => {
    expect(questions.length).toBeGreaterThanOrEqual(60);
    expect(questions.length).toBeLessThanOrEqual(100);
  });

  it('covers every interview type and track with enough questions for a session', () => {
    for (const type of c.InterviewTypeSchema.options) {
      for (const track of c.RoleTrackSchema.options) {
        const n = questions.filter((q) => q.interviewTypes.includes(type) && q.tracks.includes(track)).length;
        expect(n, `${type}/${track}`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it('rejects duplicate ids', () => {
    const line = raw.split('\n')[0];
    expect(() => parseQuestionBank(`${line}\n${line}`)).toThrow(/duplicate/);
  });
});
