import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, OnModuleInit } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { isFinalAttempt, QUEUES, type IngestionJob } from '../queues/queues.js';
import { IngestionService } from './ingestion.service.js';
import { UnsupportedDocumentError } from './parser.js';

/**
 * BullMQ worker for document ingestion. Concurrency and a rate limiter provide
 * backpressure so a burst of uploads cannot overwhelm the embedding provider.
 */
@Processor(QUEUES.ingestion, { limiter: { max: 10, duration: 1_000 } })
export class IngestionProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(IngestionProcessor.name);

  constructor(
    private readonly ingestion: IngestionService,
    private readonly metrics: MetricsService,
    @Inject(ENV) private readonly env: Env,
  ) {
    super();
  }

  onModuleInit(): void {
    this.worker.concurrency = this.env.INGESTION_CONCURRENCY;
  }

  async process(job: Job<IngestionJob>): Promise<string> {
    try {
      return await this.ingestion.ingest(job.data.documentId);
    } catch (err) {
      const message = (err as Error).message;
      // Bad input will not get better on retry.
      if (err instanceof UnsupportedDocumentError || message.startsWith('No readable text')) {
        await this.ingestion.markFailed(job.data.documentId, message);
        throw new UnrecoverableError(message);
      }
      if (isFinalAttempt(job)) await this.ingestion.markFailed(job.data.documentId, message);
      throw err;
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(): void {
    this.metrics.jobs.inc({ queue: QUEUES.ingestion, outcome: 'completed' });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<IngestionJob> | undefined, err: Error): void {
    this.metrics.jobs.inc({ queue: QUEUES.ingestion, outcome: 'failed' });
    this.logger.warn({ documentId: job?.data.documentId, attempt: job?.attemptsMade, err: err.message }, 'ingestion failed');
  }
}
