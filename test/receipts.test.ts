import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma.js";
import { buildReceiptData } from "../src/modules/receipts/receipt-data.js";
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
 * ReceiptData (decision 012): the one structure assembled from shops,
 * orders, order_items, and payments, with the nullability the real columns
 * force — payment is null until one is recorded, shop address/phone and
 * item notes are nullable. Money fields are integers and the shop's
 * currency rides along (decisions 002/011).
 *
 * The fixture shop A has a 10% tax setting; shop B has none and works in
 * rial, so the suite also proves currency and tax come from the paying
 * shop's own rows. Read-only tests come first; the menu-edit test that
 * mutates runs last.
 */

let app: TestApp;

let shopAId: string;
let shopBId: string;

let kebabId: string;
let foreignItemId: string;

/** Created through the API in beforeAll; paid by ownerA. */
let paidOrderId: string;
/** Created through the API in beforeAll; never paid — payment must be null. */
let unpaidOrderId: string;
/** Created for shop B in beforeAll — shop A must never see it. */
let foreignOrderId: string;

let ownerToken: string;
let otherOwnerToken: string;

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

beforeAll(async () => {
  app = await startApp();

  const shopA = await createShop("Receipt Test A", "toman", { tax_percent: 10 });
  const shopB = await createShop("Receipt Test B", "rial");
  shopAId = shopA.id;
  shopBId = shopB.id;

  const ownerA = await createUser(shopAId, "owner", "Owner A");
  const ownerB = await createUser(shopBId, "owner", "Owner B");

  ownerToken = await signToken(app, shopAId, "owner", ownerA.id);
  otherOwnerToken = await signToken(app, shopBId, "owner", ownerB.id);

  const [category, foreignCategory] = await Promise.all([
    prisma.category.create({ data: { shopId: shopAId, name: "Mains", sortOrder: 1 } }),
    prisma.category.create({ data: { shopId: shopBId, name: "Shop B", sortOrder: 1 } }),
  ]);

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

  paidOrderId = await createOrder(ownerToken, kebabId);
  unpaidOrderId = await createOrder(ownerToken, kebabId);
  foreignOrderId = await createOrder(otherOwnerToken, foreignItemId, 2);

  const pay = await app.inject({
    method: "POST",
    url: `/api/v1/orders/${paidOrderId}/payments/manual`,
    headers: auth(ownerToken),
    payload: { method: "cash" },
  });
  expect(pay.statusCode).toBe(201);
});

afterAll(async () => {
  await deleteShops([shopAId, shopBId]);
  await app.close();
});

describe("buildReceiptData", () => {
  it("assembles shop, order, items, and payment for a paid order", async () => {
    const receipt = await buildReceiptData(shopAId, paidOrderId);

    expect(receipt.shop).toEqual({
      name: "Receipt Test A",
      address: null, // createShop writes no address or phone
      phone: null,
      currency: "toman",
    });
    expect(receipt.order).toEqual({
      number: 1, // first order of shop A
      createdAt: expect.any(String) as string,
      subtotal: 100_000,
      tax: 10_000, // 10% from shop A's settings
      total: 110_000,
    });
    expect(new Date(receipt.order.createdAt).toISOString()).toBe(receipt.order.createdAt);
    expect(receipt.items).toEqual([{ name: "Kebab", quantity: 1, unitPrice: 100_000, note: null }]);
    expect(receipt.payment).toMatchObject({
      method: "cash",
      amount: 110_000, // the payment charged the order's total
    });
    expect(new Date(receipt.payment?.paidAt ?? "").toISOString()).toBe(receipt.payment?.paidAt);
  });

  it("returns a null payment for an order that has not been paid", async () => {
    const receipt = await buildReceiptData(shopAId, unpaidOrderId);

    expect(receipt.payment).toBeNull();
    expect(receipt.order.total).toBe(110_000);
    expect(receipt.items).toHaveLength(1);
  });

  it("carries the shop's own currency and tax (shop B: rial, no tax)", async () => {
    const receipt = await buildReceiptData(shopBId, foreignOrderId);

    expect(receipt.shop.currency).toBe("rial");
    expect(receipt.shop.name).toBe("Receipt Test B");
    expect(receipt.order).toMatchObject({
      number: 1, // shop B's own sequence
      subtotal: 2_222, // 2 x 1_111
      tax: 0, // shop B has no tax_percent setting
      total: 2_222,
    });
    expect(receipt.payment).toBeNull();
  });

  it("returns 404 for an unknown order id", async () => {
    await expect(buildReceiptData(shopAId, randomUUID())).rejects.toMatchObject({
      code: "ORDER_NOT_FOUND",
      statusCode: 404,
    });
  });

  it("returns 404 for another shop's order", async () => {
    await expect(buildReceiptData(shopAId, foreignOrderId)).rejects.toMatchObject({
      code: "ORDER_NOT_FOUND",
      statusCode: 404,
    });
    await expect(buildReceiptData(shopBId, paidOrderId)).rejects.toMatchObject({
      code: "ORDER_NOT_FOUND",
      statusCode: 404,
    });
  });
});

describe("menu edits never change a receipt", () => {
  it("keeps the name and price captured at order time", async () => {
    const before = await buildReceiptData(shopAId, paidOrderId);

    const edit = await app.inject({
      method: "PATCH",
      url: `/api/v1/menu-items/${kebabId}`,
      headers: auth(ownerToken),
      payload: { name: "Kebab (renamed)", price: 999_999 },
    });
    expect(edit.statusCode).toBe(200);

    const after = await buildReceiptData(shopAId, paidOrderId);
    expect(after).toEqual(before); // snapshots and totals are frozen
    expect(after.items[0]).toEqual({
      name: "Kebab",
      quantity: 1,
      unitPrice: 100_000,
      note: null,
    });
    expect(after.order.total).toBe(110_000);
  });
});
