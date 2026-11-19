import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma.js";
import { auth, createShop, deleteShops, signToken, startApp, type TestApp } from "./helpers.js";

/**
 * Menu item endpoints (docs/api.md, "Menu (admin)"): roles, tenant scoping,
 * the integer money rule, and category ownership.
 *
 * Same approach as test/categories.test.ts: two real shops, fixture rows made
 * in `beforeAll`, read-only tests declared first so the write tests cannot
 * disturb them.
 */

let app: TestApp;

let shopAId: string;
let shopBId: string;

/** Shop A: Mains (sort 1) and Drinks (sort 2). */
let mainsId: string;
let drinksId: string;
/** Shop A items: two in Mains, one in Drinks. */
let kebabId: string;
let stewId: string;
let teaId: string;

/** Shop B: a category and an item shop A must never see or change. */
let foreignCategoryId: string;
let foreignItemId: string;

let ownerToken: string;
let cashierToken: string;

beforeAll(async () => {
  app = await startApp();

  const shopA = await createShop("Item Test A", "toman");
  const shopB = await createShop("Item Test B", "rial");
  shopAId = shopA.id;
  shopBId = shopB.id;

  const [mains, drinks, foreignCategory] = await Promise.all([
    prisma.category.create({ data: { shopId: shopAId, name: "Mains", sortOrder: 1 } }),
    prisma.category.create({ data: { shopId: shopAId, name: "Drinks", sortOrder: 2 } }),
    prisma.category.create({ data: { shopId: shopB.id, name: "Shop B only", sortOrder: 1 } }),
  ]);
  mainsId = mains.id;
  drinksId = drinks.id;
  foreignCategoryId = foreignCategory.id;

  const [kebab, stew, tea, foreignItem] = await Promise.all([
    prisma.menuItem.create({
      data: {
        shopId: shopAId,
        categoryId: mainsId,
        name: "Kebab",
        description: "with rice",
        price: 100_000,
        sortOrder: 1,
      },
    }),
    // Hidden item: still listed for staff, never for a customer.
    prisma.menuItem.create({
      data: {
        shopId: shopAId,
        categoryId: mainsId,
        name: "Stew",
        price: 90_000,
        sortOrder: 2,
        isAvailable: false,
      },
    }),
    prisma.menuItem.create({
      data: { shopId: shopAId, categoryId: drinksId, name: "Tea", price: 20_000, sortOrder: 1 },
    }),
    prisma.menuItem.create({
      data: {
        shopId: shopB.id,
        categoryId: foreignCategory.id,
        name: "Shop B secret",
        price: 1,
      },
    }),
  ]);
  kebabId = kebab.id;
  stewId = stew.id;
  teaId = tea.id;
  foreignItemId = foreignItem.id;

  ownerToken = await signToken(app, shopAId, "owner");
  cashierToken = await signToken(app, shopAId, "cashier");
});

afterAll(async () => {
  await deleteShops([shopAId, shopBId]);
  await app.close();
});

describe("GET /api/v1/menu-items", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/menu-items" });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("lets a cashier list the shop's items and never another shop's", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/menu-items",
      headers: auth(cashierToken),
    });

    expect(res.statusCode).toBe(200);
    const items = res.json() as Array<{ id: string }>;
    const ids = items.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([kebabId, stewId, teaId]));
    expect(ids).not.toContain(foreignItemId);
  });

  it("orders items by category, then by sortOrder", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
    });

    const names = (res.json() as Array<{ name: string }>).map((item) => item.name);
    expect(names).toEqual(["Kebab", "Stew", "Tea"]); // Mains (1,2) then Drinks (1)
  });

  it("includes unavailable items so an owner can bring them back", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
    });

    const items = res.json() as Array<{ id: string; isAvailable: boolean }>;
    expect(items.find((item) => item.id === stewId)?.isAvailable).toBe(false);
  });

  it("filters by category", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/menu-items?categoryId=${drinksId}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(200);
    const items = res.json() as Array<{ id: string; categoryId: string }>;
    expect(items.map((item) => item.id)).toEqual([teaId]);
    expect(items.every((item) => item.categoryId === drinksId)).toBe(true);
  });

  it("returns 404 when the categoryId belongs to another shop", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/menu-items?categoryId=${foreignCategoryId}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "CATEGORY_NOT_FOUND", message: "Category not found" },
    });
  });

  it("returns 404 for an unknown categoryId", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/menu-items?categoryId=${randomUUID()}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("CATEGORY_NOT_FOUND");
  });
});

