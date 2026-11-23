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
 * Manual payment endpoints (docs/api.md, "Payments (admin)"): the amount is
 * the order's total (never the client's), payments flip the order to paid
 * atomically, and every row stays inside its shop.
 *
 * Real user rows exist because payments store `created_by` with a foreign
 * key to `users`, so every token is signed with a real user id. The fixture
 * shop A has a 10% tax setting, so its order totals carry tax; shop B has
 * none, proving the amount comes from the paying shop's own order.
 *
 * Read-only tests are declared before the ones that mutate, and ids created
 * along the way are kept for later assertions.
 */

let app: TestApp;

let shopAId: string;
let shopBId: string;

let kebabId: string;
let foreignItemId: string;

/** Created through the API in beforeAll: total 110_000 (100_000 + 10% tax). */
let unpaidOrderId: string;
/** Cashier records a manual_card payment here; also total 110_000. */
let cardOrderId: string;
/** Created, then cancelled — paying it must fail with 409. */
let cancelledOrderId: string;
/** Two simultaneous recordings race for this one; exactly one must win. */
let raceOrderId: string;
/** Created for shop B in beforeAll — shop A must never see it. */
let foreignOrderId: string;

let ownerToken: string;
let cashierToken: string;
let otherOwnerToken: string;

async function postManualPayment(token: string, orderId: string, payload: unknown) {
  return app.inject({
    method: "POST",
    url: `/api/v1/orders/${orderId}/payments/manual`,
    headers: auth(token),
    payload: payload as object,
  });
}

async function getPayments(token: string, orderId: string) {
  return app.inject({
    method: "GET",
    url: `/api/v1/orders/${orderId}/payments`,
    headers: auth(token),
  });
}

beforeAll(async () => {
  app = await startApp();

  const shopA = await createShop("Payment Test A", "toman", { tax_percent: 10 });
  const shopB = await createShop("Payment Test B", "rial");
  shopAId = shopA.id;
  shopBId = shopB.id;

  const ownerA = await createUser(shopAId, "owner", "Owner A");
  const cashierA = await createUser(shopAId, "cashier", "Cashier A");
  const ownerB = await createUser(shopBId, "owner", "Owner B");

  ownerToken = await signToken(app, shopAId, "owner", ownerA.id);
  cashierToken = await signToken(app, shopAId, "cashier", cashierA.id);
  otherOwnerToken = await signToken(app, shopBId, "owner", ownerB.id);

  const category = await prisma.category.create({
    data: { shopId: shopAId, name: "Mains", sortOrder: 1 },
  });
  const foreignCategory = await prisma.category.create({
    data: { shopId: shopBId, name: "Shop B", sortOrder: 1 },
  });

  const [kebab, foreign] = await Promise.all([
    prisma.menuItem.create({
      data: { shopId: shopAId, categoryId: category.id, name: "Kebab", price: 100_000 },
    }),
    prisma.menuItem.create({
      data: { shopId: shopBId, categoryId: foreignCategory.id, name: "Foreign", price: 1_111 },
    }),
  ]);
  kebabId = kebab.id;
  foreignItemId = foreign.id;

  async function createOrder(token: string, menuItemId: string, quantity = 1): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: auth(token),
      payload: { items: [{ menuItemId, quantity }] },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  }

  unpaidOrderId = await createOrder(ownerToken, kebabId);
  cardOrderId = await createOrder(ownerToken, kebabId);
  raceOrderId = await createOrder(ownerToken, kebabId);
  cancelledOrderId = await createOrder(ownerToken, kebabId);
  await app.inject({
    method: "PATCH",
    url: `/api/v1/orders/${cancelledOrderId}/status`,
    headers: auth(ownerToken),
    payload: { status: "cancelled" },
  });

  foreignOrderId = await createOrder(otherOwnerToken, foreignItemId, 2);
});

afterAll(async () => {
  await deleteShops([shopAId, shopBId]);
  await app.close();
});

describe("GET /api/v1/orders/:id/payments", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${unpaidOrderId}/payments`,
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("returns 404 for an unknown order id", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${randomUUID()}/payments`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "ORDER_NOT_FOUND", message: "Order not found" },
    });
  });

  it("returns 404 for another shop's order and reveals nothing", async () => {
    const res = await getPayments(ownerToken, foreignOrderId);

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("ORDER_NOT_FOUND");
    expect(await prisma.payment.count({ where: { orderId: foreignOrderId } })).toBe(0);
  });

  it("is empty for an unpaid order", async () => {
    const res = await getPayments(ownerToken, unpaidOrderId);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });
});

