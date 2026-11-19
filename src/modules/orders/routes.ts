import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth, requireRole } from "../auth/guards.js";
import type { Order, Prisma } from "../../generated/prisma/client.js";

/**
 * Order endpoints (docs/api.md, "Orders (admin)"):
 *
 *   POST  /orders             owner, cashier   create with items; the server prices it
 *   GET   /orders             any              list, filter by status, source, time range
 *   GET   /orders/:id         any              detail with items and payments
 *   PATCH /orders/:id/status  owner, cashier   change status (any listed role may set any status)
 *
 * Invariant 3: the client sends `menuItemId` + quantity only. Prices, the
 * subtotal, the tax and the total are computed here from the menu and from
 * `shops.settings.tax_percent`, and every order item stores a name and price
 * snapshot, so a later menu edit never changes an old order.
 *
 * Tenant scoping: `shopId` comes from the JWT and is in every predicate. An
 * order or menu item id from another shop answers 404, so its existence is
 * never confirmed (data-model.md, tenant isolation rule 1).
 */

const orderParams = z.object({
  id: z.string().min(1).max(128),
});

const orderStatus = z.enum(["new", "preparing", "ready", "completed", "cancelled"]);
const orderSource = z.enum(["in_store", "online"]);
/** `orders.payment_status` — the state of the order as a whole. */
const orderPaymentStatus = z.enum(["unpaid", "paid", "refunded"]);
/** `payments.status` — the state of one recorded payment attempt. */
const paymentStatus = z.enum(["pending", "paid", "failed", "cancelled", "refunded"]);
const paymentMethod = z.enum(["cash", "manual_card", "pos", "link", "online"]);

/** ISO 8601 instant, offset allowed: `2026-11-19T00:00:00+03:30` or `...Z`. */
const isoInstant = z.iso.datetime({ offset: true });

const orderItemInput = z.object({
  menuItemId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(999),
  note: z.string().trim().max(500).optional(),
});

const createOrderBody = z
  .object({
    customerName: z.string().trim().min(1).max(100).optional(),
    customerPhone: z.string().trim().min(1).max(32).optional(),
    note: z.string().trim().max(500).optional(),
    items: z.array(orderItemInput).min(1).max(100),
  })
  .refine((body) => new Set(body.items.map((item) => item.menuItemId)).size === body.items.length, {
    message: "Each menuItemId may appear only once — send one line with the total quantity",
    path: ["items"],
  });

