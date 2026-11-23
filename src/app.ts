import Fastify, { type FastifyError } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import fastifyJwt from "@fastify/jwt";
import { logger } from "./lib/logger.js";
import { env } from "./config/env.js";
import { AppError, codeForStatus } from "./lib/errors.js";
import { authRoutes } from "./modules/auth/routes.js";
import { menuRoutes } from "./modules/menu/routes.js";
import { orderRoutes } from "./modules/orders/routes.js";
import { paymentRoutes } from "./modules/payments/routes.js";

/**
 * Builds the Fastify instance without listening, so tests can `app.inject()`
 * against the exact same app the server runs (decision 014: the shared pino
 * instance is passed as `loggerInstance`, so HTTP logs and application logs
 * are one stream).
 *
 * Every response body uses the one error shape from docs/api.md:
 *   { "error": { "code": "...", "message": "..." } }
 *
 * The return type is inferred: passing our pino instance as `loggerInstance`
 * narrows the logger generic below the `FastifyInstance` default.
 */
export function buildApp() {
  const app = Fastify({
    loggerInstance: logger,
  });

  // Zod schemas validate requests and serialize responses; the same schemas
  // feed the OpenAPI spec below (decision 008: the spec is the contract).
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  void app.register(fastifySwagger, {
    openapi: {
      info: {
        title: "restaurant-platform API",
        description:
          "Multi-tenant restaurant platform. Authenticate via POST /auth/login and send the token as `Authorization: Bearer <token>`.",
        version: "1.0.0",
      },
    },
    transform: jsonSchemaTransform,
  });

  // Interactive docs at /docs — the spec above rendered as Swagger UI, so
  // every endpoint (including error shapes) can be tried out in the browser.
  void app.register(fastifySwaggerUi, {
    routePrefix: "/docs",
    uiConfig: { docExpansion: "list", deepLinking: true },
  });

  app.setErrorHandler((error: FastifyError | AppError | Error, request, reply) => {
    if (error instanceof AppError) {
      reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
      return;
    }

    // Request body/params/query failed a Zod schema.
    if (hasZodFastifySchemaValidationErrors(error)) {
      const first = error.validation[0];
      const message = first
        ? `${first.instancePath || "request"}: ${first.message}`
        : "Invalid request";
      reply.code(400).send({ error: { code: "VALIDATION_ERROR", message } });
      return;
    }

    // A response did not match its own schema — a bug in the handler, not the
    // client's fault. Log it fully and return a generic 500.
    if (isResponseSerializationError(error)) {
      request.log.error({ err: error }, "response serialization failed");
      reply.code(500).send({ error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
      return;
    }

    const status =
      "statusCode" in error &&
      typeof error.statusCode === "number" &&
      error.statusCode >= 400 &&
      error.statusCode < 500
        ? error.statusCode
        : 500;
    if (status >= 500) {
      request.log.error({ err: error }, "unhandled error");
      reply.code(500).send({ error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
      return;
    }
    reply.code(status).send({ error: { code: codeForStatus(status), message: error.message } });
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: { code: "NOT_FOUND", message: `Route ${request.method} ${request.url} not found` },
    });
  });

  // JWT verification for every protected route (decision 010). Registered
  // last so the error handler above is already in place when routes load.
  void app.register(fastifyJwt, { secret: env.JWT_SECRET });
  void app.register(authRoutes, { prefix: "/api/v1" });
  void app.register(menuRoutes, { prefix: "/api/v1" });
  void app.register(orderRoutes, { prefix: "/api/v1" });
  void app.register(paymentRoutes, { prefix: "/api/v1" });

  return app;
}
