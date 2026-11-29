import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  test: {
    environment: 'node',
    env: {
      // Keep test output readable: the structured logger is exercised directly in
      // tests/logger.test.ts with its own level overrides.
      VEYRA_LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
      // Compress the retry ladder: queue tests assert on dead-letter state and
      // must not wait seconds per attempt (production default is 1000ms).
      QUEUE_RETRY_BASE_MS: '10',
      QUEUE_RETRY_MAX_MS: '60',
    },
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    globals: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Browser and image tests need real native binaries; keep them opt-in so a
    // plain `npm test` stays fast and deterministic in CI without Chromium.
    pool: 'forks',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/lib/**/*.ts'],
      exclude: ['src/lib/supabase/**'],
    },
  },
});
