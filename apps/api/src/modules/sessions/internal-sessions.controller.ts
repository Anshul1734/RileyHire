import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  NextQuestionRequestSchema,
  PutStateRequestSchema,
  type InterviewState,
  type NextQuestionResponse,
  type SessionContext,
} from '@vic/contracts';
import { Internal } from '../../common/auth/public.decorator.js';
import { InterviewContextService } from './interview-context.service.js';
import { InterviewStateService } from './interview-state.service.js';
import { SessionsService } from './sessions.service.js';

const IdSchema = z.string().min(1).max(64);

/** Agent-only routes (service token). The agent holds no database credentials; this is its view of the data. */
@Internal()
@SkipThrottle()
@Controller('internal')
export class InternalSessionsController {
  constructor(
    private readonly context: InterviewContextService,
    private readonly state: InterviewStateService,
    private readonly sessions: SessionsService,
  ) {}

  @Get('sessions/:id/context')
  getContext(@Param('id', { schema: IdSchema }) id: string): Promise<SessionContext> {
    return this.context.context(id);
  }

  @Put('sessions/:id/state')
  async putState(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: PutStateRequestSchema }) body: z.output<typeof PutStateRequestSchema>,
  ): Promise<InterviewState> {
    await this.sessions.requireLiveSession(id);
    return this.state.put(id, body.state);
  }

  /** The next_question tool: an unused bank question for this role and interview type (rubric withheld). */
  @Post('next-question')
  @HttpCode(200)
  nextQuestion(
    @Body({ schema: NextQuestionRequestSchema }) body: z.output<typeof NextQuestionRequestSchema>,
  ): Promise<NextQuestionResponse> {
    return this.context.nextQuestion(body.sessionId, body.topic);
  }
}