const listOrdersQuery = z.object({
  status: orderStatus.optional(),
  source: orderSource.optional(),
  // The client sends the range it means, so "today" is the shop's local day
  // even though shops have no timezone column yet.
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const patchStatusBody = z.object({
  status: orderStatus,
});

const orderSummaryResponse = z.object({
  id: z.string(),
  number: z.number().int(),
  source: orderSource,
  status: orderStatus,
  paymentStatus: orderPaymentStatus,
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  note: z.string().nullable(),
  subtotal: z.number().int(),
  tax: z.number().int(),
  total: z.number().int(),
  createdBy: z.string().nullable(),
  createdAt: z.string(), // ISO 8601 UTC
  updatedAt: z.string(),
});

const orderItemResponse = z.object({
  id: z.string(),
  menuItemId: z.string(),
  name: z.string(), // name_snapshot, frozen at order time
  unitPrice: z.number().int(), // price at order time
  quantity: z.number().int(),
  note: z.string().nullable(),
});

const paymentSummaryResponse = z.object({
  id: z.string(),
  method: paymentMethod,
  amount: z.number().int(),
  status: paymentStatus,
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});

const orderDetailResponse = orderSummaryResponse.extend({
  items: z.array(orderItemResponse),
  payments: z.array(paymentSummaryResponse),
});

const orderListResponse = z.array(orderSummaryResponse);

type OrderDetailRow = Prisma.OrderGetPayload<{
  include: { items: true; payments: true };
}>;

/** Every order response: dates as ISO 8601 strings. */
function publicOrder(order: Order) {
  return {
    id: order.id,
    number: order.number,
    source: order.source,
    status: order.status,
    paymentStatus: order.paymentStatus,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    note: order.note,
    subtotal: order.subtotal,
    tax: order.tax,
    total: order.total,
    createdBy: order.createdBy,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

function publicOrderDetail(order: OrderDetailRow) {
  return {
    ...publicOrder(order),
    items: order.items.map((item) => ({
      id: item.id,
      menuItemId: item.menuItemId,
      name: item.nameSnapshot,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      note: item.note,
    })),
    payments: order.payments.map((payment) => ({
      id: payment.id,
      method: payment.method,
      amount: payment.amount,
      status: payment.status,
      createdAt: payment.createdAt.toISOString(),
      paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
    })),
  };
}

/** The order with its items and payments, or 404 if it is not this shop's. */
async function loadOrderDetail(shopId: string, orderId: string): Promise<OrderDetailRow> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, shopId },
    include: {
      items: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      payments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Order not found", 404);
  }
  return order;
}

/**
 * Tax from `shops.settings.tax_percent` (architecture.md). Missing, malformed
 * or out-of-range values mean no tax rather than a 500 — a settings mistake
 * must not stop a cashier from taking an order.
 */
function readTaxPercent(settings: Prisma.JsonValue): number {
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return 0;
  const value = (settings as Record<string, unknown>).tax_percent;
  return typeof value === "number" && value >= 0 && value <= 100 ? value : 0;
}

/** Human-friendly order number: 1, 2, 3 … per shop (data-model.md). */
async function nextOrderNumber(shopId: string): Promise<number> {
  const last = await prisma.order.findFirst({
    where: { shopId },
    orderBy: [{ number: "desc" }, { createdAt: "desc" }],
    select: { number: true },
  });
  return (last?.number ?? 0) + 1;
}

/** Prisma P2002 — a unique constraint failed, in practice `orders (shop_id, number)`. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

export async function orderRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.post(
    "/orders",
    {
      onRequest: [requireAuth, requireRole("owner", "cashier")],
      schema: {
        tags: ["orders"],
        summary: "Create an order with its items",
        description:
          "The server prices the order: it looks up every menuItemId in this shop, copies the name and price into the order item, and computes subtotal, tax and total. Hidden items are rejected (409), ids from another shop 404.",
        body: createOrderBody,
        response: { 201: orderDetailResponse },
      },
    },
    async (request, reply) => {
      const shopId = request.user.shopId;
      const { customerName, customerPhone, note, items } = request.body;

      // One query for the whole order, always scoped to this shop.
      const menuItemIds = items.map((item) => item.menuItemId);
      const menuItems = await prisma.menuItem.findMany({
        where: { shopId, id: { in: menuItemIds } },
      });
      const menuById = new Map(menuItems.map((item) => [item.id, item]));

      // Resolve each line: an id this shop does not own is indistinguishable
      // from a missing one (404, never 403), and a hidden item must not sell.
      const lines = items.map((line) => {
        const menu = menuById.get(line.menuItemId);
        if (!menu) {
          throw new AppError("MENU_ITEM_NOT_FOUND", "Menu item not found", 404);
        }
        if (!menu.isAvailable) {
          throw new AppError("ITEM_UNAVAILABLE", `Menu item "${menu.name}" is not available`, 409);
        }
        return { menu, quantity: line.quantity, note: line.note ?? null };
      });

      const subtotal = lines.reduce((sum, line) => sum + line.menu.price * line.quantity, 0);

      const shop = await prisma.shop.findUnique({ where: { id: shopId } });
      if (!shop) {
        // The token names a shop that no longer exists — treat it as no session.
        throw new AppError("UNAUTHORIZED", "Missing or invalid token", 401);
      }
      const tax = Math.round((subtotal * readTaxPercent(shop.settings)) / 100);
      const total = subtotal + tax;

      // Order numbers are unique per shop, so two simultaneous orders can
      // read the same "next" number: retry with a fresh one instead of
      // failing the cashier's order.
      let detail: OrderDetailRow | undefined;
      /* eslint-disable no-await-in-loop -- attempts are sequential on purpose:
      each retry needs a number that only exists after the previous attempt
      failed, so they cannot run in parallel. */
      for (let attempt = 1; attempt <= 3 && !detail; attempt++) {
        const number = await nextOrderNumber(shopId);
        try {
          const created = await prisma.$transaction(async (tx) => {
            const order = await tx.order.create({
              data: {
                shopId,
                number,
                source: "in_store",
                customerName: customerName ?? null,
                customerPhone: customerPhone ?? null,
                note: note ?? null,
                subtotal,
                tax,
                total,
                createdBy: request.user.sub,
              },
            });
            // name_snapshot and unit_price: the order keeps the menu as it
            // was at order time (data-model.md).
            await tx.orderItem.createMany({
              data: lines.map((line) => ({
                shopId,
                orderId: order.id,
                menuItemId: line.menu.id,
                nameSnapshot: line.menu.name,
                unitPrice: line.menu.price,
                quantity: line.quantity,
                note: line.note,
              })),
            });
            return order;
          });
          detail = await loadOrderDetail(shopId, created.id);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          if (attempt === 3) {
            throw new AppError(
              "ORDER_NUMBER_CONFLICT",
              "Could not assign an order number, please retry",
              409,
            );
          }
        }
      }
      /* eslint-enable no-await-in-loop */
      if (!detail) {
        throw new AppError("ORDER_NUMBER_CONFLICT", "Could not assign an order number", 409);
      }

      reply.code(201);
      return publicOrderDetail(detail);
    },
  );

  typed.get(
    "/orders",
    {
      onRequest: [requireAuth],
      schema: {
        tags: ["orders"],
        summary: "List the shop's orders, newest first",
        description:
          "Filters combine. `from` is inclusive and `to` exclusive, both ISO 8601 instants with a timezone offset, so the client can send its own local day range. Summaries only — fetch one order for its items and payments.",
        querystring: listOrdersQuery,
        response: { 200: orderListResponse },
      },
    },
    async (request) => {
      const { status, source, from, to, limit, offset } = request.query;
      const shopId = request.user.shopId;

      const where: Prisma.OrderWhereInput = {
        shopId,
        ...(status !== undefined ? { status } : {}),
        ...(source !== undefined ? { source } : {}),
        ...(from !== undefined || to !== undefined
          ? {
              createdAt: {
                ...(from !== undefined ? { gte: new Date(from) } : {}),
                ...(to !== undefined ? { lt: new Date(to) } : {}),
              },
            }
          : {}),
      };

      const orders = await prisma.order.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { number: "desc" }],
        skip: offset ?? 0,
        take: limit ?? 50,
      });
      return orders.map(publicOrder);
    },
  );

  typed.get(
    "/orders/:id",
    {
      onRequest: [requireAuth],
      schema: {
        tags: ["orders"],
        summary: "Order details with its items and payments",
        params: orderParams,
        response: { 200: orderDetailResponse },
      },
    },
    async (request) => {
      const order = await loadOrderDetail(request.user.shopId, request.params.id);
      return publicOrderDetail(order);
    },
  );

  typed.patch(
    "/orders/:id/status",
    {
      onRequest: [requireAuth, requireRole("owner", "cashier")],
      schema: {
        tags: ["orders"],
        summary: "Change an order's status",
        description:
          "Any listed role may set any status — there are no transition rules in Version 1. Changing the status never changes paymentStatus.",
        params: orderParams,
        body: patchStatusBody,
        response: { 200: orderSummaryResponse },
      },
    },
    async (request) => {
      const existing = await prisma.order.findFirst({
        where: { id: request.params.id, shopId: request.user.shopId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("ORDER_NOT_FOUND", "Order not found", 404);
      }

      const order = await prisma.order.update({
        where: { id: existing.id },
        data: { status: request.body.status },
      });
      return publicOrder(order);
    },
  );
}
