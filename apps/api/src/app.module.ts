import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard } from './common/auth/auth.guard.js';
import { PrismaExceptionFilter } from './common/errors/prisma-exception.filter.js';
import { HttpMetricsInterceptor } from './common/metrics/http-metrics.interceptor.js';
import { RedisThrottlerStorage, ThrottlerStorageModule } from './common/throttle/redis-throttler.storage.js';
import { CoreModule } from './core.module.js';
import { AgentEventsController } from './modules/agent-events/agent-events.controller.js';
import { AgentEventsService } from './modules/agent-events/agent-events.service.js';
import { AnalyticsController } from './modules/analytics/analytics.controller.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { DocumentsController } from './modules/documents/documents.controller.js';
import { DocumentsService } from './modules/documents/documents.service.js';
import { RealtimeGateway } from './modules/realtime/realtime.gateway.js';
import { RetrievalController } from './modules/retrieval/retrieval.controller.js';
import { IngestionProcessor } from './modules/ingestion/ingestion.processor.js';
import { MaintenanceProcessor } from './modules/scoring/maintenance.processor.js';
import { ScoringProcessor } from './modules/scoring/scoring.processor.js';
import { InterviewContextService } from './modules/sessions/interview-context.service.js';
import { InternalSessionsController } from './modules/sessions/internal-sessions.controller.js';
import { SessionsController } from './modules/sessions/sessions.controller.js';
import { TargetsController } from './modules/targets/targets.controller.js';
import { UsersController } from './modules/users/users.controller.js';
import { UsersService } from './modules/users/users.service.js';

/** HTTP + WebSocket surface: the only way the browser and the agent reach the data. */
@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerStorageModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
        storage,
      }),
    }),
  ],
  controllers: [
    AuthController,
    UsersController,
    TargetsController,
    DocumentsController,
    SessionsController,
    InternalSessionsController,
    AgentEventsController,
    RetrievalController,
    AnalyticsController,
  ],
  providers: [
    AuthService,
    UsersService,
    DocumentsService,
    AgentEventsService,
    AnalyticsService,
    InterviewContextService,
    RealtimeGateway,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class ApiModule {}

/** BullMQ consumers: ingestion, scoring and maintenance. Scales independently of the API. */
@Module({
  imports: [CoreModule],
  providers: [IngestionProcessor, ScoringProcessor, MaintenanceProcessor],
})
export class WorkerModule {}

/** Both roles in one process, for local development. */
@Module({
  imports: [ApiModule, WorkerModule],
})
export class AllInOneModule {}
