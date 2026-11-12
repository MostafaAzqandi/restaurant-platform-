import { config } from "dotenv";

/**
 * Loads `.env` into `process.env` exactly once, before anything reads it.
 *
 * This lives in its own module because the order matters: `lib/logger.ts`
 * reads `LOG_LEVEL` and `NODE_ENV` while the logger is being created, and
 * `config/env.ts` validates everything else right after that. Importing this
 * module is idempotent — `dotenv` never overrides variables that are already
 * set — and `quiet` keeps its "injected env" message out of the application
 * logs, which would otherwise break the one-JSON-object-per-line format.
 */
config({ quiet: true });
