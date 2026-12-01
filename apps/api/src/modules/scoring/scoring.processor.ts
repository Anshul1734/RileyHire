import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, OnModuleInit } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { isFinalAttempt, QUEUES, type ScoringJob } from '../queues/queues.js';
import { ScoringService } from './scoring.service.js';

@Processor(QUEUES.scoring)
export class ScoringProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(ScoringProcessor.name);

  constructor(
    private readonly scoring: ScoringService,
    private readonly metrics: MetricsService,
    @Inject(ENV) private readonly env: Env,
  ) {
    super();
  }

  onModuleInit(): void {
    this.worker.concurrency = this.env.SCORING_CONCURRENCY;
  }

  async process(job: Job<ScoringJob>): Promise<string> {
    try {
      return await this.scoring.score(job.data);
    } catch (err) {
      // Invalid judge output and transient API errors are retried with backoff;
      // after the last attempt the session completes without a scorecard.
      if (isFinalAttempt(job)) {
        await this.scoring.finalizeWithoutScorecard(job.data.sessionId, job.data.endedAt, (err as Error).message);
      }
      throw err;
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(): void {
    this.metrics.jobs.inc({ queue: QUEUES.scoring, outcome: 'completed' });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<ScoringJob> | undefined, err: Error): void {
    this.metrics.jobs.inc({ queue: QUEUES.scoring, outcome: 'failed' });
    this.logger.warn({ sessionId: job?.data.sessionId, attempt: job?.attemptsMade, err: err.message }, 'scoring failed');
  }
}
