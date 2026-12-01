import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { QuestionBankService } from '../question-bank/question-bank.service.js';
import { jobIds, QUEUES, type ScoringJob } from '../queues/queues.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { QdrantService } from '../vector/qdrant.service.js';

/**
 * Periodic housekeeping, run on one worker at a time by BullMQ:
 *  - sessions left ACTIVE past their time limit (browser closed, agent crashed) are ended;
 *  - sessions stuck in ENDING (scoring job lost) get their scoring job re-queued.
 * On startup it also ensures Qdrant collections exist and syncs the question bank.
 */
@Processor(QUEUES.maintenance)
export class MaintenanceProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly qdrant: QdrantService,
    private readonly bank: QuestionBankService,
    @InjectQueue(QUEUES.maintenance) private readonly maintenance: Queue,
    @InjectQueue(QUEUES.scoring) private readonly scoring: Queue<ScoringJob>,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.maintenance.upsertJobScheduler('sweep-sessions', { every: 60_000 }, { name: 'sweep' });
    try {
      await this.qdrant.ensureCollections();
      const res = await this.bank.sync();
      if (!res.skipped) this.logger.log(`question bank: ${res.upserted} upserted, ${res.removed} removed`);
    } catch (err) {
      this.logger.error(`startup sync failed: ${(err as Error).message}`);
    }
  }

  async process(job: Job): Promise<{ ended: number; requeued: number }> {
    if (job.name !== 'sweep') return { ended: 0, requeued: 0 };
    const grace = this.env.SESSION_SWEEP_GRACE_SEC;
    const stale = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "InterviewSession"
      WHERE "status" = 'ACTIVE'
        AND "startedAt" + make_interval(secs => "timeLimitSec" + ${grace}) < now()
      LIMIT 100`;
    for (const { id } of stale) {
      await this.sessions.end(id, 'timeout_sweep').catch((err) => this.logger.warn(`sweep end ${id}: ${err.message}`));
    }

    const stuck = await this.prisma.interviewSession.findMany({
      where: { status: 'ENDING', scorecard: null, startedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
      select: { id: true, endedAt: true },
      take: 50,
    });
    let requeued = 0;
    for (const s of stuck) {
      const existing = await this.scoring.getJob(jobIds.score(s.id));
      const state = existing ? await existing.getState() : null;
      if (state === 'waiting' || state === 'active' || state === 'delayed') continue;
      if (existing && state === 'failed') continue; // finalizeWithoutScorecard already ran or will
      await existing?.remove().catch(() => undefined);
      await this.scoring.add(
        'score',
        { sessionId: s.id, endedAt: (s.endedAt ?? new Date()).toISOString() },
        { jobId: jobIds.score(s.id) },
      );
      requeued++;
    }
    if (stale.length || requeued) this.logger.log(`sweep: ended ${stale.length} stale, requeued ${requeued} scoring jobs`);
    return { ended: stale.length, requeued };
  }
}
