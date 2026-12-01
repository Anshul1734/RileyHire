import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { inject } from 'vitest';

export const AGENT_TOKEN = 'integration-agent-token-0123456789';

export interface TestApp {
  app: INestApplication;
  http: ReturnType<typeof request>;
  baseUrl: string;
  close(): Promise<void>;
}

/** Boots the full app (API + workers) in-process against the real services from global setup. */
export async function startApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  Object.assign(process.env, inject('env'), {
    NODE_ENV: 'test',
    APP_ROLE: 'all',
    LOG_LEVEL: 'warn',
    JWT_ACCESS_SECRET: 'integration-secret-integration-secret-0123',
    AGENT_SERVICE_TOKEN: AGENT_TOKEN,
    LLM_PROVIDER: 'fake',
    EMBEDDING_PROVIDER: 'hash',
    RETRIEVAL_TIMEOUT_MS: '5000',
    UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'vic-it-')),
    QUESTION_BANK_PATH: resolve(import.meta.dirname, '../../../data/question_bank/questions.jsonl'),
    LIVEKIT_URL: 'http://127.0.0.1:1', // no LiveKit server in tests: closing rooms fails quietly
    AUTH_RATE_LIMIT: '1000',
    ...overrides,
  });
  const { AllInOneModule } = await import('../src/app.module.js');
  const { configureHttpApp } = await import('../src/bootstrap.js');
  const { loadEnv } = await import('../src/config/env.js');

  const moduleRef = await Test.createTestingModule({ imports: [AllInOneModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureHttpApp(app, loadEnv());
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as { port: number };
  return {
    app,
    http: request(app.getHttpServer()),
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => app.close(),
  };
}

let counter = 0;

export async function registerUser(t: TestApp, label = 'user') {
  const email = `${label}-${Date.now()}-${counter++}@example.com`;
  const res = await t.http.post('/auth/register').send({ email, password: 'correct horse battery' }).expect(201);
  const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('vic_refresh='));
  return {
    email,
    token: res.body.accessToken as string,
    userId: res.body.user.id as string,
    cookie: cookie?.split(';')[0] ?? '',
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

export async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 20_000, everyMs = 200): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

export const agentAuth = { Authorization: `Bearer ${AGENT_TOKEN}` };
