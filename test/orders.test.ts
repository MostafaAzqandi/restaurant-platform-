import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma.js";
import {
  auth,
  createShop,
  createUser,
  deleteShops,
  signToken,
  startApp,
  type TestApp,
} from "./helpers.js";

/**
 * Order endpoints (docs/api.md, "Orders (admin)"): server-side pricing,
 * per-shop numbering, tenant isolation, filters, and status changes.
 *
 * Real user rows exist because orders store `created_by` with a foreign key
 * to `users`. The fixture shop A has a 10% tax setting; shop B has none, so
 * the suite also proves tax comes from the shop's own settings.
 *
 * Read-only tests are declared before the ones that mutate, and ids created
 * along the way are kept for later assertions.
 */

let app: TestApp;

let shopAId: string;
let shopBId: string;

let mainsId: string;
let foreignCategoryId: string;
let kebabId: string;
let teaId: string;
let hiddenItemId: string;
let foreignItemId: string;

/** Fixture order of shop A: created directly, number 1, already completed. */
let fixtureOrderId: string;
/** Created through the API during the POST tests, in order. */
let computedOrderId: string;
let ignoredPriceOrderId: string;
let cashierOrderId: string;
/** Created for shop B in beforeAll — shop A must never see it. */
let foreignOrderId: string;

let ownerToken: string;
let cashierToken: string;
let otherOwnerToken: string;

async function postOrder(token: string, payload: unknown) {
  return app.inject({
    method: "POST",
    url: "/api/v1/orders",
    headers: auth(token),
    payload: payload as object,
  });
}

beforeAll(async () => {
  app = await startApp();

  const shopA = await createShop("Order Test A", "toman", { tax_percent: 10 });
  const shopB = await createShop("Order Test B", "rial");
  shopAId = shopA.id;
  shopBId = shopB.id;

  const ownerA = await createUser(shopAId, "owner", "Owner A");
  const cashierA = await createUser(shopAId, "cashier", "Cashier A");
  const ownerB = await createUser(shopBId, "owner", "Owner B");

  ownerToken = await signToken(app, shopAId, "owner", ownerA.id);
  cashierToken = await signToken(app, shopAId, "cashier", cashierA.id);
  otherOwnerToken = await signToken(app, shopBId, "owner", ownerB.id);

  const [mains, foreignCategory] = await Promise.all([
    prisma.category.create({ data: { shopId: shopAId, name: "Mains", sortOrder: 1 } }),
    prisma.category.create({ data: { shopId: shopBId, name: "Shop B", sortOrder: 1 } }),
  ]);
  mainsId = mains.id;
  foreignCategoryId = foreignCategory.id;

  const [kebab, tea, hidden, foreign] = await Promise.all([
    prisma.menuItem.create({
      data: {
        shopId: shopAId,
        categoryId: mainsId,
        name: "Kebab",
        price: 100_000,
        sortOrder: 1,
      },
    }),
    prisma.menuItem.create({
      data: {
        shopId: shopAId,
        categoryId: mainsId,
        name: "Tea",
        price: 20_000,
        sortOrder: 2,
      },
    }),
    prisma.menuItem.create({
      data: {
        shopId: shopAId,
        categoryId: mainsId,
        name: "Hidden special",
        price: 50_000,
        sortOrder: 3,
        isAvailable: false,
      },
    }),
    prisma.menuItem.create({
      data: { shopId: shopBId, categoryId: foreignCategoryId, name: "Foreign", price: 1_111 },
    }),
  ]);
  kebabId = kebab.id;
  teaId = tea.id;
  hiddenItemId = hidden.id;
  foreignItemId = foreign.id;

  // The fixture order carries a snapshot of the menu as it was: the suite
  // later edits the menu and asserts this row does not move.
  const fixtureOrder = await prisma.order.create({
    data: {
      shopId: shopAId,
      number: 1,
      source: "in_store",
      status: "completed",
      customerName: "Fixture customer",
      note: "seed order",
      subtotal: 100_000,
      tax: 10_000,
      total: 110_000,
      createdBy: ownerA.id,
      items: {
        create: {
          shopId: shopAId,
          menuItemId: kebabId,
          nameSnapshot: "Kebab",
          unitPrice: 100_000,
          quantity: 1,
        },
      },
    },
  });
  fixtureOrderId = fixtureOrder.id;

  // A real order for shop B: shop A's isolation tests need one to look at.
  const foreignOrder = await postOrder(otherOwnerToken, {
    items: [{ menuItemId: foreignItemId, quantity: 2 }],
  });
  expect(foreignOrder.statusCode).toBe(201);
  foreignOrderId = (foreignOrder.json() as { id: string }).id;
});

afterAll(async () => {
  await deleteShops([shopAId, shopBId]);
  await app.close();
});

