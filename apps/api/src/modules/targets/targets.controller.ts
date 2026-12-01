import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CreateTargetSchema, type Target } from '@vic/contracts';
import { CurrentUser, type AuthUser } from '../../common/auth/auth-user.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';

const IdSchema = z.string().min(1).max(64);

const toTarget = (t: { id: string; role: string; company: string | null; track: Target['track']; interviewType: Target['interviewType']; createdAt: Date }): Target => ({
  id: t.id,
  role: t.role,
  company: t.company,
  track: t.track,
  interviewType: t.interviewType,
  createdAt: t.createdAt.toISOString(),
});

/** Interview targets: the role, company and interview type a user is preparing for. */
@Controller('targets')
export class TargetsController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: CreateTargetSchema }) body: z.output<typeof CreateTargetSchema>,
  ): Promise<Target> {
    return toTarget(await this.prisma.interviewTarget.create({ data: { userId: user.id, ...body } }));
  }

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<Target[]> {
    const rows = await this.prisma.interviewTarget.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
    return rows.map(toTarget);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', { schema: IdSchema }) id: string): Promise<void> {
    const res = await this.prisma.interviewTarget.deleteMany({ where: { id, userId: user.id } });
    if (res.count === 0) throw new NotFoundException('Target not found');
  }
}
