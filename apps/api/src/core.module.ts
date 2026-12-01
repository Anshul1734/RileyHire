import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule, ENV } from './config/config.module.js';
import type { Env } from './config/env.js';
import { pinoParams } from './common/logging/logging.js';
import { MetricsModule } from './common/metrics/metrics.module.js';
import { PrismaModule } from './common/prisma/prisma.module.js';
import { RedisModule } from './common/redis/redis.module.js';
import { FileStorageService } from './common/storage/file-storage.service.js';
import { EmbeddingsModule } from './modules/embeddings/embeddings.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { IngestionService } from './modules/ingestion/ingestion.service.js';
import { LlmModule } from './modules/llm/llm.service.js';
import { QuestionBankService } from './modules/question-bank/question-bank.service.js';
import { QueuesModule } from './modules/queues/queues.module.js';
import { RealtimeModule } from './modules/realtime/realtime.module.js';
import { RetrievalService } from './modules/retrieval/retrieval.service.js';
import { ScoringService } from './modules/scoring/scoring.service.js';
import { InterviewStateService } from './modules/sessions/interview-state.service.js';
import { LiveKitService } from './modules/sessions/livekit.service.js';
import { SessionsService } from './modules/sessions/sessions.service.js';
import { VectorModule } from './modules/vector/vector.module.js';

const SERVICES = [
  FileStorageService,
  IngestionService,
  QuestionBankService,
  RetrievalService,
  ScoringService,
  InterviewStateService,
  LiveKitService,
  SessionsService,
];

/**
 * Infrastructure and domain services shared by the API role and the worker role.
 * Controllers (HTTP surface) and processors (queue consumers) are added on top
 * by ApiModule and WorkerModule respectively.
 */
@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => pinoParams(env) }),
    JwtModule.registerAsync({
      global: true,
      inject: [ENV],
      useFactory: (env: Env) => ({ secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } }),
    }),
    PrismaModule,
    RedisModule,
    MetricsModule,
    QueuesModule,
    EmbeddingsModule,
    VectorModule,
    LlmModule,
    RealtimeModule,
  ],
  controllers: [HealthController],
  providers: SERVICES,
  exports: [...SERVICES, JwtModule],
})
export class CoreModule {}
