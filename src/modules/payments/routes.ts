import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth, requireRole } from "../auth/guards.js";
import type { Payment } from "../../generated/prisma/client.js";

/**
 * Manual payment endpoints (docs/api.md, "Payments (admin)"):
 *
 *   POST /orders/:id/payments/manual   owner, cashier   record cash or card-machine payment
 *   GET  /orders/:id/payments          any              list an order's payments
 *
 * Version 1 records payments by hand (decision 004) — no PSP is called and
 * no payment link exists yet. The amount is never taken from the client:
 * the server charges the order's own total (invariant 3), so a payment row
 * can never disagree with the order it pays for. The row is written with
 * status `paid` and `paid_at`, and the order flips to `payment_status: paid`
 * in the same transaction.
 *
 * Tenant scoping: `shopId` comes from the JWT and is in every predicate; an
 * order id from another shop answers 404 (data-model.md, tenant isolation
 * rule 1), so its existence is never confirmed across shops.
 */

const orderParams = z.object({
  id: z.string().min(1).max(128),
});

/** Version 1 methods only — `pos`, `link`, and `online` arrive with their later steps. */
const manualPaymentBody = z.object({
  method: z.enum(["cash", "manual_card"]),
});

const paymentMethod = z.enum(["cash", "manual_card", "pos", "link", "online"]);
/** `payments.status` — the state of one recorded payment attempt. */
const paymentStatus = z.enum(["pending", "paid", "failed", "cancelled", "refunded"]);

const paymentSummaryResponse = z.object({
  id: z.string(),
  method: paymentMethod,
  amount: z.number().int(),
  status: paymentStatus,
  createdAt: z.string(), // ISO 8601 UTC
  paidAt: z.string().nullable(),
});

const paymentListResponse = z.array(paymentSummaryResponse);

/** Every payment response: dates as ISO 8601 strings. */
function publicPayment(payment: Payment) {
  return {
    id: payment.id,
    method: payment.method,
    amount: payment.amount,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
    paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
  };
}

/** The order, scoped to this shop, or 404 — never confirmed across shops. */
async function loadOrder(shopId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, shopId },
    select: { id: true, status: true, paymentStatus: true, total: true },
  });
  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Order not found", 404);
  }
  return order;
}

export async function paymentRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.post(
    "/orders/:id/payments/manual",
    {
      onRequest: [requireAuth, requireRole("owner", "cashier")],
      schema: {
        tags: ["payments"],
        summary: "Record a cash or card-machine payment on an order",
        description:
          "The amount is the order's total — clients never send money (invariant 3). The payment row is created with status `paid` and `paid_at`, and the order flips to `paymentStatus: paid` in the same transaction. A cancelled order answers 409 ORDER_CANCELLED, an already-paid one 409 ORDER_ALREADY_PAID.",
        params: orderParams,
        body: manualPaymentBody,
        response: { 201: paymentSummaryResponse },
      },
    },
    async (request, reply) => {
      const shopId = request.user.shopId;
      const order = await loadOrder(shopId, request.params.id);

      if (order.status === "cancelled") {
        throw new AppError("ORDER_CANCELLED", "Order is cancelled", 409);
      }
      if (order.paymentStatus === "paid") {
        throw new AppError("ORDER_ALREADY_PAID", "Order is already paid", 409);
      }

      // The order flip and the payment row are written together: either both
      // exist or neither does. The conditional update is the race guard —
      // two simultaneous recordings both try to flip unpaid → paid, the row
      // lock lets exactly one through, and the loser gets 409 instead of a
      // duplicate payment.
      const payment = await prisma.$transaction(async (tx) => {
        const claim = await tx.order.updateMany({
          where: { id: order.id, shopId, paymentStatus: "unpaid", status: { not: "cancelled" } },
          data: { paymentStatus: "paid" },
        });
        if (claim.count === 0) {
          // The order changed between the read above and this claim: report
          // its current state rather than the stale one. In Version 1 the
          // claim only fails when the order is no longer payable — it was
          // deleted (404), cancelled, or another recording paid it first.
          const fresh = await tx.order.findFirst({
            where: { id: order.id, shopId },
            select: { status: true },
          });
          if (!fresh) {
            throw new AppError("ORDER_NOT_FOUND", "Order not found", 404);
          }
          if (fresh.status === "cancelled") {
            throw new AppError("ORDER_CANCELLED", "Order is cancelled", 409);
          }
          throw new AppError("ORDER_ALREADY_PAID", "Order is already paid", 409);
        }

        return tx.payment.create({
          data: {
            shopId,
            orderId: order.id,
            method: request.body.method,
            amount: order.total,
            status: "paid",
            createdBy: request.user.sub,
            paidAt: new Date(),
          },
        });
      });

      reply.code(201);
      return publicPayment(payment);
    },
  );

  typed.get(
    "/orders/:id/payments",
    {
      onRequest: [requireAuth],
      schema: {
        tags: ["payments"],
        summary: "List an order's payments",
        description:
          "Empty for an unpaid order. An id from another shop answers 404 ORDER_NOT_FOUND.",
        params: orderParams,
        response: { 200: paymentListResponse },
      },
    },
    async (request) => {
      const shopId = request.user.shopId;
      const order = await loadOrder(shopId, request.params.id);

      const payments = await prisma.payment.findMany({
        where: { orderId: order.id, shopId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return payments.map(publicPayment);
    },
  );
}
