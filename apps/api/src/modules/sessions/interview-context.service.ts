import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import type {
  Difficulty,
  InterviewQuestion,
  NextQuestionResponse,
  RetrievedChunk,
  SessionContext,
} from '@vic/contracts';
import { ScorecardRubricSchema } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { hashUserId } from '../../common/logging/logging.js';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys, SESSION_TTL_SEC } from '../../common/redis/keys.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import { bankFilter, QuestionBankService, toInterviewQuestion } from '../question-bank/question-bank.service.js';
import { RetrievalService } from '../retrieval/retrieval.service.js';
import { QdrantService } from '../vector/qdrant.service.js';
import { InterviewStateService } from './interview-state.service.js';
import { SessionsService } from './sessions.service.js';

type LiveSession = Awaited<ReturnType<SessionsService['requireLiveSession']>>;

/** Difficulty ladder for main questions: warm up, then stretch. */
const LADDER: Difficulty[][] = [['easy', 'medium'], ['medium'], ['medium', 'hard'], ['hard', 'medium']];

/**
 * Everything the interviewer needs before the user speaks (resume and JD
 * highlights, weak areas from past sessions, the first question), computed once
 * and cached so the agent's first turn does not wait on retrieval.
 */
@Injectable()
export class InterviewContextService {
  private readonly logger = new Logger(InterviewContextService.name);
  /** Concurrent first calls (prefetch + agent join) share one build, so only one opening question is recorded. */
  private readonly inflight = new Map<string, Promise<Omit<SessionContext, 'state'>>>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly state: InterviewStateService,
    private readonly retrieval: RetrievalService,
    private readonly bank: QuestionBankService,
    private readonly qdrant: QdrantService,
    private readonly embeddings: EmbeddingsService,
  ) {}

  async context(sessionId: string): Promise<SessionContext> {
    const session = await this.sessions.requireLiveSession(sessionId);
    const cached = await this.redis.get(keys.sessionContext(sessionId));
    let base: Omit<SessionContext, 'state'>;
    if (cached) {
      base = JSON.parse(cached) as Omit<SessionContext, 'state'>;
    } else {
      let build = this.inflight.get(sessionId);
      if (!build) {
        build = this.buildContext(session)
          .then(async (ctx) => {
            // Cached for the life of the session so the opening question never changes underneath the agent.
            await this.redis.set(keys.sessionContext(sessionId), JSON.stringify(ctx), 'EX', SESSION_TTL_SEC);
            return ctx;
          })
          .finally(() => this.inflight.delete(sessionId));
        this.inflight.set(sessionId, build);
      }
      base = await build;
    }
    return { ...base, state: await this.state.get(sessionId) };
  }

  /** Warms the context cache right after session creation, before the agent asks for it. */
  prefetch(sessionId: string): void {
    void this.context(sessionId).catch((err) =>
      this.logger.warn({ sessionId, err: (err as Error).message }, 'context prefetch failed'),
    );
  }

  private async buildContext(session: LiveSession): Promise<Omit<SessionContext, 'state'>> {
    const scope = {
      userId: session.userId,
      interviewType: session.interviewType,
      track: session.track,
      targetId: session.targetId,
    };
    const safe = async (p: Promise<{ chunks: RetrievedChunk[] }>) => (await p.catch(() => ({ chunks: [] }))).chunks;
    const [resume, jd, weakAreas] = await Promise.all([
      safe(
        this.retrieval.retrieve(scope, {
          query: `${session.role} experience projects impact skills`,
          collection: 'user_context',
          kind: 'RESUME',
          k: 5,
          mode: 'dense',
          timeoutMs: 3_000,
        }),
      ),
      safe(
        this.retrieval.retrieve(scope, {
          query: `${session.role} responsibilities requirements qualifications`,
          collection: 'user_context',
          kind: 'JOB_DESCRIPTION',
          k: 3,
          mode: 'dense',
          timeoutMs: 3_000,
        }),
      ),
      this.recentWeakAreas(session.userId),
    ]);
    // The first main question is chosen now, so the interviewer can ask it without a tool call.
    const first = await this.pickQuestion(session, undefined, weakAreas).catch(() => null);
    if (first) await this.state.recordAsked(session.id, first.id);
    return {
      sessionId: session.id,
      role: session.role,
      company: session.company,
      interviewType: session.interviewType,
      track: session.track,
      pipeline: session.pipeline,
      timeLimitSec: session.timeLimitSec,
      targetMainQuestions: this.sessions.targetMainQuestions,
      resumeHighlights: resume,
      jobDescriptionHighlights: jd,
      weakAreas,
      openingQuestions: first ? [first] : [],
      traceparent: null,
      userHash: hashUserId(session.userId, this.env.LOG_HASH_SALT),
    };
  }

  /** Weak topics from the last three scored sessions, most frequent first. */
  async recentWeakAreas(userId: string): Promise<string[]> {
    const recent = await this.prisma.scorecard.findMany({
      where: { session: { userId, evalRunId: null } },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: { rubric: true },
    });
    const counts = new Map<string, number>();
    for (const r of recent) {
      const parsed = ScorecardRubricSchema.safeParse(r.rubric);
      if (!parsed.success) continue;
      for (const topic of parsed.data.weakTopics) counts.set(topic.toLowerCase(), (counts.get(topic.toLowerCase()) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t]) => t);
  }

  async nextQuestion(sessionId: string, topic?: string): Promise<NextQuestionResponse> {
    const session = await this.sessions.requireLiveSession(sessionId);
    const weakAreas = topic ? [] : await this.recentWeakAreas(session.userId);
    const question = await this.pickQuestion(session, topic, weakAreas);
    if (!question) {
      return { question: null, mainQuestionsAsked: (await this.state.askedQuestionIds(sessionId)).length };
    }
    const mainQuestionsAsked = await this.state.recordAsked(sessionId, question.id);
    return { question, mainQuestionsAsked };
  }

  /**
   * Chooses an unused question for this interview type and track. Questions the
   * user saw in recent sessions are avoided while alternatives remain. A topic
   * (from the interviewer) or a weak area (from past scorecards) steers the
   * choice semantically; otherwise difficulty follows a warm-up ladder.
   */
  private async pickQuestion(session: LiveSession, topic: string | undefined, weakAreas: string[]): Promise<InterviewQuestion | null> {
    await this.bank.ensureLoaded();
    const askedNow = await this.state.askedQuestionIds(session.id);
    const pastRows = await this.prisma.turn.findMany({
      where: { questionId: { not: null }, session: { userId: session.userId, id: { not: session.id } } },
      select: { questionId: true },
      distinct: ['questionId'],
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const past = pastRows.map((r) => r.questionId!).filter(Boolean);

    for (const exclude of [[...askedNow, ...past], askedNow]) {
      const filter = bankFilter(session.interviewType, session.track, exclude);
      const steer = topic ?? (weakAreas.length && askedNow.length % 2 === 1 ? weakAreas[askedNow.length % weakAreas.length] : undefined);
      if (steer) {
        const { vector } = await this.embeddings.embedQuery(steer);
        const [hit] = await this.qdrant.searchDense('question_bank', vector, filter, 1);
        const q = hit && (await this.bank.get(String(hit.payload.questionId)));
        if (q) return toInterviewQuestion(q);
      }
      const candidates = await this.qdrant.scroll('question_bank', filter, 300);
      if (candidates.length === 0) continue;
      const wanted = LADDER[Math.min(askedNow.length, LADDER.length - 1)];
      const pool = candidates.filter((c) => wanted.includes(c.payload.difficulty as Difficulty));
      const choices = (pool.length ? pool : candidates).map((c) => String(c.payload.questionId)).sort();
      const pick = choices[seededIndex(`${session.id}:${askedNow.length}`, choices.length)];
      const q = await this.bank.get(pick);
      if (q) return toInterviewQuestion(q);
    }
    return null;
  }
}

/** Deterministic per session and step, so a retried call picks the same question. */
function seededIndex(seed: string, n: number): number {
  return createHash('sha1').update(seed).digest().readUInt32BE(0) % n;
}
