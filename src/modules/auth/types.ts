import type { UserRole } from "../../generated/prisma/client.js";

/**
 * JWT payload (decision 010): the token itself carries the user id, the shop
 * id, and the role, so tenant scoping and role checks run without a database
 * lookup. Registered with @fastify/jwt below so `request.user` is typed.
 *
 * Consequence (decision 010): a token cannot be revoked before it expires;
 * rotating JWT_SECRET logs everyone out.
 */
export interface AuthUser {
  /** user id — `sub` is the JWT convention for the subject. */
  sub: string;
  shopId: string;
  role: UserRole;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}
