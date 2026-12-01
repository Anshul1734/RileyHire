import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import type {
  CreateSessionResponse,
  DispatchMetadata,
  SessionDetail,
  SessionEndReason,
  SessionSummary,
} from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { currentTraceparent } from '../../common/tracing/trace.util.js';
import { jobIds, QUEUES, type ScoringJob } from '../queues/queues.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { InterviewStateService } from './interview-state.service.js';
import { LiveKitService } from './livekit.service.js';
import {
  sessionDetailInclude,
  sessionSummarySelect,
  toSessionDetail,
  toSessionSummary,
} from './mappers.js';
import { isTerminal, sourcesFor } from './session-state-machine.js';

/** Metric labels must stay low-cardinality: keep only the reason's category ("agent_error", not its detail). */
const reasonLabel = (reason: string) => reason.split(':')[0].trim().slice(0, 40);

/** Delay before scoring so the agent's last in-flight turn events land first. */
const SCORING_DELAY_MS = 3_000;

export interface CreateSessionInput {
  targetId: string;
  pipeline: 'CASCADE' | 'SPEECH_TO_SPEECH';
  timeLimitMin: number;
  evalRunId?: string;
}

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly livekit: LiveKitService,
    private readonly state: InterviewStateService,
    private readonly realtime: RealtimeService,
    private readonly metrics: MetricsService,
    @InjectQueue(QUEUES.scoring) private readonly scoringQueue: Queue<ScoringJob>,
  ) {}

  async create(user: { id: string; email: string }, input: CreateSessionInput): Promise<CreateSessionResponse> {
    const target = await this.prisma.interviewTarget.findFirst({ where: { id: input.targetId, userId: user.id } });
    if (!target) throw new NotFoundException('Interview target not found');
    if (input.evalRunId) {
      const run = await this.prisma.evalRun.findFirst({ where: { id: input.evalRunId, userId: user.id } });
      if (!run) throw new NotFoundException('Eval run not found');
    }

    const trace = currentTraceparent();
    const session = await this.prisma.interviewSession.create({
      data: {
        userId: user.id,
        targetId: target.id,
        role: target.role,
        company: target.company,
        interviewType: target.interviewType,
        track: target.track,
        pipeline: input.pipeline,
        timeLimitSec: input.timeLimitMin * 60,
        livekitRoom: `interview-${randomUUID()}`,
        traceId: trace?.traceId,
        evalRunId: input.evalRunId,
      },
      select: { ...sessionSummarySelect, livekitRoom: true },
    });
    await this.state.init(session.id);

    const dispatch: DispatchMetadata = {
      sessionId: session.id,
      pipeline: input.pipeline,
      traceparent: trace?.traceparent ?? null,
      evalRunId: input.evalRunId ?? null,
    };
    const room = session.livekitRoom;
    const token = await this.livekit.joinToken({
      room,
      identity: `user-${user.id}`,
      name: user.email.split('@')[0],
      dispatch,
      ttlSec: input.timeLimitMin * 60 + 15 * 60,
    });
    this.metrics.sessionTransitions.inc({ to: 'ACTIVE', reason: 'created' });
    return { session: toSessionSummary(session), livekit: { url: this.livekit.publicUrl, room, token } };
  }

  /** A fresh join token for an ACTIVE session, e.g. after the browser reloads the interview page. */
  async rejoin(user: { id: string; email: string }, sessionId: string): Promise<CreateSessionResponse['livekit']> {
    const s = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, userId: user.id },
      select: { id: true, status: true, livekitRoom: true, pipeline: true, evalRunId: true, timeLimitSec: true, startedAt: true },
    });
    if (!s) throw new NotFoundException('Session not found');
    if (s.status !== 'ACTIVE') throw new ConflictException(`Session is ${s.status}`);
    const remainingSec = Math.max(60, s.timeLimitSec - Math.floor((Date.now() - s.startedAt.getTime()) / 1000));
    const token = await this.livekit.joinToken({
      room: s.livekitRoom,
      identity: `user-${user.id}`,
      name: user.email.split('@')[0],
      dispatch: { sessionId: s.id, pipeline: s.pipeline, traceparent: null, evalRunId: s.evalRunId },
      ttlSec: remainingSec + 15 * 60,
    });
    return { url: this.livekit.publicUrl, room: s.livekitRoom, token };
  }

  async list(userId: string, limit = 50): Promise<SessionSummary[]> {
    const rows = await this.prisma.interviewSession.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: limit,
      select: sessionSummarySelect,
    });
    return rows.map(toSessionSummary);
  }

  async detail(userId: string, sessionId: string): Promise<SessionDetail> {
    const row = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, userId },
      include: sessionDetailInclude,
    });
    if (!row) throw new NotFoundException('Session not found');
    return toSessionDetail(row);
  }

  /**
   * Ends a session: ACTIVE -> ENDING and enqueue scoring. Idempotent: ending a
   * session that is already ending or finished returns it unchanged. A session
   * in which the candidate never spoke is abandoned instead of scored.
   */
  async end(sessionId: string, reason: string, userId?: string): Promise<SessionSummary> {
    const session = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, ...(userId ? { userId } : {}) },
      select: { id: true, status: true, livekitRoom: true },
    });
    if (!session) throw new NotFoundException('Session not found');

    if (session.status === 'ACTIVE') {
      const answered = await this.prisma.turn.count({ where: { sessionId, speaker: 'USER' } });
      if (answered === 0) {
        await this.abandon(sessionId, 'no_answers');
      } else {
        const endedAt = new Date();
        const moved = await this.prisma.interviewSession.updateMany({
          where: { id: sessionId, status: { in: sourcesFor('end_requested') } },
          data: { status: 'ENDING', endReason: reason },
        });
        if (moved.count === 1) {
          await this.scoringQueue.add(
            'score',
            { sessionId, endedAt: endedAt.toISOString() },
            { jobId: jobIds.score(sessionId), delay: SCORING_DELAY_MS },
          );
          this.metrics.sessionTransitions.inc({ to: 'ENDING', reason: reasonLabel(reason) });
          await this.realtime.publish(sessionId, { type: 'session_status', status: 'ENDING', reason });
        }
      }
      void this.livekit.closeRoom(session.livekitRoom);
    }
    return this.summary(sessionId);
  }

  /** ACTIVE|ENDING -> ABANDONED (repeated agent failures, nothing to score, stale sessions). */
  async abandon(sessionId: string, reason: string): Promise<void> {
    const moved = await this.prisma.interviewSession.updateMany({
      where: { id: sessionId, status: { in: sourcesFor('abandon') } },
      data: { status: 'ABANDONED', endedAt: new Date(), endReason: reason },
    });
    if (moved.count === 1) {
      this.metrics.sessionTransitions.inc({ to: 'ABANDONED', reason: reasonLabel(reason) });
      await this.realtime.publish(sessionId, { type: 'session_status', status: 'ABANDONED', reason });
      await this.state.clear(sessionId);
    }
  }

  /** The agent reports how the conversation ended. */
  async handleAgentEnd(sessionId: string, reason: SessionEndReason, detail?: string): Promise<void> {
    if (reason === 'error') {
      this.logger.warn({ sessionId, detail }, 'agent ended session after repeated failures');
      await this.abandon(sessionId, detail ? `agent_error: ${detail}`.slice(0, 200) : 'agent_error');
      return;
    }
    if (reason === 'conduct') {
      // Ended for abuse: close it without a scorecard, so the judge never runs on it.
      this.logger.warn({ sessionId, detail }, 'interview ended for candidate conduct');
      await this.abandon(sessionId, 'conduct');
      return;
    }
    await this.end(sessionId, reason);
  }

  async summary(sessionId: string): Promise<SessionSummary> {
    const row = await this.prisma.interviewSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: sessionSummarySelect,
    });
    return toSessionSummary(row);
  }

  /** Loads a session for an agent call and rejects calls for sessions that already finished. */
  async requireLiveSession(sessionId: string) {
    const session = await this.prisma.interviewSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        targetId: true,
        role: true,
        company: true,
        interviewType: true,
        track: true,
        pipeline: true,
        status: true,
        timeLimitSec: true,
        startedAt: true,
      },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (isTerminal(session.status) || session.status === 'ENDING') {
      throw new ConflictException(`Session is ${session.status}`);
    }
    return session;
  }

  get targetMainQuestions(): number {
    return this.env.TARGET_MAIN_QUESTIONS;
  }
}
