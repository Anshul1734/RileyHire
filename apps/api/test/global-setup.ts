import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    env: Record<string, string>;
  }
}

const apiDir = resolve(import.meta.dirname, '..');

/**
 * Starts real Postgres, Redis and Qdrant with Testcontainers, or reuses running
 * services when INTEGRATION_DATABASE_URL / INTEGRATION_REDIS_URL /
 * INTEGRATION_QDRANT_URL are set (CI service containers, or a local stack).
 * Either way the suite gets a fresh database migrated with `prisma migrate
 * deploy`, exactly as production is, so a broken migration fails the tests.
 */
export default async function setup(project: TestProject) {
  const cleanups: (() => Promise<unknown>)[] = [];
  let databaseUrl: string;
  let redisUrl: string;
  let qdrantUrl: string;

  if (process.env.INTEGRATION_DATABASE_URL) {
    const admin = new URL(process.env.INTEGRATION_DATABASE_URL);
    const dbName = `vic_it_${Date.now()}`;
    const client = new pg.Client({ connectionString: admin.toString() });
    await client.connect();
    await client.query(`CREATE DATABASE ${dbName}`);
    await client.end();
    const testDb = new URL(admin);
    testDb.pathname = `/${dbName}`;
    databaseUrl = testDb.toString();
    cleanups.push(async () => {
      const c = new pg.Client({ connectionString: admin.toString() });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await c.end();
    });
    redisUrl = process.env.INTEGRATION_REDIS_URL ?? 'redis://127.0.0.1:6379/1';
    qdrantUrl = process.env.INTEGRATION_QDRANT_URL ?? 'http://127.0.0.1:6333';
  } else {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const { RedisContainer } = await import('@testcontainers/redis');
    const { QdrantContainer } = await import('@testcontainers/qdrant');
    const [pgC, redisC, qdrantC] = await Promise.all([
      new PostgreSqlContainer('postgres:17-alpine').start(),
      new RedisContainer('redis:7.4-alpine').start(),
      new QdrantContainer('qdrant/qdrant:v1.20.2').start(),
    ]);
    databaseUrl = pgC.getConnectionUri();
    redisUrl = redisC.getConnectionUrl();
    qdrantUrl = `http://${qdrantC.getHost()}:${qdrantC.getMappedPort(6333)}`;
    cleanups.push(() => Promise.all([pgC.stop(), redisC.stop(), qdrantC.stop()]));
  }

  execSync('npx prisma migrate deploy', {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });

  // Start each run from an empty Redis database (queues, rate limits, caches).
  const { Redis } = await import('ioredis');
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  await redis.quit();

  const prefix = `it${Date.now().toString(36)}_`;
  project.provide('env', {
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    QDRANT_URL: qdrantUrl,
    QDRANT_COLLECTION_PREFIX: prefix,
  });

  return async () => {
    const res = await fetch(`${qdrantUrl}/collections`).then((r) => r.json() as Promise<{ result: { collections: { name: string }[] } }>);
    for (const c of res.result.collections.filter((x) => x.name.startsWith(prefix))) {
      await fetch(`${qdrantUrl}/collections/${c.name}`, { method: 'DELETE' });
    }
    for (const cleanup of cleanups.reverse()) await cleanup();
  };
}
