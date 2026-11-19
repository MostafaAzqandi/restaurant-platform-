import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";

/**
 * Category endpoints (docs/api.md, "Menu (admin)").
 *
 * Two real shops are created per run and deleted in `afterAll`: tenant
 * isolation is proved against the actual database, not a mocked repository.
 * The tokens are signed by the app itself, so the role and shop claims are
 * exactly what a login would issue.
 *
 * Fixture rows are created in `beforeAll`, so read-only tests are declared
 * first and never see data the write tests add.
 */

let app: Awaited<ReturnType<typeof buildApp>>;

let shopAId: string;
let shopBId: string;

/** Three categories of shop A: two visible, one hidden (isActive false). */
let appetizersId: string;
let mainsId: string;
let drinksId: string;
/** A category of shop B — shop A must neither read nor change it. */
let foreignCategoryId: string;

let ownerToken: string;
let cashierToken: string;

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function sign(shopId: string, role: "owner" | "cashier"): Promise<string> {
  return app.jwt.sign({ sub: randomUUID(), shopId, role }, { expiresIn: "1h" });
}

beforeAll(async () => {
  app = buildApp();
  await app.ready();

  const suffix = randomUUID().slice(0, 8);
  const shopA = await prisma.shop.create({
    data: {
      name: "Category Test A",
      slug: `cat-test-a-${suffix}`,
      currency: "toman",
      settings: {},
    },
  });
  const shopB = await prisma.shop.create({
    data: { name: "Category Test B", slug: `cat-test-b-${suffix}`, currency: "rial", settings: {} },
  });
  shopAId = shopA.id;
  shopBId = shopB.id;

  const [appetizers, mains, drinks, foreign] = await Promise.all([
    prisma.category.create({ data: { shopId: shopAId, name: "Appetizers", sortOrder: 1 } }),
    prisma.category.create({ data: { shopId: shopAId, name: "Mains", sortOrder: 2 } }),
    prisma.category.create({
      data: { shopId: shopAId, name: "Drinks", sortOrder: 3, isActive: false },
    }),
    prisma.category.create({ data: { shopId: shopBId, name: "Only in shop B", sortOrder: 5 } }),
  ]);
  appetizersId = appetizers.id;
  mainsId = mains.id;
  drinksId = drinks.id;
  foreignCategoryId = foreign.id;

  ownerToken = await sign(shopAId, "owner");
  cashierToken = await sign(shopAId, "cashier");
});

afterAll(async () => {
  // Categories go with their shop (onDelete: Cascade), so one delete cleans
  // every fixture row this file created.
  await prisma.shop.deleteMany({ where: { id: { in: [shopAId, shopBId] } } });
  await app.close();
});

describe("GET /api/v1/categories", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/categories" });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "Missing or invalid token" },
    });
  });

  it("rejects an invalid token", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/categories",
      headers: auth("not-a-real-token"),
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("lets a cashier read the shop's categories", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/categories",
      headers: auth(cashierToken),
    });

    expect(res.statusCode).toBe(200);
    const categories = res.json() as Array<{ id: string; name: string }>;
    expect(categories.map((c) => c.name)).toEqual(["Appetizers", "Mains", "Drinks"]);
  });

  it("includes hidden categories so an owner can bring them back", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/categories",
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(200);
    const categories = res.json() as Array<{ id: string; isActive: boolean }>;
    expect(categories.find((c) => c.id === drinksId)?.isActive).toBe(false);
  });

  it("never returns another shop's categories", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/categories",
      headers: auth(ownerToken),
    });

    const ids = (res.json() as Array<{ id: string }>).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([appetizersId, mainsId, drinksId]));
    expect(ids).not.toContain(foreignCategoryId);
  });
});

describe("POST /api/v1/categories", () => {
  it("forbids a cashier from creating one", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers: auth(cashierToken),
      payload: { name: "Nope" },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: { code: "FORBIDDEN", message: "Requires role: owner" },
    });
  });

  it("creates an active category appended to the end", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers: auth(ownerToken),
      payload: { name: "  Desserts  " },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.name).toBe("Desserts"); // trimmed
    expect(body.isActive).toBe(true);
    expect(body.sortOrder).toBe(4); // highest fixture sortOrder is 3
    expect(body.id).toEqual(expect.any(String));
    expect(body.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(body.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("keeps an explicit sortOrder", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers: auth(ownerToken),
      payload: { name: "Specials", sortOrder: 0 },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().sortOrder).toBe(0);
  });

  it("rejects an empty name", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers: auth(ownerToken),
      payload: { name: "   " },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a missing name", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers: auth(ownerToken),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("PATCH /api/v1/categories/:id", () => {
  it("forbids a cashier from editing", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/categories/${appetizersId}`,
      headers: auth(cashierToken),
      payload: { name: "Renamed" },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("FORBIDDEN");
  });

  it("renames and hides a category", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/categories/${mainsId}`,
      headers: auth(ownerToken),
      payload: { name: "Main courses", isActive: false },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: mainsId, name: "Main courses", isActive: false });

    const row = await prisma.category.findUniqueOrThrow({ where: { id: mainsId } });
    expect(row.name).toBe("Main courses");
    expect(row.isActive).toBe(false);
    expect(row.shopId).toBe(shopAId);
  });

  it("returns 404 for another shop's category and changes nothing", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/categories/${foreignCategoryId}`,
      headers: auth(ownerToken),
      payload: { name: "Hacked" },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "CATEGORY_NOT_FOUND", message: "Category not found" },
    });

    const row = await prisma.category.findUniqueOrThrow({ where: { id: foreignCategoryId } });
    expect(row.name).toBe("Only in shop B");
    expect(row.shopId).toBe(shopBId);
  });

  it("returns 404 for an unknown id in the shop", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/categories/${randomUUID()}`,
      headers: auth(ownerToken),
      payload: { name: "Ghost" },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("CATEGORY_NOT_FOUND");
  });

  it("rejects an empty patch body", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/categories/${appetizersId}`,
      headers: auth(ownerToken),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a blank name", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/categories/${appetizersId}`,
      headers: auth(ownerToken),
      payload: { name: " " },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});