describe("POST /api/v1/menu-items", () => {
  it("forbids a cashier from creating an item", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(cashierToken),
      payload: { categoryId: mainsId, name: "Nope", price: 1000 },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: { code: "FORBIDDEN", message: "Requires role: owner" },
    });
  });

  it("creates an available item at the end of its category", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: mainsId, name: "  Dolma  ", price: 150_000 },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      categoryId: mainsId,
      name: "Dolma", // trimmed
      price: 150_000,
      description: null,
      imageUrl: null,
      isAvailable: true,
      sortOrder: 3, // Mains already has sortOrder 1 and 2
    });
    expect(body.id).toEqual(expect.any(String));
    expect(body.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("keeps an explicit sortOrder", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: drinksId, name: "Cola", price: 30_000, sortOrder: 0 },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().sortOrder).toBe(0);
  });

  it("stores the optional fields", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: {
        categoryId: drinksId,
        name: "Doogh",
        price: 50_000,
        description: "Ask the waiter",
        imageUrl: "https://example.com/soup.jpg",
        isAvailable: false,
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      description: "Ask the waiter",
      imageUrl: "https://example.com/soup.jpg",
      isAvailable: false,
    });
  });

  it("refuses a category from another shop and creates nothing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: foreignCategoryId, name: "Ghost", price: 1000 },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("CATEGORY_NOT_FOUND");
    expect(await prisma.menuItem.count({ where: { shopId: shopAId, name: "Ghost" } })).toBe(0);
  });

  it("rejects a negative or fractional price", async () => {
    const negative = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: mainsId, name: "Bad", price: -1 },
    });
    const fractional = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: mainsId, name: "Bad", price: 99.5 },
    });

    expect(negative.statusCode).toBe(400);
    expect(negative.json().error.code).toBe("VALIDATION_ERROR");
    expect(fractional.statusCode).toBe(400);
    expect(fractional.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a missing price", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: mainsId, name: "Free?" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects an imageUrl that is not a URL", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/menu-items",
      headers: auth(ownerToken),
      payload: { categoryId: mainsId, name: "Bad", price: 1, imageUrl: "not a url" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("PATCH /api/v1/menu-items/:id", () => {
  it("forbids a cashier from editing", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(cashierToken),
      payload: { price: 1 },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("FORBIDDEN");
  });

  it("edits name and price and keeps the item in its shop", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(ownerToken),
      payload: { name: "Kebab skewer", price: 120_000 },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: kebabId, name: "Kebab skewer", price: 120_000 });

    const row = await prisma.menuItem.findUniqueOrThrow({ where: { id: kebabId } });
    expect(row.shopId).toBe(shopAId);
    expect(row.price).toBe(120_000);
  });

  it("hides an item without deleting it", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${teaId}`,
      headers: auth(ownerToken),
      payload: { isAvailable: false },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().isAvailable).toBe(false);
    expect(await prisma.menuItem.count({ where: { id: teaId } })).toBe(1);
  });

  it("clears the description when null is sent", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(ownerToken),
      payload: { description: null },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().description).toBeNull();

    const row = await prisma.menuItem.findUniqueOrThrow({ where: { id: kebabId } });
    expect(row.description).toBeNull();
  });

  it("refuses to move an item into another shop's category", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${teaId}`,
      headers: auth(ownerToken),
      payload: { categoryId: foreignCategoryId },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("CATEGORY_NOT_FOUND");

    const row = await prisma.menuItem.findUniqueOrThrow({ where: { id: teaId } });
    expect(row.categoryId).toBe(drinksId);
  });

  it("moves an item between the shop's own categories", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${teaId}`,
      headers: auth(ownerToken),
      payload: { categoryId: mainsId },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().categoryId).toBe(mainsId);
  });

  it("returns 404 for another shop's item and changes nothing", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${foreignItemId}`,
      headers: auth(ownerToken),
      payload: { price: 1, name: "Hacked" },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "MENU_ITEM_NOT_FOUND", message: "Menu item not found" },
    });

    const row = await prisma.menuItem.findUniqueOrThrow({ where: { id: foreignItemId } });
    expect(row.name).toBe("Shop B secret");
    expect(row.price).toBe(1);
  });

  it("returns 404 for an unknown id in the shop", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${randomUUID()}`,
      headers: auth(ownerToken),
      payload: { price: 1 },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("MENU_ITEM_NOT_FOUND");
  });

  it("rejects an empty patch body", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(ownerToken),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a blank name", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(ownerToken),
      payload: { name: " " },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});
