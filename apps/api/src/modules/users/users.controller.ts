import { Body, Controller, Delete, Get, HttpCode, Inject, Patch, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import { UpdateSettingsSchema, type User } from '@vic/contracts';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { CurrentUser, type AuthUser } from '../../common/auth/auth-user.js';
import { REFRESH_COOKIE } from '../auth/auth.controller.js';
import { UsersService } from './users.service.js';

@Controller('users/me')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  me(@CurrentUser() user: AuthUser): Promise<User> {
    return this.users.me(user.id);
  }

  @Patch()
  update(
    @CurrentUser() user: AuthUser,
    @Body({ schema: UpdateSettingsSchema }) body: z.output<typeof UpdateSettingsSchema>,
  ): Promise<User> {
    return this.users.update(user.id, body);
  }

  /** Removes every row and vector belonging to the user. */
  @Delete()
  @HttpCode(204)
  async deleteAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.users.deleteAll(user.id);
    res.clearCookie(REFRESH_COOKIE, { path: this.env.REFRESH_COOKIE_PATH });
  }
}