describe("POST /api/v1/orders", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/orders", payload: {} });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("rejects an empty item list", async () => {
    const res = await postOrder(ownerToken, { items: [] });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a quantity below one", async () => {
    const res = await postOrder(ownerToken, {
      items: [{ menuItemId: kebabId, quantity: 0 }],
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects the same menuItemId twice", async () => {
    const res = await postOrder(ownerToken, {
      items: [
        { menuItemId: kebabId, quantity: 1 },
        { menuItemId: kebabId, quantity: 2 },
      ],
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 404 for an unknown menuItemId and creates nothing", async () => {
    const res = await postOrder(ownerToken, {
      items: [{ menuItemId: randomUUID(), quantity: 1 }],
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "MENU_ITEM_NOT_FOUND", message: "Menu item not found" },
    });
    expect(await prisma.order.count({ where: { shopId: shopAId } })).toBe(1); // fixture only
  });

  it("returns 404 for another shop's menuItemId", async () => {
    const res = await postOrder(ownerToken, {
      items: [{ menuItemId: foreignItemId, quantity: 1 }],
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("MENU_ITEM_NOT_FOUND");
    expect(await prisma.order.count({ where: { shopId: shopAId } })).toBe(1);
  });

  it("refuses a hidden item with 409 and creates nothing", async () => {
    const res = await postOrder(ownerToken, {
      items: [{ menuItemId: hiddenItemId, quantity: 1 }],
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: "ITEM_UNAVAILABLE", message: 'Menu item "Hidden special" is not available' },
    });
    expect(await prisma.order.count({ where: { shopId: shopAId } })).toBe(1);
  });

  it("computes subtotal, tax and total on the server", async () => {
    const res = await postOrder(ownerToken, {
      customerName: "Walk-in",
      customerPhone: "09121112233",
      items: [
        { menuItemId: kebabId, quantity: 2 },
        { menuItemId: teaId, quantity: 1, note: "no sugar" },
      ],
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      number: 2, // fixture took 1
      source: "in_store",
      status: "new",
      paymentStatus: "unpaid",
      customerName: "Walk-in",
      // 2 x 100000 + 1 x 20000 = 220000; 10% tax from shop A's settings
      subtotal: 220_000,
      tax: 22_000,
      total: 242_000,
      createdBy: expect.any(String) as string,
    });
    expect(body.items).toHaveLength(2);
    expect(body.items).toEqual(
      expect.arrayContaining([
        {
          id: expect.any(String),
          menuItemId: kebabId,
          name: "Kebab",
          unitPrice: 100_000,
          quantity: 2,
          note: null,
        },
        {
          id: expect.any(String),
          menuItemId: teaId,
          name: "Tea",
          unitPrice: 20_000,
          quantity: 1,
          note: "no sugar",
        },
      ]),
    );
    expect(body.payments).toEqual([]);
    computedOrderId = body.id;
  });

  it("ignores any price the client sends", async () => {
    const res = await postOrder(ownerToken, {
      items: [{ menuItemId: kebabId, quantity: 1, price: 1, unitPrice: 1 }],
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.items[0].unitPrice).toBe(100_000); // the menu's price, not the client's
    expect(body.subtotal).toBe(100_000);
    expect(body.tax).toBe(10_000);
    expect(body.total).toBe(110_000);
    ignoredPriceOrderId = body.id;
  });

  it("lets a cashier create an order", async () => {
    const res = await postOrder(cashierToken, {
      items: [{ menuItemId: teaId, quantity: 3 }],
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      number: 4,
      subtotal: 60_000,
      tax: 6_000,
      total: 66_000,
    });
    cashierOrderId = body.id;
  });

  it("numbers orders per shop and taxes by the shop's own settings", async () => {
    const res = await postOrder(otherOwnerToken, {
      items: [{ menuItemId: foreignItemId, quantity: 2 }],
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.number).toBe(2); // shop B's own sequence: fixture order took 1
    expect(body.subtotal).toBe(2_222);
    expect(body.tax).toBe(0); // shop B has no tax_percent setting
    expect(body.total).toBe(2_222);
    expect(await prisma.order.count({ where: { shopId: shopAId } })).toBe(4);
  });
});

describe("GET /api/v1/orders", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/orders" });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("lists only this shop's orders", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/orders",
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(200);
    const orders = res.json() as Array<{ id: string }>;
    expect(orders.map((order) => order.id).toSorted()).toEqual(
      [fixtureOrderId, computedOrderId, ignoredPriceOrderId, cashierOrderId].toSorted(),
    );
    expect(orders.map((order) => order.id)).not.toContain(foreignOrderId);
  });

  it("filters by status", async () => {
    const completed = await app.inject({
      method: "GET",
      url: "/api/v1/orders?status=completed",
      headers: auth(ownerToken),
    });
    const cancelled = await app.inject({
      method: "GET",
      url: "/api/v1/orders?status=cancelled",
      headers: auth(ownerToken),
    });

    expect(completed.statusCode).toBe(200);
    expect((completed.json() as Array<{ id: string }>).map((order) => order.id)).toEqual([
      fixtureOrderId,
    ]);
    expect(cancelled.json()).toEqual([]);
  });

  it("filters by source", async () => {
    const inStore = await app.inject({
      method: "GET",
      url: "/api/v1/orders?source=in_store",
      headers: auth(ownerToken),
    });
    const online = await app.inject({
      method: "GET",
      url: "/api/v1/orders?source=online",
      headers: auth(ownerToken),
    });

    expect((inStore.json() as unknown[]).length).toBe(4);
    expect(online.json()).toEqual([]);
  });

  it("filters by time range: from inclusive, to exclusive", async () => {
    const fixture = await prisma.order.findUniqueOrThrow({ where: { id: fixtureOrderId } });
    const createdAt = fixture.createdAt.toISOString();

    const fromFixture = await app.inject({
      method: "GET",
      url: `/api/v1/orders?from=${encodeURIComponent(createdAt)}`,
      headers: auth(ownerToken),
    });
    const toFixture = await app.inject({
      method: "GET",
      url: `/api/v1/orders?to=${encodeURIComponent(createdAt)}`,
      headers: auth(ownerToken),
    });
    // An offset other than Z must parse to the same instant.
    const withOffset = await app.inject({
      method: "GET",
      url: `/api/v1/orders?from=2000-01-01T00:00:00%2B03:30`,
      headers: auth(ownerToken),
    });

    expect(fromFixture.statusCode).toBe(200);
    expect((fromFixture.json() as unknown[]).length).toBe(4); // from includes it
    expect(toFixture.json()).toEqual([]); // to excludes it, nothing is older
    expect((withOffset.json() as unknown[]).length).toBe(4);
  });

  it("rejects a time filter that is not an ISO instant", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/orders?from=yesterday",
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("pages newest first with limit and offset", async () => {
    const first = await app.inject({
      method: "GET",
      url: "/api/v1/orders?limit=1",
      headers: auth(ownerToken),
    });
    const secondPage = await app.inject({
      method: "GET",
      url: "/api/v1/orders?limit=2&offset=1",
      headers: auth(ownerToken),
    });

    expect((first.json() as Array<{ id: string }>).map((order) => order.id)).toEqual([
      cashierOrderId,
    ]);
    expect((secondPage.json() as Array<{ id: string }>).map((order) => order.id)).toEqual([
      ignoredPriceOrderId,
      computedOrderId,
    ]);
  });

  it("rejects an unknown status filter", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/orders?status=bogus",
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("GET /api/v1/orders/:id", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({ method: "GET", url: `/api/v1/orders/${fixtureOrderId}` });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("returns the items captured at order time and an empty payment list", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${fixtureOrderId}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      number: 1,
      status: "completed",
      paymentStatus: "unpaid",
      customerName: "Fixture customer",
      subtotal: 100_000,
      tax: 10_000,
      total: 110_000,
    });
    expect(body.items).toEqual([
      {
        id: expect.any(String),
        menuItemId: kebabId,
        name: "Kebab",
        unitPrice: 100_000,
        quantity: 1,
        note: null,
      },
    ]);
    expect(body.payments).toEqual([]);
  });

  it("returns 404 for another shop's order", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${foreignOrderId}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "ORDER_NOT_FOUND", message: "Order not found" },
    });
  });

  it("returns 404 for an unknown order id", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${randomUUID()}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("ORDER_NOT_FOUND");
  });
});

