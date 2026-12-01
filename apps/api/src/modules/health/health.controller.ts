import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { Public } from '../../common/auth/public.decorator.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { REDIS } from '../../common/redis/redis.module.js';
import { QdrantService } from '../vector/qdrant.service.js';

const CHECK_TIMEOUT_MS = 2_000;

async function check(fn: () => Promise<unknown>): Promise<{ ok: boolean; ms: number; error?: string }> {
  const started = performance.now();
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS)),
    ]);
    return { ok: true, ms: Math.round(performance.now() - started) };
  } catch (err) {
    return { ok: false, ms: Math.round(performance.now() - started), error: (err as Error).message };
  }
}

@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qdrant: QdrantService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Liveness: the process is up. Never touches dependencies, so a DB outage does not restart pods. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: Postgres, Redis and Qdrant all answer. */
  @Get('ready')
  async ready() {
    const [postgres, redis, qdrant] = await Promise.all([
      check(() => this.prisma.$queryRaw`SELECT 1`),
      check(() => this.redis.ping()),
      check(() => this.qdrant.healthy()),
    ]);
    const body = { status: postgres.ok && redis.ok && qdrant.ok ? 'ok' : 'degraded', checks: { postgres, redis, qdrant } };
    if (body.status !== 'ok') throw new ServiceUnavailableException(body);
    return body;
  }
}
