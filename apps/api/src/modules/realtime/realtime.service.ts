import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { RealtimeEvent } from '@vic/contracts';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys } from '../../common/redis/keys.js';

/**
 * Publishes session events (captions, turns, status) to Redis pub/sub. Every API
 * replica's gateway relays them to the browsers in that session's socket room,
 * so publishers (API or worker) never need to know where a browser is connected.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async publish(sessionId: string, event: RealtimeEvent): Promise<void> {
    try {
      await this.redis.publish(keys.eventsChannel(sessionId), JSON.stringify(event));
    } catch (err) {
      // Live captions are best effort; the transcript is persisted separately.
      this.logger.warn(`publish failed for ${sessionId}: ${(err as Error).message}`);
    }
  }
}
