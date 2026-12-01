import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import type { AuthedRequest } from './auth-user.js';
import { IS_INTERNAL, IS_PUBLIC } from './public.decorator.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  typ: 'access';
}

/**
 * One global guard with two modes:
 *  - /internal/* routes (marked @Internal) accept only the agent's service token,
 *    which is separate from user JWTs.
 *  - everything else requires a user access token unless marked @Public.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly serviceTokenDigest: Buffer;

  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @Inject(ENV) env: Env,
  ) {
    this.serviceTokenDigest = digest(env.AGENT_SERVICE_TOKEN);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const bearer = extractBearer(req.headers.authorization);

    if (this.reflector.getAllAndOverride<boolean>(IS_INTERNAL, targets)) {
      // Compare fixed-length digests so timing does not leak the token length or prefix.
      if (!bearer || !timingSafeEqual(digest(bearer), this.serviceTokenDigest)) {
        throw new UnauthorizedException('Invalid service token');
      }
      return true;
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    if (!bearer) throw new UnauthorizedException();
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(bearer);
      if (payload.typ !== 'access') throw new Error('wrong token type');
      req.user = { id: payload.sub, email: payload.email };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}
