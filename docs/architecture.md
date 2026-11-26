# Architecture

Status: Draft

Scope: Version 1 implements Auth, Menu, Orders, manual payment recording, and digital receipts, plus the Shops data model with no `/shops` endpoints (see below). The PSP, SMS, and printing integrations are defined as interfaces now and implemented later (see [roadmap.md](roadmap.md)).

## Shape

```
 Admin PWA (staff, owner)          Storefront (customers)
          |                                  |
          |  authenticated API               |  public API
          +----------------+-----------------+
                           |
                  Backend API (modular monolith)
        +---------+--------+--------+----------+---------+
        |         |        |        |          |         |
      Auth      Menu    Orders  Payments   Receipts    Shops
                                   |           |
                              PSP (Shaparak)  Printing / SMS
                           |
                      PostgreSQL
```

## Principles

1. **One backend, clean modules.** Auth, menu, orders, payments, receipts, and shops are separate internal modules with clear boundaries. A module can be split into its own service later if needed.
2. **Multi-tenant from day one.** Every table except `shops` carries `shop_id`, and every query is scoped by it. The shop is resolved from the authenticated user (admin) or the shop slug (storefront).
3. **API-first.** The admin app and the storefront are both clients of the same API. Nothing talks to the database except the backend.
4. **Swappable integrations.** PSP, SMS provider, and printing sit behind small interfaces so they can be replaced without touching business logic.

## Modules

| Module   | Responsibility                                                                                  | Version                         |
| -------- | ----------------------------------------------------------------------------------------------- | ------------------------------- |
| Auth     | Login, tokens, roles and permissions                                                            | 1                               |
| Shops    | Shop profile and per-shop settings                                                              | 1 (data only; endpoints in L6)  |
| Menu     | Categories and items, availability, prices                                                      | 1                               |
| Orders   | Creating orders, items, status changes, listing                                                 | 1                               |
| Payments | Version 1: manual payment records. Later: PSP calls, callbacks, verification, SMS payment links | 1, then later                   |
| Receipts | Receipt data and public receipt page; one structure feeds screen, SMS, and printer              | 1 (digital), later (SMS, print) |

### Module layout

Each module is a folder under `src/modules/` that exposes one Fastify plugin
(`routes.ts`), registered in `src/app.ts` under the `/api/v1` prefix. Route
guards (`requireAuth`, `requireRole`) are shared from
`src/modules/auth/guards.ts`, and the shop id always comes from the verified
JWT — never from the request body (tenant isolation rule 1 in
[data-model.md](data-model.md)). Tests live in `test/`, run with `npm test`,
and call the same app Fastify serves via `app.inject()` against the real
database.

### Shops in Version 1: data only

The Shops module exists in Version 1 but exposes no `/shops` endpoints. The shop row is created by the seed data and read from inside other modules:

- Orders resolves `shop_id` from the authenticated user's token and reads `shops.settings.tax_percent` when calculating tax.
- `GET /public/receipts/:token` reads the shop name, address, and phone when rendering a receipt.

Endpoints arrive with L6 (see [api.md](api.md)). There is deliberately no `GET /shops/:id`: the shop always comes from the token or the storefront slug, never from an id in the request, which is tenant isolation rule 1 in [data-model.md](data-model.md).

## Integration interfaces

These are defined early so providers can be added later without changing business logic. Version 1 does not implement them.

```typescript
// Payments: swap the PSP without changing the order flow
interface PaymentProvider {
  createPayment(input: {
    orderId: string;
    amount: number;
    callbackUrl: string;
  }): Promise<{ providerRef: string; redirectUrl: string }>;
  verifyPayment(input: { providerRef: string }): Promise<{ paid: boolean; reference?: string }>;
}

// SMS: payment links and receipt links
interface SmsProvider {
  send(input: { to: string; text: string }): Promise<void>;
}

// Printing: browser print, Bluetooth, or cloud print can all implement this
interface ReceiptPrinter {
  printReceipt(receipt: ReceiptData): Promise<void>;
}
```

### Receipt data (decision 012)

`ReceiptData` is a Zod schema built from `shops`, `orders`, `order_items`, and `payments`. It is never stored as a table. Shape as implemented in `src/modules/receipts/receipt-data.ts` (nullable fields follow the real columns: a receipt exists before any payment, and `address`, `phone`, `note`, `paid_at` are nullable):

```typescript
const ReceiptData = z.object({
  shop: z.object({
    name: z.string(),
    address: z.string().nullable(),
    phone: z.string().nullable(),
    currency: z.enum(["rial", "toman"]),
  }),
  order: z.object({
    number: z.number().int(),
    createdAt: z.string(),
    subtotal: z.number().int(),
    tax: z.number().int(),
    total: z.number().int(),
  }),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.number().int(),
      unitPrice: z.number().int(),
      note: z.string().nullable(),
    }),
  ),
  payment: z
    .object({
      method: z.enum(["cash", "manual_card"]),
      amount: z.number().int(),
      paidAt: z.string().nullable(),
    })
    .nullable(),
});
```

## Printing options (later, step L4: decide after confirming the printer)

| Option                                           | Works on          | Notes                                                       |
| ------------------------------------------------ | ----------------- | ----------------------------------------------------------- |
| Print-friendly page with `window.print()`        | Any browser       | Simplest start, 80mm layout                                 |
| Bluetooth printer with Web Bluetooth             | Chrome on Android | Phone prints directly; not available on iOS                 |
| Bluetooth printer with the RawBT app             | Android           | Site hands the receipt to the app                           |
| Cloud-print printer (Star CloudPRNT, Epson ePOS) | Any               | Printer polls the server; no phone or PC needed; costs more |

## Payment flow in Version 1 (manual)

1. Staff opens an order and records a payment with a method (`cash` or `manual_card`). The amount is always the order's total — the client never sends money (decision 017).
2. The backend creates a payment with status `paid` and updates the order's payment status in the same transaction; a cancelled order answers `409 ORDER_CANCELLED` and an already-paid one answers `409 ORDER_ALREADY_PAID`.
3. Only owner and cashier roles can record a payment, and every payment is tied to the staff user who recorded it.

## Payment flow later (link or online checkout, step L2)

1. Backend creates a payment record with status `pending` and asks the PSP for a payment.
2. Customer is redirected to the PSP, or receives the link by SMS.
3. PSP redirects back or calls the callback endpoint.
4. Backend calls the PSP verify endpoint and only then marks the payment `paid` and the order paid.
5. Duplicate callbacks are ignored by checking the payment status first.

## Non-functional notes

- Money is stored as integers in the shop's currency unit.
- Payment status changes only after server-side verification, never from the browser alone.
- Secrets live in environment variables, never in the repository.