describe("PATCH /api/v1/orders/:id/status", () => {
  it("lets a cashier change the status and never touches paymentStatus", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${computedOrderId}/status`,
      headers: auth(cashierToken),
      payload: { status: "preparing" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "preparing", paymentStatus: "unpaid" });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: computedOrderId } });
    expect(row.status).toBe("preparing");
    expect(row.paymentStatus).toBe("unpaid");
  });

  it("lets an owner complete the order", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${computedOrderId}/status`,
      headers: auth(ownerToken),
      payload: { status: "completed" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("completed");
  });

  it("returns 404 for another shop's order and changes nothing", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${foreignOrderId}/status`,
      headers: auth(ownerToken),
      payload: { status: "cancelled" },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "ORDER_NOT_FOUND", message: "Order not found" },
    });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: foreignOrderId } });
    expect(row.status).toBe("new");
  });

  it("returns 404 for an unknown order id", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${randomUUID()}/status`,
      headers: auth(ownerToken),
      payload: { status: "ready" },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("ORDER_NOT_FOUND");
  });

  it("rejects an unknown status", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${computedOrderId}/status`,
      headers: auth(ownerToken),
      payload: { status: "bogus" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("menu edits never change an existing order", () => {
  it("keeps the name and price captured at order time", async () => {
    const edit = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(ownerToken),
      payload: { name: "Kebab (renamed)", price: 999_999 },
    });
    expect(edit.statusCode).toBe(200);

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${computedOrderId}`,
      headers: auth(ownerToken),
    });

    const detail = res.json() as {
      subtotal: number;
      items: Array<{ menuItemId: string; name: string; unitPrice: number }>;
    };
    const item = detail.items.find((line) => line.menuItemId === kebabId);
    expect(item?.name).toBe("Kebab");
    expect(item?.unitPrice).toBe(100_000);
    expect(detail.subtotal).toBe(220_000); // still priced at order time
  });
});
