import { defineConfig } from "vitest/config";

/**
 * Tests run against the real PostgreSQL database from `.env` (there is no
 * in-memory substitute for tenant scoping — proving that shop A cannot touch
 * shop B's rows is the point). Each test file creates its own shops and
 * deletes them again in `afterAll`.
 *
 * `fileParallelism: false` keeps files in one worker, so two files never
 * create fixtures at the same moment; add a dedicated test database before
 * turning parallelism back on.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    // Startup opens the database pool, and the first request compiles the
    // Zod schemas, so give hooks a little more than the 5s default.
    hookTimeout: 30_000,
    testTimeout: 15_000,
    env: {
      NODE_ENV: "test",
      // Keep pino quiet: the app shares one logger with Fastify.
      LOG_LEVEL: "fatal",
    },
  },
});
