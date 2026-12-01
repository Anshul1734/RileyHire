import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Env } from './config/env.js';

/** HTTP middleware shared by main.ts and the integration tests, so tests exercise the real setup. */
export function configureHttpApp(app: INestApplication, env: Env): void {
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: env.CORS_ORIGIN.split(','), credentials: true });
  // Every body, query and param with a zod schema is validated (and transformed) by this pipe.
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
}
