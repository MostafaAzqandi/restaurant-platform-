import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/modules/auth/password.js";
import type { Prisma } from "../src/generated/prisma/client.js";

/**
 * Shared fixtures for the integration tests.
 *
 * Tests call the real app with `app.inject()` and write to the database in
 * `.env`: tenant isolation is only worth proving against real rows. Every
 * shop a test creates is deleted again in its `afterAll`, and the cascade
 * takes categories and menu items with it.
 */

export type TestApp = Awaited<ReturnType<typeof buildApp>>;

/** Builds the app once and waits for its plugins (JWT, routes) to load. */
export async function startApp(): Promise<TestApp> {
  const app = buildApp();
  await app.ready();
  return app;
}

export function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

/**
 * Signs a token exactly the way login would: by default the subject is a
 * random id, but pass a real user id when the route stores it (orders keep
 * `created_by`, which has a foreign key to `users`).
 */
export async function signToken(
  app: TestApp,
  shopId: string,
  role: "owner" | "cashier",
  sub: string = randomUUID(),
): Promise<string> {
  return app.jwt.sign({ sub, shopId, role }, { expiresIn: "1h" });
}

/**
 * A real user row, for routes that write the user id into a table with a
 * foreign key to `users`, and for login tests. Pass `password` to store a
 * real scrypt hash (decision 015) so `POST /auth/login` accepts it; without
 * one the row is unusable for login but fine as a token subject. The phone
 * comes back because it is the login identifier.
 */
export async function createUser(
  shopId: string,
  role: "owner" | "cashier",
  name: string,
  password?: string,
): Promise<{ id: string; shopId: string; phone: string; role: "owner" | "cashier" }> {
  const phone = `09${randomUUID().replace(/-/g, "").slice(0, 9)}`;
  return prisma.user.create({
    data: {
      shopId,
      name,
      phone,
      passwordHash: password !== undefined ? await hashPassword(password) : "test-only-hash",
      role,
    },
  });
}

/** A throwaway shop; `prefix` becomes its name and the base of its slug. */
export async function createShop(
  prefix: string,
  currency: "rial" | "toman" = "toman",
  settings: Prisma.InputJsonObject = {},
) {
  const suffix = randomUUID().slice(0, 8);
  const slug = `${prefix}-${suffix}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  return prisma.shop.create({
    data: { name: prefix, slug, currency, settings },
  });
}

/** Deletes test shops and everything hanging off them (cascade). */
export async function deleteShops(ids: string[]): Promise<void> {
  await prisma.shop.deleteMany({ where: { id: { in: ids } } });
}
