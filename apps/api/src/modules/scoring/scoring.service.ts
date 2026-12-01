import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { EmbeddingsService } from '../embeddings/embeddings.service.js';
import type { TranscriptLine } from '../llm/llm.types.js';
import { LlmService } from '../llm/llm.service.js';
import { QuestionBankService } from '../question-bank/question-bank.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { InterviewStateService } from '../sessions/interview-state.service.js';
import { pointIds } from '../vector/ids.js';
import { QdrantService } from '../vector/qdrant.service.js';
import { toSparseVector } from '../vector/sparse.js';
import type { ScoringJob } from '../queues/queues.js';
import { validateJudgeOutput } from './rubrics.js';
import { speechStats } from './speech-stats.js';

export type ScoreOutcome = 'scored' | 'skipped' | 'missing';

/** Transcript -> LLM judge -> validated rubric -> scorecard, then session memory for future interviews. */
@Injectable()
export class ScoringService {
  private readonly logger = new Logger(ScoringService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly bank: QuestionBankService,
    private readonly qdrant: QdrantService,
    private readonly embeddings: EmbeddingsService,
    private readonly realtime: RealtimeService,
    private readonly state: InterviewStateService,
    private readonly metrics: MetricsService,
  ) {}

  async score(job: ScoringJob): Promise<ScoreOutcome> {
    const session = await this.prisma.interviewSession.findUnique({
      where: { id: job.sessionId },
      include: { turns: { orderBy: { index: 'asc' } }, scorecard: { select: { id: true } } },
    });
    if (!session) return 'missing';
    // Idempotent: a retried or duplicate job finds the work already done.
    if (session.scorecard || session.status !== 'ENDING') return 'skipped';

    const transcript: TranscriptLine[] = [];
    for (const t of session.turns) {
      const q = t.questionId ? await this.bank.get(t.questionId) : undefined;
      transcript.push({ speaker: t.speaker, text: t.text, rubricHints: q?.rubric });
    }

    const judged = await this.llm.judge({
      interviewType: session.interviewType,
      role: session.role,
      company: session.company,
      transcript,
    });
    const result = validateJudgeOutput(judged.output, session.interviewType);
    const speech = speechStats(session.turns);
    const rubric = { ...result.rubric, speech } as unknown as Prisma.InputJsonValue;

    // Finalization is one interactive transaction: re-check the status, write the
    // scorecard, complete the session. A concurrent abandon wins cleanly.
    const finalized = await this.prisma.$transaction(async (tx) => {
      const current = await tx.interviewSession.findUnique({ where: { id: session.id }, select: { status: true } });
      if (current?.status !== 'ENDING') return false;
      await tx.scorecard.create({
        data: {
          sessionId: session.id,
          overall: result.overall,
          rubric,
          strengths: result.strengths,
          improvements: result.improvements,
          judgeModel: judged.model,
          fillerWordCount: speech.fillerWordCount,
          wordsPerMinute: speech.wordsPerMinute,
        },
      });
      await tx.interviewSession.update({
        where: { id: session.id },
        data: { status: 'COMPLETED', endedAt: new Date(job.endedAt) },
      });
      return true;
    });
    if (!finalized) return 'skipped';

    this.metrics.sessionTransitions.inc({ to: 'COMPLETED', reason: 'scored' });
    await this.realtime.publish(session.id, { type: 'session_status', status: 'COMPLETED', reason: session.endReason });
    await this.realtime.publish(session.id, { type: 'scorecard_ready', overall: result.overall });
    await this.state.clear(session.id);

    if (!session.evalRunId) {
      await this.writeMemory(session, result).catch((err) =>
        this.logger.warn({ sessionId: session.id, err: (err as Error).message }, 'session memory write failed'),
      );
    }
    return 'scored';
  }

  /** After the final retry fails, the session still completes, just without a scorecard. */
  async finalizeWithoutScorecard(sessionId: string, endedAt: string, reason: string): Promise<void> {
    const moved = await this.prisma.interviewSession.updateMany({
      where: { id: sessionId, status: 'ENDING' },
      data: { status: 'COMPLETED', endedAt: new Date(endedAt), endReason: `scoring_failed: ${reason}`.slice(0, 200) },
    });
    if (moved.count === 1) {
      this.metrics.sessionTransitions.inc({ to: 'COMPLETED', reason: 'scoring_failed' });
      await this.realtime.publish(sessionId, { type: 'session_status', status: 'COMPLETED', reason: 'scoring_failed' });
    }
  }

  /** A summary of this session in session_memory, so later interviews revisit weak areas. */
  private async writeMemory(
    session: { id: string; userId: string; role: string; interviewType: string; startedAt: Date },
    result: ReturnType<typeof validateJudgeOutput>,
  ): Promise<void> {
    const date = session.startedAt.toISOString().slice(0, 10);
    const text = [
      `${date} ${session.interviewType.toLowerCase().replace(/_/g, ' ')} interview for ${session.role}: overall ${result.overall}/100.`,
      result.rubric.weakTopics.length ? `Weak topics: ${result.rubric.weakTopics.join(', ')}.` : '',
      `To improve: ${result.improvements.join(' ')}`,
    ]
      .filter(Boolean)
      .join(' ');
    const [dense] = await this.embeddings.embedDocuments([text]);
    await this.qdrant.upsert('session_memory', [
      {
        id: pointIds.memory(session.id),
        dense,
        sparse: toSparseVector(text),
        payload: {
          userId: session.userId,
          sessionId: session.id,
          date,
          overall: result.overall,
          weakTopics: result.rubric.weakTopics,
          text,
        },
      },
    ]);
  }
}
