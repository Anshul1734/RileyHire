import { Body, Controller, HttpCode, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CredentialsSchema, type AuthResponse } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public } from '../../common/auth/public.decorator.js';
import { AuthService, type IssuedTokens } from './auth.service.js';

export const REFRESH_COOKIE = 'vic_refresh';

/** Read per request so operators (and tests) can tune it without a rebuild. */
const authLimit = () => Number(process.env.AUTH_RATE_LIMIT ?? 10);

const RefreshBodySchema = z.object({ refreshToken: z.string().max(200).optional() }).default({});

/** Auth routes are rate limited per client (Redis-backed, so the limit holds across replicas). */
@Public()
@Throttle({ default: { limit: authLimit, ttl: 60_000 } })
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('register')
  async register(
    @Body({ schema: CredentialsSchema }) body: z.output<typeof CredentialsSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respond(res, await this.auth.register(body.email, body.password));
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: CredentialsSchema }) body: z.output<typeof CredentialsSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respond(res, await this.auth.login(body.email, body.password));
  }

  /** Browsers send the httpOnly cookie; non-browser clients (the eval harness) may send the token in the body. */
  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: () => authLimit() * 3, ttl: 60_000 } })
  async refresh(
    @Req() req: Request,
    @Body({ schema: RefreshBodySchema }) body: z.output<typeof RefreshBodySchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse & { refreshToken?: string }> {
    const fromCookie = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
    const token = fromCookie ?? body.refreshToken;
    if (!token) throw new UnauthorizedException('No refresh token');
    const issued = await this.auth.refresh(token);
    const response = this.respond(res, issued);
    return fromCookie ? response : { ...response, refreshToken: issued.refreshToken };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout((req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: this.env.REFRESH_COOKIE_PATH });
  }

  private respond(res: Response, issued: IssuedTokens): AuthResponse {
    res.cookie(REFRESH_COOKIE, issued.refreshToken, {
      httpOnly: true,
      secure: this.env.COOKIE_SECURE,
      sameSite: 'lax',
      path: this.env.REFRESH_COOKIE_PATH,
      expires: issued.refreshExpiresAt,
    });
    return issued.response;
  }
}
