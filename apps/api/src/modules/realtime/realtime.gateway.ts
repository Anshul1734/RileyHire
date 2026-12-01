import { Inject, Logger, OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Redis } from 'ioredis';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { REDIS } from '../../common/redis/redis.module.js';
import { keys } from '../../common/redis/keys.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { AccessTokenPayload } from '../../common/auth/auth.guard.js';

const JoinSchema = z.object({ sessionId: z.string().min(1).max(64) });

const room = (sessionId: string) => `session:${sessionId}`;

/**
 * Live captions and per-turn metrics for the interview page. Sockets
 * authenticate with the user's access token at handshake, and may only join
 * rooms for sessions they own.
 */
@WebSocketGateway({ namespace: '/realtime', cors: { origin: (process.env.CORS_ORIGIN ?? 'http://localhost:3000').split(','), credentials: true } })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name);
  private subscriber: Redis | null = null;

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  afterInit(): void {
    // A dedicated connection: a subscribed ioredis client cannot run other commands.
    this.subscriber = this.redis.duplicate();
    void this.subscriber.psubscribe(keys.eventsPattern());
    this.subscriber.on('pmessage', (_pattern: string, channel: string, message: string) => {
      const sessionId = channel.split(':').pop();
      if (!sessionId) return;
      try {
        this.server.to(room(sessionId)).emit('event', JSON.parse(message));
      } catch (err) {
        this.logger.warn(`bad realtime payload on ${channel}: ${(err as Error).message}`);
      }
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = (client.handshake.auth as { token?: string } | undefined)?.token;
    try {
      if (!token) throw new Error('missing token');
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
      if (payload.typ !== 'access') throw new Error('wrong token type');
      client.data.userId = payload.sub;
    } catch {
      client.emit('error', { message: 'unauthorized' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage('join')
  async join(@ConnectedSocket() client: Socket, @MessageBody() body: unknown): Promise<{ ok: boolean; error?: string }> {
    const parsed = JoinSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: 'invalid payload' };
    const owned = await this.prisma.interviewSession.findFirst({
      where: { id: parsed.data.sessionId, userId: client.data.userId as string },
      select: { id: true },
    });
    if (!owned) return { ok: false, error: 'not found' };
    await client.join(room(parsed.data.sessionId));
    return { ok: true };
  }

  @SubscribeMessage('leave')
  async leave(@ConnectedSocket() client: Socket, @MessageBody() body: unknown): Promise<{ ok: boolean }> {
    const parsed = JoinSchema.safeParse(body);
    if (parsed.success) await client.leave(room(parsed.data.sessionId));
    return { ok: true };
  }

  async onModuleDestroy(): Promise<void> {
    await this.subscriber?.quit().catch(() => undefined);
  }
}
