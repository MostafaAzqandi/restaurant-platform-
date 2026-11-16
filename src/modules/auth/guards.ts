import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import type { UserRole } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";

/**
 * Route guards. Use as `preHandler`:
 *
 *   app.get("/things", { preHandler: [requireAuth] }, ...)
 *   app.post("/things", { preHandler: [requireAuth, requireRole("owner")] }, ...)
 *
 * `requireRole` implies `requireAuth` — a missing/expired token fails with
 * 401 UNAUTHORIZED before the role is ever read, so a cashier probing an
 * owner-only route gets 403 only when actually logged in (no role leakage
 * to anonymous callers).
 */
export const requireAuth: preHandlerHookHandler = async (request: FastifyRequest) => {
  try {
    await request.jwtVerify();
  } catch {
    throw new AppError("UNAUTHORIZED", "Missing or invalid token", 401);
  }
};

/**
 * Role check factory. Returns a preHandler that must be preceded by
 * `requireAuth` in the same `preHandler` array (it reads `request.user`,
 * which only `jwtVerify` populates).
 */
export function requireRole(...roles: UserRole[]): preHandlerHookHandler {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.user) {
      // requireAuth was not in the chain — fail closed, never open.
      throw new AppError("UNAUTHORIZED", "Missing or invalid token", 401);
    }
    if (!roles.includes(request.user.role)) {
      throw new AppError("FORBIDDEN", `Requires role: ${roles.join(" or ")}`, 403);
    }
  };
}
