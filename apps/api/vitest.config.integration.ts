import { defineConfig } from 'vitest/config';

// Integration tests start real Postgres, Redis and Qdrant with Testcontainers
// (or use INTEGRATION_* URLs when the services are already running, e.g. in CI).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.int-spec.ts'],
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 240_000,
    fileParallelism: false,
  },
});