describe("POST /api/v1/orders/:id/payments/manual", () => {
  it("rejects a request without a token", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${unpaidOrderId}/payments/manual`,
      payload: { method: "cash" },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("rejects a method that does not exist yet", async () => {
    // `pos` is in the database enum but is not a Version 1 method (docs/api.md).
    const res = await postManualPayment(ownerToken, unpaidOrderId, { method: "pos" });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a body without a method", async () => {
    const res = await postManualPayment(ownerToken, unpaidOrderId, {});

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 404 for an unknown order id and creates nothing", async () => {
    const unknownOrderId = randomUUID();
    const res = await postManualPayment(ownerToken, unknownOrderId, { method: "cash" });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "ORDER_NOT_FOUND", message: "Order not found" },
    });
    expect(await prisma.payment.count({ where: { orderId: unknownOrderId } })).toBe(0);
  });

  it("returns 404 for another shop's order and creates nothing", async () => {
    const res = await postManualPayment(ownerToken, foreignOrderId, { method: "cash" });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("ORDER_NOT_FOUND");
    expect(await prisma.payment.count({ where: { orderId: foreignOrderId } })).toBe(0);
  });

  it("refuses a cancelled order with 409 and leaves it unpaid", async () => {
    const res = await postManualPayment(ownerToken, cancelledOrderId, { method: "cash" });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: "ORDER_CANCELLED", message: "Order is cancelled" },
    });

    const order = await prisma.order.findUniqueOrThrow({ where: { id: cancelledOrderId } });
    expect(order.paymentStatus).toBe("unpaid");
    expect(await prisma.payment.count({ where: { orderId: cancelledOrderId } })).toBe(0);
  });

  it("records a cash payment for the order's total and flips the order to paid", async () => {
    const res = await postManualPayment(ownerToken, unpaidOrderId, { method: "cash" });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      method: "cash",
      amount: 110_000, // order total: 100_000 + 10% tax from shop A's settings
      status: "paid",
      createdAt: expect.any(String) as string,
      paidAt: expect.any(String) as string,
    });

    const order = await prisma.order.findUniqueOrThrow({ where: { id: unpaidOrderId } });
    expect(order.paymentStatus).toBe("paid");

    const payment = await prisma.payment.findFirstOrThrow({
      where: { orderId: unpaidOrderId },
    });
    expect(payment).toMatchObject({
      shopId: shopAId,
      method: "cash",
      amount: 110_000,
      status: "paid",
      createdBy: expect.any(String) as string,
    });
    expect(payment.paidAt).not.toBeNull();
  });

  it("ignores any amount the client sends", async () => {
    const res = await postManualPayment(cashierToken, cardOrderId, {
      method: "manual_card",
      amount: 1, // the client's number is stripped; the server charges the total
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      method: "manual_card",
      amount: 110_000, // order total, not the client's 1
      status: "paid",
    });

    const payment = await prisma.payment.findFirstOrThrow({
      where: { orderId: cardOrderId },
    });
    expect(payment.amount).toBe(110_000);
  });

  it("refuses to pay the same order twice and records nothing extra", async () => {
    const res = await postManualPayment(ownerToken, unpaidOrderId, { method: "cash" });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: "ORDER_ALREADY_PAID", message: "Order is already paid" },
    });
    expect(await prisma.payment.count({ where: { orderId: unpaidOrderId } })).toBe(1);
  });

  it("lets exactly one of two simultaneous recordings win", async () => {
    const [first, second] = await Promise.all([
      postManualPayment(ownerToken, raceOrderId, { method: "cash" }),
      postManualPayment(cashierToken, raceOrderId, { method: "manual_card" }),
    ]);

    const statuses = [first.statusCode, second.statusCode].toSorted();
    expect(statuses).toEqual([201, 409]);
    // One payment row, and the order is paid exactly once.
    expect(await prisma.payment.count({ where: { orderId: raceOrderId } })).toBe(1);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: raceOrderId } });
    expect(order.paymentStatus).toBe("paid");
  });
});

describe("GET /api/v1/orders/:id/payments after payment", () => {
  it("lists the payment recorded on the order", async () => {
    const res = await getPayments(ownerToken, unpaidOrderId);

    expect(res.statusCode).toBe(200);
    const payments = res.json() as Array<{ method: string; amount: number; status: string }>;
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ method: "cash", amount: 110_000, status: "paid" });
  });

  it("shows up in the order detail alongside its items", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${unpaidOrderId}`,
      headers: auth(ownerToken),
    });

    expect(res.statusCode).toBe(200);
    const detail = res.json() as {
      paymentStatus: string;
      payments: Array<{ amount: number }>;
    };
    expect(detail.paymentStatus).toBe("paid");
    expect(detail.payments).toHaveLength(1);
    expect(detail.payments[0]).toMatchObject({ amount: 110_000 });
  });
});
