import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { AgentEvent, AgentEventBatchResult, PipelineKind, TurnEvent } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { REDIS } from '../../common/redis/redis.module.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { hashUserId } from '../../common/logging/logging.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { RetrievalService } from '../retrieval/retrieval.service.js';
import { toTurnDto } from '../sessions/mappers.js';
import { SessionsService } from '../sessions/sessions.service.js';

type Outcome = 'accepted' | 'duplicate' | 'rejected';

interface SessionInfo {
  userId: string;
  pipeline: PipelineKind;
  status: string;
}

/**
 * Receives turn, caption, state and end events from the agent. Turn writes are
 * idempotent upserts keyed by (sessionId, index), so the agent can retry a batch
 * after a network error without creating duplicates.
 */
@Injectable()
export class AgentEventsService {
  private readonly logger = new Logger(AgentEventsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly retrieval: RetrievalService,
    private readonly realtime: RealtimeService,
    private readonly metrics: MetricsService,
  ) {}

  async ingest(events: AgentEvent[]): Promise<AgentEventBatchResult> {
    const result: AgentEventBatchResult = { accepted: 0, duplicates: 0, rejected: 0 };
    const cache = new Map<string, SessionInfo | null>();
    // Sequential on purpose: events within a batch are ordered (turns before session_end).
    for (const event of events) {
      let info = cache.get(event.sessionId);
      if (info === undefined) {
        info = await this.prisma.interviewSession.findUnique({
          where: { id: event.sessionId },
          select: { userId: true, pipeline: true, status: true },
        });
        cache.set(event.sessionId, info);
      }
      const outcome: Outcome = info ? await this.handle(event, info) : 'rejected';
      this.metrics.agentEvents.inc({ type: event.type, outcome });
      if (outcome === 'accepted') result.accepted++;
      else if (outcome === 'duplicate') result.duplicates++;
      else result.rejected++;
    }
    return result;
  }

  private async handle(event: AgentEvent, info: SessionInfo): Promise<Outcome> {
    switch (event.type) {
      case 'turn':
        if (info.status !== 'ACTIVE' && info.status !== 'ENDING') return 'rejected';
        return this.upsertTurn(event, info);
      case 'caption':
        await this.realtime.publish(event.sessionId, {
          type: 'caption',
          speaker: event.speaker,
          text: event.text,
          final: event.final,
        });
        return 'accepted';
      case 'agent_state':
        await this.realtime.publish(event.sessionId, { type: 'agent_state', state: event.state });
        return 'accepted';
      case 'session_end':
        await this.sessions.handleAgentEnd(event.sessionId, event.reason, event.detail);
        return 'accepted';
    }
  }

  private async upsertTurn(event: TurnEvent, info: SessionInfo): Promise<Outcome> {
    const where = { sessionId_index: { sessionId: event.sessionId, index: event.index } };
    const existing = await this.prisma.turn.findUnique({ where, select: { id: true } });
    const stash =
      event.speaker === 'INTERVIEWER' ? await this.retrieval.takeStash(event.sessionId, event.index) : null;

    const turn = await this.prisma.$transaction(async (tx) => {
      const turn = await tx.turn.upsert({
        where,
        create: {
          sessionId: event.sessionId,
          index: event.index,
          speaker: event.speaker,
          text: event.text,
          startedAtMs: event.startedAtMs,
          endedAtMs: event.endedAtMs ?? null,
          questionId: event.questionId ?? null,
        },
        update: {
          text: event.text,
          endedAtMs: event.endedAtMs ?? null,
          questionId: event.questionId ?? null,
        },
      });
      if (event.metrics) {
        const metric = {
          sttMs: event.metrics.sttMs,
          retrievalMs: event.metrics.retrievalMs ?? null,
          llmFirstTokenMs: event.metrics.llmFirstTokenMs,
          ttsFirstAudioMs: event.metrics.ttsFirstAudioMs,
          endToEndMs: event.metrics.endToEndMs,
          bargeIn: event.metrics.bargeIn,
          llmInputTokens: event.usage?.llmInputTokens ?? null,
          llmOutputTokens: event.usage?.llmOutputTokens ?? null,
          sttAudioMs: event.usage?.sttAudioMs ?? null,
          ttsCharacters: event.usage?.ttsCharacters ?? null,
        };
        await tx.turnMetric.upsert({ where: { turnId: turn.id }, create: { turnId: turn.id, ...metric }, update: metric });
      }
      if (stash?.entries.length && (await tx.retrievalLog.count({ where: { turnId: turn.id } })) === 0) {
        await tx.retrievalLog.createMany({ data: stash.entries.map((e) => ({ turnId: turn.id, ...e })) });
      }
      return tx.turn.findUniqueOrThrow({
        where: { id: turn.id },
        include: { metric: true, retrievals: { orderBy: { createdAt: 'asc' } } },
      });
    });
    if (stash?.entries.length) await this.redis.del(stash.key);

    const duplicate = existing !== null;
    if (!duplicate) {
      if (event.metrics) this.metrics.recordTurn(info.pipeline, event.metrics);
      if (event.usage?.llmInputTokens) {
        this.metrics.llmTokens.inc({ component: 'interviewer', direction: 'input' }, event.usage.llmInputTokens);
      }
      if (event.usage?.llmOutputTokens) {
        this.metrics.llmTokens.inc({ component: 'interviewer', direction: 'output' }, event.usage.llmOutputTokens);
      }
    }
    this.logger.debug(
      {
        sessionId: event.sessionId,
        userHash: hashUserId(info.userId, this.env.LOG_HASH_SALT),
        turnIndex: event.index,
        speaker: event.speaker,
        endToEndMs: event.metrics?.endToEndMs,
        duplicate,
      },
      'turn stored',
    );
    await this.realtime.publish(event.sessionId, { type: 'turn', turn: toTurnDto(turn) });
    return duplicate ? 'duplicate' : 'accepted';
  }
}
