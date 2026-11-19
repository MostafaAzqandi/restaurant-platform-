import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";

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
 * Signs a token exactly the way login would, without needing a user row:
 * the routes under test only read `shopId` and `role` from the verified JWT.
 */
export async function signToken(
  app: TestApp,
  shopId: string,
  role: "owner" | "cashier",
): Promise<string> {
  return app.jwt.sign({ sub: randomUUID(), shopId, role }, { expiresIn: "1h" });
}

/** A throwaway shop; `prefix` becomes its name and the base of its slug. */
export async function createShop(prefix: string, currency: "rial" | "toman" = "toman") {
  const suffix = randomUUID().slice(0, 8);
  const slug = `${prefix}-${suffix}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  return prisma.shop.create({
    data: { name: prefix, slug, currency, settings: {} },
  });
}

/** Deletes test shops and everything hanging off them (cascade). */
export async function deleteShops(ids: string[]): Promise<void> {
  await prisma.shop.deleteMany({ where: { id: { in: ids } } });
}
