import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CreateEvalRunSchema,
  DateRangeQuerySchema,
  LatencyQuerySchema,
  UpdateEvalRunSchema,
  type LatencyResponse,
  type RetrievalStats,
  type TrendsResponse,
} from '@vic/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { CurrentUser, type AuthUser } from '../../common/auth/auth-user.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { AnalyticsService } from './analytics.service.js';

const IdSchema = z.string().min(1).max(64);

@Controller()
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('analytics/trends')
  trends(
    @CurrentUser() user: AuthUser,
    @Query({ schema: DateRangeQuerySchema }) q: z.output<typeof DateRangeQuerySchema>,
  ): Promise<TrendsResponse> {
    return this.analytics.trends(user.id, q);
  }

  @Get('analytics/latency')
  latency(
    @CurrentUser() user: AuthUser,
    @Query({ schema: LatencyQuerySchema }) q: z.output<typeof LatencyQuerySchema>,
  ): Promise<LatencyResponse> {
    return this.analytics.latency(user.id, q);
  }

  @Get('analytics/summary')
  summary(@CurrentUser() user: AuthUser) {
    return this.analytics.summary(user.id);
  }

  @Get('analytics/retrieval')
  retrieval(@CurrentUser() user: AuthUser): Promise<RetrievalStats> {
    return this.analytics.retrieval(user.id);
  }

  // Evaluation runs: the harness tags sessions with a run id and posts computed results back.

  @Post('eval-runs')
  async createRun(
    @CurrentUser() user: AuthUser,
    @Body({ schema: CreateEvalRunSchema }) body: z.output<typeof CreateEvalRunSchema>,
  ) {
    return this.prisma.evalRun.create({
      data: {
        userId: user.id,
        kind: body.kind,
        label: body.label,
        pipeline: body.pipeline,
        config: body.config as Prisma.InputJsonValue,
        results: body.results as Prisma.InputJsonValue | undefined,
      },
    });
  }

  @Patch('eval-runs/:id')
  async updateRun(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: UpdateEvalRunSchema }) body: z.output<typeof UpdateEvalRunSchema>,
  ) {
    const res = await this.prisma.evalRun.updateMany({
      where: { id, userId: user.id },
      data: { results: body.results as Prisma.InputJsonValue },
    });
    if (res.count === 0) throw new NotFoundException('Eval run not found');
    return this.prisma.evalRun.findUniqueOrThrow({ where: { id } });
  }

  @Get('eval-runs')
  listRuns(@CurrentUser() user: AuthUser) {
    return this.prisma.evalRun.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { _count: { select: { sessions: true } } },
    });
  }
}
