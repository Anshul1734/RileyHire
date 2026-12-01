import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CreateSessionSchema,
  type CreateSessionResponse,
  type SessionDetail,
  type SessionSummary,
} from '@vic/contracts';
import { CurrentUser, type AuthUser } from '../../common/auth/auth-user.js';
import { InterviewContextService } from './interview-context.service.js';
import { SessionsService } from './sessions.service.js';

const IdSchema = z.string().min(1).max(64);
const ListQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

@Controller('sessions')
export class SessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly context: InterviewContextService,
  ) {}

  /** Creates a session and returns a LiveKit join token; the agent is dispatched when the browser joins. */
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: CreateSessionSchema }) body: z.output<typeof CreateSessionSchema>,
  ): Promise<CreateSessionResponse> {
    const res = await this.sessions.create(user, body);
    this.context.prefetch(res.session.id);
    return res;
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: ListQuerySchema }) query: z.output<typeof ListQuerySchema>,
  ): Promise<SessionSummary[]> {
    return this.sessions.list(user.id, query.limit);
  }

  /** Transcript with per-turn timings and retrievals, plus the scorecard once scored. */
  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', { schema: IdSchema }) id: string): Promise<SessionDetail> {
    return this.sessions.detail(user.id, id);
  }

  @Post(':id/join')
  @HttpCode(200)
  rejoin(@CurrentUser() user: AuthUser, @Param('id', { schema: IdSchema }) id: string): Promise<CreateSessionResponse['livekit']> {
    return this.sessions.rejoin(user, id);
  }

  @Post(':id/end')
  @HttpCode(200)
  end(@CurrentUser() user: AuthUser, @Param('id', { schema: IdSchema }) id: string): Promise<SessionSummary> {
    return this.sessions.end(id, 'user_ended', user.id);
  }
}
