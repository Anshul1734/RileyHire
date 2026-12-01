import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { InterviewStateSchema, type InterviewState } from '@vic/contracts';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys, SESSION_TTL_SEC } from '../../common/redis/keys.js';

export const initialState = (): InterviewState => ({
  nextTurnIndex: 0,
  phase: 'opening',
  askedQuestionIds: [],
  mainQuestionsAsked: 0,
  topicsCovered: [],
  startedAtEpochMs: null,
  consecutiveFailures: 0,
});

/**
 * Live interview state in Redis, so a restarted agent worker resumes where the
 * previous one stopped. The agent owns pacing fields; the API owns the set of
 * asked questions (it hands them out), stored separately so concurrent writes
 * from the two sides cannot clobber each other.
 */
@Injectable()
export class InterviewStateService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async init(sessionId: string): Promise<void> {
    await this.redis.set(keys.sessionState(sessionId), JSON.stringify(initialState()), 'EX', SESSION_TTL_SEC, 'NX');
  }

  async get(sessionId: string): Promise<InterviewState | null> {
    const [raw, asked] = await Promise.all([
      this.redis.get(keys.sessionState(sessionId)),
      this.redis.lrange(keys.sessionAsked(sessionId), 0, -1),
    ]);
    if (!raw) return null;
    const parsed = InterviewStateSchema.safeParse(JSON.parse(raw));
    const state = parsed.success ? parsed.data : initialState();
    return { ...state, askedQuestionIds: asked, mainQuestionsAsked: asked.length };
  }

  /** Stores agent-owned fields; API-owned fields in the payload are ignored. */
  async put(sessionId: string, state: InterviewState): Promise<InterviewState> {
    const { askedQuestionIds: _a, mainQuestionsAsked: _m, ...agentOwned } = state;
    const stored = { ...agentOwned, askedQuestionIds: [], mainQuestionsAsked: 0 };
    await this.redis.set(keys.sessionState(sessionId), JSON.stringify(stored), 'EX', SESSION_TTL_SEC);
    return (await this.get(sessionId))!;
  }

  async askedQuestionIds(sessionId: string): Promise<string[]> {
    return this.redis.lrange(keys.sessionAsked(sessionId), 0, -1);
  }

  async recordAsked(sessionId: string, questionId: string): Promise<number> {
    const key = keys.sessionAsked(sessionId);
    const [[, count]] = (await this.redis.multi().rpush(key, questionId).expire(key, SESSION_TTL_SEC).exec()) as [
      [Error | null, number],
      unknown,
    ];
    return count;
  }

  async clear(sessionId: string): Promise<void> {
    await this.redis.del(keys.sessionState(sessionId), keys.sessionAsked(sessionId), keys.sessionContext(sessionId));
  }
}
