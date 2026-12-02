import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // Database suites share one database (and one migrates down and up again), so they must
    // not run concurrently. Without TEST_DATABASE_URL they are skipped and files run in parallel.
    // eslint-disable-next-line no-restricted-properties -- test-runner config, not app config
    fileParallelism: !process.env.TEST_DATABASE_URL,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/server.ts', 'src/database/cli/**', 'src/types/**'],
      reporter: ['text', 'html'],
    },
  },
});
