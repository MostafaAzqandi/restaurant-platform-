import pino from "pino";
import "../config/load-env.js";

/**
 * Structured JSON logger (decision 014).
 *
 * This module is deliberately independent of `config/env.ts`: the environment
 * check imports this logger to report failures, so the dependency only points
 * one way (config/env.ts -> lib/logger.ts, never the reverse). Because of that
 * it reads the raw values it needs from `process.env` instead of the validated
 * config, using the same defaults as the Zod schema. `.env` is loaded first by
 * `config/load-env.ts`, which both modules import.
 *
 * In development the output is pretty-printed for humans; every other
 * environment writes one JSON object per line so logs can be collected and
 * searched later (see the monitoring checklist in docs/deployment.md).
 *
 * Step 3 passes this instance to Fastify (`loggerInstance`), so HTTP requests
 * and application code share one logger with the same level and format.
 * Modules should use `logger.child({ shopId })` rather than logging the shop id
 * by hand.
 */

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace"];

// pino throws on an unknown level, which would hide the real problem (the
// Zod check in config/env.ts reports a bad LOG_LEVEL with a clear message).
const requestedLevel = process.env.LOG_LEVEL ?? "info";
const level = LOG_LEVELS.includes(requestedLevel) ? requestedLevel : "info";

const isDevelopment = (process.env.NODE_ENV ?? "development") === "development";

export const logger = pino({
  level,
  ...(isDevelopment && {
    transport: {
      target: "pino-pretty",
      options: {
        colorize: true,
        translateTime: "SYS:HH:MM:ss",
        ignore: "pid,hostname",
      },
    },
  }),
});
