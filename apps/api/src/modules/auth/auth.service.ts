import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuthResponse, User } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { AccessTokenPayload } from '../../common/auth/auth.guard.js';

/** argon2id with OWASP-recommended parameters (19 MiB, 2 iterations). */
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export interface IssuedTokens {
  response: AuthResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

@Injectable()
export class AuthService {
  /** Verified against when the email is unknown, so response time does not reveal which emails exist. */
  private readonly dummyHash: Promise<string>;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {
    this.dummyHash = hash('not-a-real-password', ARGON2);
  }

  async register(email: string, password: string): Promise<IssuedTokens> {
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) throw new ConflictException('An account with this email already exists');
    const user = await this.prisma.user.create({
      data: { email, passwordHash: await hash(password, ARGON2) },
    });
    return this.issue(user, randomUUID());
  }

  async login(email: string, password: string): Promise<IssuedTokens> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    const ok = await verify(user?.passwordHash ?? (await this.dummyHash), password).catch(() => false);
    if (!user || !ok) throw new UnauthorizedException('Invalid email or password');
    return this.issue(user, randomUUID());
  }

  /**
   * Rotates a refresh token. Each token is single-use; presenting one that was
   * already rotated means it leaked, so the whole token family is revoked.
   */
  async refresh(token: string): Promise<IssuedTokens> {
    const tokenHash = sha256(token);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!stored) throw new UnauthorizedException('Invalid refresh token');
    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token reuse detected; please sign in again');
    }
    if (stored.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');

    const next = this.newRefreshToken();
    // Revoke-then-create in one transaction; the conditional update makes concurrent rotations lose cleanly.
    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedBy: next.hash },
      });
      if (revoked.count !== 1) throw new UnauthorizedException('Refresh token already used');
      await tx.refreshToken.create({
        data: { userId: stored.userId, familyId: stored.familyId, tokenHash: next.hash, expiresAt: next.expiresAt },
      });
    });
    return { response: await this.accessResponse(stored.user), refreshToken: next.token, refreshExpiresAt: next.expiresAt };
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (stored) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
  }

  private async issue(user: UserRow, familyId: string): Promise<IssuedTokens> {
    const next = this.newRefreshToken();
    await this.prisma.refreshToken.create({
      data: { userId: user.id, familyId, tokenHash: next.hash, expiresAt: next.expiresAt },
    });
    return { response: await this.accessResponse(user), refreshToken: next.token, refreshExpiresAt: next.expiresAt };
  }

  private async accessResponse(user: UserRow): Promise<AuthResponse> {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, typ: 'access' };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.env.JWT_ACCESS_TTL_SEC });
    return { accessToken, expiresIn: this.env.JWT_ACCESS_TTL_SEC, user: toUserDto(user) };
  }

  private newRefreshToken() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: sha256(token), expiresAt: new Date(Date.now() + this.env.REFRESH_TTL_DAYS * 86_400_000) };
  }
}

interface UserRow {
  id: string;
  email: string;
  retainAudio: boolean;
  createdAt: Date;
}

export function toUserDto(u: UserRow): User {
  return { id: u.id, email: u.email, retainAudio: u.retainAudio, createdAt: u.createdAt.toISOString() };
}
