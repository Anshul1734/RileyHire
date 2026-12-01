import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { z } from 'zod';
import { AgentEventBatchSchema, type AgentEventBatchResult } from '@vic/contracts';
import { Internal } from '../../common/auth/public.decorator.js';
import { AgentEventsService } from './agent-events.service.js';

@Internal()
@SkipThrottle()
@Controller('internal/events')
export class AgentEventsController {
  constructor(private readonly events: AgentEventsService) {}

  /** Batched so the agent can flush events it buffered while the API was unreachable. */
  @Post()
  @HttpCode(200)
  ingest(@Body({ schema: AgentEventBatchSchema }) body: z.output<typeof AgentEventBatchSchema>): Promise<AgentEventBatchResult> {
    return this.events.ingest(body.events);
  }
}
