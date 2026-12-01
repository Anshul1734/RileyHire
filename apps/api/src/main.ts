import 'reflect-metadata';
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AllInOneModule, ApiModule, WorkerModule } from './app.module.js';
import { configureHttpApp } from './bootstrap.js';
import { loadEnv } from './config/env.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const module = env.APP_ROLE === 'api' ? ApiModule : env.APP_ROLE === 'worker' ? WorkerModule : AllInOneModule;
  const app: INestApplication = await NestFactory.create(module, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  if (env.APP_ROLE === 'worker') {
    // Workers expose only /health and /metrics.
    app.enableShutdownHooks();
    await app.listen(env.WORKER_PORT, '0.0.0.0');
    return;
  }

  configureHttpApp(app, env);
  await app.listen(env.PORT, '0.0.0.0');
}

await bootstrap();
