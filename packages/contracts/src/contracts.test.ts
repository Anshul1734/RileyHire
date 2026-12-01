import { describe, expect, it } from 'vitest';
import {
  AgentEventBatchSchema,
  CredentialsSchema,
  RetrieveRequestSchema,
  countFillerWords,
  countWords,
} from './index.js';

describe('agent event contract', () => {
  const turn = {
    type: 'turn',
    sessionId: 'sess_1',
    index: 3,
    speaker: 'INTERVIEWER',
    text: 'Tell me about a time you disagreed with a teammate.',
    startedAtMs: 12_000,
    endedAtMs: 15_500,
    metrics: { sttMs: 120, retrievalMs: 80, llmFirstTokenMs: 310, ttsFirstAudioMs: 140, endToEndMs: 690 },
  };

  it('accepts a well-formed batch and fills defaults', () => {
    const parsed = AgentEventBatchSchema.parse({ events: [turn] });
    const event = parsed.events[0];
    expect(event.type).toBe('turn');
    if (event.type === 'turn') expect(event.metrics?.bargeIn).toBe(false);
  });

  it('rejects unknown event types and unbounded values', () => {
    expect(() => AgentEventBatchSchema.parse({ events: [{ ...turn, type: 'shell' }] })).toThrow();
    expect(() => AgentEventBatchSchema.parse({ events: [{ ...turn, index: -1 }] })).toThrow();
    expect(() => AgentEventBatchSchema.parse({ events: [] })).toThrow();
  });

  it('bounds retrieval k and trims the query', () => {
    const req = RetrieveRequestSchema.parse({ sessionId: 's', query: '  kafka  ', collection: 'user_context' });
    expect(req.k).toBe(4);
    expect(req.query).toBe('kafka');
    expect(() => RetrieveRequestSchema.parse({ sessionId: 's', query: 'x', collection: 'user_context', k: 50 })).toThrow();
  });
});

describe('credentials', () => {
  it('normalises email case and enforces password length', () => {
    expect(CredentialsSchema.parse({ email: 'A@B.io', password: 'longenough' }).email).toBe('a@b.io');
    expect(() => CredentialsSchema.parse({ email: 'a@b.io', password: 'short' })).toThrow();
  });
});

describe('filler words', () => {
  it('counts hesitation fillers and multi-word fillers', () => {
    expect(countFillerWords('Um, so I, uh, built the API, you know, in Go.')).toBe(3);
  });

  it('does not count "like" used as a verb', () => {
    expect(countFillerWords('I like distributed systems.')).toBe(0);
    expect(countFillerWords('It was, like, really slow.')).toBe(1);
  });

  it('counts words', () => {
    expect(countWords('  one two   three ')).toBe(3);
    expect(countWords('')).toBe(0);
  });
});
