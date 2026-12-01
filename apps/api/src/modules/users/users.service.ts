import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { User } from '@vic/contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { FileStorageService } from '../../common/storage/file-storage.service.js';
import { toUserDto } from '../auth/auth.service.js';
import { QdrantService } from '../vector/qdrant.service.js';
import { InterviewStateService } from '../sessions/interview-state.service.js';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly qdrant: QdrantService,
    private readonly state: InterviewStateService,
  ) {}

  async me(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    return toUserDto(user);
  }

  async update(userId: string, data: { retainAudio?: boolean }): Promise<User> {
    return toUserDto(await this.prisma.user.update({ where: { id: userId }, data }));
  }

  /**
   * Delete-my-data: vectors first (they are keyed by userId and would otherwise
   * be orphaned), then uploaded files, live session state, and finally the user
   * row, which cascades to documents, sessions, turns, metrics and scorecards.
   */
  async deleteAll(userId: string): Promise<void> {
    const sessions = await this.prisma.interviewSession.findMany({ where: { userId }, select: { id: true } });
    const byUser = { must: [{ key: 'userId', match: { value: userId } }] };
    await this.qdrant.deleteByFilter('user_context', byUser);
    await this.qdrant.deleteByFilter('session_memory', byUser);
    await this.storage.deleteUser(userId);
    await Promise.all(sessions.map((s) => this.state.clear(s.id)));
    await this.prisma.user.delete({ where: { id: userId } });
    this.logger.log({ sessions: sessions.length }, 'user data deleted');
  }
}
