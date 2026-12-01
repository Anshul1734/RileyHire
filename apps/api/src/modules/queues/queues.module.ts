import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Global, Inject, Module, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { redisConnectionOptions } from '../../common/redis/redis.module.js';
import { MetricsService } from '../../common/metrics/metrics.service.js';
import { JOB_DEFAULTS, QUEUES } from './queues.js';

/** Queue producers, available to both the API and worker roles. */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        connection: { ...redisConnectionOptions(env.REDIS_URL), maxRetriesPerRequest: null },
        prefix: 'vic',
        defaultJobOptions: JOB_DEFAULTS,
      }),
    }),
    BullModule.registerQueue({ name: QUEUES.ingestion }, { name: QUEUES.scoring }, { name: QUEUES.maintenance }),
  ],
  exports: [BullModule],
})
export class QueuesModule implements OnModuleInit {
  constructor(
    private readonly metrics: MetricsService,
    @Inject(getQueueToken(QUEUES.ingestion)) private readonly ingestion: Queue,
    @Inject(getQueueToken(QUEUES.scoring)) private readonly scoring: Queue,
    @Inject(getQueueToken(QUEUES.maintenance)) private readonly maintenance: Queue,
  ) {}

  onModuleInit(): void {
    for (const q of [this.ingestion, this.scoring, this.maintenance]) this.metrics.registerQueue(q);
  }
}
