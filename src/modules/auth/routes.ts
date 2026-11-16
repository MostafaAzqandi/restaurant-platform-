import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../lib/errors.js";
import { env } from "../../config/env.js";
import { normalizePhone, verifyPassword } from "./password.js";
import { requireAuth } from "./guards.js";

/**
 * Auth endpoints (docs/api.md):
 *   POST /auth/login — public, phone + password -> token
 *   GET  /auth/me    — any logged-in role, current user and shop
 *
 * The shop is never taken from the request body: login reads it from the
 * user row, and the JWT carries it from then on (tenant isolation rule 1).
 */
const loginBody = z.object({
  phone: z.string().min(1).max(32),
  password: z.string().min(1).max(128),
});

const publicUser = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string(),
  role: z.enum(["owner", "cashier"]),
});

const publicShop = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  currency: z.enum(["rial", "toman"]),
});

const loginResponse = z.object({
  token: z.string(),
  user: publicUser,
  shop: publicShop,
});

const meResponse = z.object({
  user: publicUser,
  shop: publicShop,
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // withTypeProvider makes request.body / reply payloads follow the Zod
  // schemas below instead of staying `unknown`.
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.post(
    "/auth/login",
    {
      schema: {
        tags: ["auth"],
        summary: "Log in with phone and password",
        body: loginBody,
        response: { 200: loginResponse },
      },
    },
    async (request, reply) => {
      const phone = normalizePhone(request.body.phone);

      // One message for "no such user" and "wrong password" so the endpoint
      // cannot be used to enumerate registered phone numbers.
      const invalid = new AppError("INVALID_CREDENTIALS", "Invalid phone or password", 401);

      const user = await prisma.user.findUnique({ where: { phone } });
      if (!user || !(await verifyPassword(request.body.password, user.passwordHash))) {
        throw invalid;
      }
      if (!user.isActive) {
        throw new AppError("ACCOUNT_DISABLED", "Account is disabled", 403);
      }

      const token = await app.jwt.sign(
        { sub: user.id, shopId: user.shopId, role: user.role },
        { expiresIn: env.JWT_EXPIRES_IN },
      );

      const shop = await prisma.shop.findUniqueOrThrow({ where: { id: user.shopId } });

      reply.code(200);
      return {
        token,
        user: { id: user.id, name: user.name, phone: user.phone, role: user.role },
        shop: { id: shop.id, name: shop.name, slug: shop.slug, currency: shop.currency },
      };
    },
  );

  typed.get(
    "/auth/me",
    {
      preHandler: [requireAuth],
      schema: {
        tags: ["auth"],
        summary: "Current user and shop",
        response: { 200: meResponse },
      },
    },
    async (request, reply) => {
      // The token says who and which shop; the row says whether the account
      // still exists and is active (a disabled user's token stops working
      // here even before it expires).
      const user = await prisma.user.findUnique({ where: { id: request.user.sub } });
      if (!user || !user.isActive) {
        throw new AppError("UNAUTHORIZED", "Missing or invalid token", 401);
      }

      const shop = await prisma.shop.findUniqueOrThrow({ where: { id: user.shopId } });

      reply.code(200);
      return {
        user: { id: user.id, name: user.name, phone: user.phone, role: user.role },
        shop: { id: shop.id, name: shop.name, slug: shop.slug, currency: shop.currency },
      };
    },
  );
}
