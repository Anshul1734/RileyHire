import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7 reads the connection string from here rather than from schema.prisma.
// A placeholder keeps `prisma generate` working in CI steps that have no database.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // The seed uses Nest DI, so it runs from the compiled CLI (npm run build first).
    seed: 'node dist/cli/main.js seed',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgresql://placeholder:placeholder@localhost:5432/placeholder',
    // Only needed by `npm run db:check` (diffs the migrations directory against the schema in CI).
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
