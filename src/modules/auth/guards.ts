import type { FastifyReply, FastifyRequest, onRequestHookHandler } from "fastify";
import type { UserRole } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";

/**
 * Route guards. Use as `onRequest`:
 *
 *   app.get("/things", { onRequest: [requireAuth] }, ...)
 *   app.post("/things", { onRequest: [requireAuth, requireRole("owner")] }, ...)
 *
 * `onRequest` (not `preHandler`) so authentication runs before the body is
 * parsed and validated: an anonymous request always gets 401, never a 400
 * that describes the schema of an endpoint it is not allowed to call.
 *
 * `requireRole` implies `requireAuth` — a missing/expired token fails with
 * 401 UNAUTHORIZED before the role is ever read, so a cashier probing an
 * owner-only route gets 403 only when actually logged in (no role leakage
 * to anonymous callers).
 */
export const requireAuth: onRequestHookHandler = async (request: FastifyRequest) => {
  try {
    await request.jwtVerify();
  } catch {
    throw new AppError("UNAUTHORIZED", "Missing or invalid token", 401);
  }
};

/**
 * Role check factory. Returns an `onRequest` hook that must be preceded by
 * `requireAuth` in the same array (it reads `request.user`, which only
 * `jwtVerify` populates).
 */
export function requireRole(...roles: UserRole[]): onRequestHookHandler {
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
