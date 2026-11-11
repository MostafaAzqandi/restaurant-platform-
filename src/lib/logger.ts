import pino from "pino";
import { env } from "../config/env.js";

/**
 * Structured JSON logger (decision 014).
 *
 * In development the output is pretty-printed for humans; in every other
 * environment it stays as one JSON object per line so it can be collected and
 * searched later (see the monitoring checklist in docs/deployment.md).
 *
 * Step 3 passes this instance to Fastify (`loggerInstance`), so HTTP requests
 * and application code share one logger with the same level and format. Modules
 * should use `logger.child({ shopId })` rather than logging the shop id by hand.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  ...(env.NODE_ENV === "development" && {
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
