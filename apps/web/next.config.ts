import { join } from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // Standalone output for a small Docker image; trace files from the monorepo root.
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../..'),
  reactStrictMode: true,
  poweredByHeader: false,
};

export default config;
