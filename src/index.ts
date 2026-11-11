import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";

logger.info({ environment: env.NODE_ENV, port: env.PORT }, "environment loaded, logger ready");
