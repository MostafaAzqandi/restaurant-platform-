import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../lib/errors.js";

/**
 * Receipt data (decision 012): one Zod schema assembled from `shops`,
 * `orders`, `order_items`, and `payments`, never stored as a table. The
 * same value feeds the receipt screen, the SMS text, and the 80mm print
 * layout later, so there is no second copy to keep in sync.
 *
 * Shape follows the draft in docs/architecture.md, with the nullability the
 * real columns force: `payment` is null until one is recorded (a receipt
 * exists from order creation, data-model.md), and `shop.address`,
 * `shop.phone`, and `item.note` are nullable columns. Every money field is
 * an integer in the shop's own currency (invariant 2, decision 011) —
 * `shop.currency` rides along so no consumer can silently assume a unit.
 *
 * `buildReceiptData` resolves the order inside one shop only: a foreign or
 * unknown order id answers 404, so a receipt never crosses tenant lines
 * (data-model.md, tenant isolation rule 1).
 */
export const ReceiptData = z.object({
  shop: z.object({
    name: z.string(),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    currency: z.enum(["rial", "toman"]),
  }),
  order: z.object({
    number: z.number().int(),
    createdAt: z.string(), // ISO 8601 UTC
    subtotal: z.number().int(),
    tax: z.number().int(),
    total: z.number().int(),
  }),
  items: z.array(
    z.object({
      name: z.string(), // name_snapshot, frozen at order time
      quantity: z.number().int(),
      unitPrice: z.number().int(), // price at order time
      note: z.string().nullable(),
    }),
  ),
  payment: z
    .object({
      method: z.enum(["cash", "manual_card"]),
      amount: z.number().int(),
      paidAt: z.string().nullable(), // ISO 8601 UTC
    })
    .nullable(),
});

export type ReceiptData = z.infer<typeof ReceiptData>;

/**
 * Assembles the receipt for one order of one shop, or 404 if the order is
 * unknown or belongs to another shop.
 *
 * Only a `paid` payment is shown: Version 1 records payments as `paid` with
 * `paid_at` set (the manual endpoint rejects a second one), and filtering
 * keeps a future pending PSP payment off a customer's receipt.
 */
export async function buildReceiptData(shopId: string, orderId: string): Promise<ReceiptData> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, shopId },
    include: {
      shop: true,
      items: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      payments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Order not found", 404);
  }

  const payment = order.payments.find((row) => row.status === "paid") ?? null;

  return ReceiptData.parse({
    shop: {
      name: order.shop.name,
      address: order.shop.address,
      phone: order.shop.phone,
      currency: order.shop.currency,
    },
    order: {
      number: order.number,
      createdAt: order.createdAt.toISOString(),
      subtotal: order.subtotal,
      tax: order.tax,
      total: order.total,
    },
    items: order.items.map((item) => ({
      name: item.nameSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      note: item.note,
    })),
    payment: payment
      ? {
          method: payment.method,
          amount: payment.amount,
          paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
        }
      : null,
  });
}
