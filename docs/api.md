# API Reference

Status: Draft. Once the backend exists, the OpenAPI/Swagger spec generated from the code is the source of truth, and this file becomes a short guide to it.

## Conventions

- Base path: `/api/v1`
- Format: JSON requests and responses
- Auth: `Authorization: Bearer <token>` for admin endpoints. Public endpoints need no token.
- Tenant: for admin endpoints the shop comes from the token. For public endpoints it comes from the shop slug in the URL.
- Money: integers in the shop's currency unit.
- Errors use one shape:

```json
{
  "error": {
    "code": "ORDER_NOT_FOUND",
    "message": "Order not found"
  }
}
```

Common status codes: `400` validation error, `401` not logged in, `403` role not allowed, `404` not found, `409` conflict (for example paying an already paid order).

## Version 1 endpoints

Version 1 implements: Auth, Menu, Orders, `POST /orders/:id/payments/manual`, `GET /orders/:id/payments`, `GET /orders/:id/receipt`, and `GET /public/receipts/:token`. Everything marked Later below is added in its own step (see [roadmap.md](roadmap.md)).

## Auth

| Method | Path          | Roles  | Description                                     |
| ------ | ------------- | ------ | ----------------------------------------------- |
| POST   | `/auth/login` | public | Log in with phone and password, returns a token |
| GET    | `/auth/me`    | any    | Current user and shop                           |

## Menu (admin)

| Method | Path              | Roles | Description                    |
| ------ | ----------------- | ----- | ------------------------------ |
| GET    | `/categories`     | any   | List categories                |
| POST   | `/categories`     | owner | Create a category              |
| PATCH  | `/categories/:id` | owner | Edit or hide a category        |
| GET    | `/menu-items`     | any   | List items, filter by category |
| POST   | `/menu-items`     | owner | Create an item                 |
| PATCH  | `/menu-items/:id` | owner | Edit price, name, availability |

`POST /categories` body:

```json
{ "name": "Desserts", "sortOrder": 0 }
```

`sortOrder` is optional; when omitted the category is appended to the end of
the shop's list.

`PATCH /categories/:id` accepts any combination of `name`, `sortOrder`, and
`isActive` (at least one). Setting `isActive` to `false` hides the category
without deleting it or its items.

Both category endpoints answer `404` with code `CATEGORY_NOT_FOUND` when the
id does not exist **or belongs to another shop**, so one shop can never confirm
that another shop's category id exists. `GET /categories` includes hidden
categories and orders by `sortOrder`, so an owner can bring them back.

`GET /menu-items` takes an optional `?categoryId=` filter; the category must
belong to the shop (`404 CATEGORY_NOT_FOUND` otherwise). Items come back grouped
in the shop's category order, then by `sortOrder`, and unavailable items are
included so an owner can bring them back.

`POST /menu-items` body:

```json
{
  "categoryId": "uuid",
  "name": "Kebab",
  "price": 100000,
  "description": "Optional, or null",
  "imageUrl": "https://example.com/kebab.jpg",
  "isAvailable": true,
  "sortOrder": 1
}
```

Only `categoryId`, `name`, and `price` are required. `price` is an **integer**
in the shop's currency unit (never a float; an order copies the menu price at
order time, so a later menu edit never changes an old order). Without
`sortOrder` the item is appended to the end of its category.

`PATCH /menu-items/:id` accepts any combination of `categoryId`, `name`,
`price`, `description`, `imageUrl`, `isAvailable`, and `sortOrder` (at least
one). Send `description` or `imageUrl` as `null` to clear them. Moving an item
to a category that belongs to another shop answers `404 CATEGORY_NOT_FOUND`,
and an item id from another shop answers `404 MENU_ITEM_NOT_FOUND`.

## Orders (admin)

| Method | Path                 | Roles          | Description                                               |
| ------ | -------------------- | -------------- | --------------------------------------------------------- |
| POST   | `/orders`            | owner, cashier | Create an order with its items                            |
| GET    | `/orders`            | any            | List orders, newest first; filter by status, source, time |
| GET    | `/orders/:id`        | any            | Order details with items and payments                     |
| PATCH  | `/orders/:id/status` | owner, cashier | Change order status; any listed role may set any status   |

Create order request:

```json
{
  "customerName": "Optional",
  "customerPhone": "Optional, needed for SMS",
  "note": "Optional",
  "items": [{ "menuItemId": "uuid", "quantity": 2, "note": "no onions" }]
}
```

The server looks up prices from the menu and calculates subtotal, tax, and total. The client never sends prices — any `price` in the body is ignored.

Rules:

- `price` is an integer in the shop's currency unit. Tax is `subtotal * shops.settings.tax_percent / 100`, rounded to an integer; a shop with no valid `tax_percent` is not taxed.
- Every `menuItemId` must exist **in this shop** and be available: unknown or foreign ids answer `404 MENU_ITEM_NOT_FOUND`, a hidden item answers `409 ITEM_UNAVAILABLE`, and the same `menuItemId` twice in one order is a `400`.
- Each order gets a human-friendly `number` starting at 1 **per shop** (`in_store` source in Version 1), and `status: new`, `paymentStatus: unpaid`.
- The response is the full order: the summary fields plus `items` (with `name` and `unitPrice` frozen at order time) and `payments` (empty until payments exist).

List query parameters (all optional, filters combine):

| Param    | Value                                                 | Notes                                   |
| -------- | ----------------------------------------------------- | --------------------------------------- |
| `status` | `new`, `preparing`, `ready`, `completed`, `cancelled` |                                         |
| `source` | `in_store`, `online`                                  |                                         |
| `from`   | ISO 8601 instant with offset, inclusive               | `2026-11-19T00:00:00%2B03:30`           |
| `to`     | ISO 8601 instant with offset, exclusive               | the client sends the local day it means |
| `limit`  | 1–200, default 50                                     |                                         |
| `offset` | 0 or more, default 0                                  |                                         |

The list returns summaries only (no `items` or `payments`); fetch one order for the detail. `PATCH /orders/:id/status` sets `status` only and never changes `paymentStatus`. An id from another shop answers `404 ORDER_NOT_FOUND` on every order endpoint.

## Payments (admin)

Version 1: only the manual endpoint and the list endpoint. The payment link endpoints are Later (L1 and L2).

| Method | Path                            | Roles          | Description                                  |
| ------ | ------------------------------- | -------------- | -------------------------------------------- |
| POST   | `/orders/:id/payments/manual`   | owner, cashier | Staff records a cash or card machine payment |
| POST   | `/orders/:id/payments/link`     | owner, cashier | Create a PSP payment and return its link     |
| POST   | `/orders/:id/payments/link/sms` | owner, cashier | Send the payment link to the customer by SMS |
| GET    | `/orders/:id/payments`          | any            | List payments for an order                   |

`POST /orders/:id/payments/manual` body:

```json
{ "method": "cash" }
```

`method` is `cash` or `manual_card` — the Version 1 methods; `pos`, `link`,
and `online` arrive with their later steps. There is deliberately **no
`amount` field**: the server charges the order's own total (invariant 3,
decision 017), so a payment can never disagree with the order it pays for.
The response is the payment (`201`):

```json
{
  "id": "uuid",
  "method": "cash",
  "amount": 110000,
  "status": "paid",
  "createdAt": "2026-11-23T10:00:00.000Z",
  "paidAt": "2026-11-23T10:00:00.000Z"
}
```

The row is created with `status: paid`, `paidAt` set, and `createdBy` equal
to the logged-in user; the order's `paymentStatus` flips to `paid` in the
same transaction.

Rules:

- The order must exist in this shop: an unknown or foreign id answers
  `404 ORDER_NOT_FOUND`.
- Paying an order that is already paid answers `409 ORDER_ALREADY_PAID`.
- Paying a cancelled order answers `409 ORDER_CANCELLED`.
- Two simultaneous recordings are safe: exactly one succeeds, the other gets
  `409 ORDER_ALREADY_PAID`.

`GET /orders/:id/payments` lists the order's payments oldest first, and is
empty while the order is unpaid.

## Payment callbacks (PSP) - Later (L2)

| Method      | Path                           | Description                                                                                   |
| ----------- | ------------------------------ | --------------------------------------------------------------------------------------------- |
| GET or POST | `/payments/callback/:provider` | PSP returns here after payment. The server verifies with the PSP before marking anything paid |

## Receipts

Version 1: receipt data for owner and cashier, and the public receipt page. Sending by SMS is Later (L1).

| Method | Path                      | Roles          | Description                  |
| ------ | ------------------------- | -------------- | ---------------------------- |
| GET    | `/orders/:id/receipt`     | owner, cashier | Receipt data for an order    |
| POST   | `/orders/:id/receipt/sms` | owner, cashier | Send the receipt link by SMS |
| GET    | `/public/receipts/:token` | public         | Public receipt page data     |

## Public storefront - Later (L3)

| Method | Path                         | Description                                                     |
| ------ | ---------------------------- | --------------------------------------------------------------- |
| GET    | `/public/shops/:slug`        | Shop info: name, hours, contact                                 |
| GET    | `/public/shops/:slug/menu`   | Categories and available items                                  |
| POST   | `/public/shops/:slug/orders` | Place an online order, returns the order and a payment redirect |
| GET    | `/public/orders/:token`      | Order status by tracking token                                  |

## Shops - Later (L6)

No `/shops` endpoints in Version 1. The shop is resolved from the token or the shop slug, so the module only reads the `shops` table from inside other modules (see [architecture.md](architecture.md)).

| Method | Path        | Roles                                 | Description                         |
| ------ | ----------- | ------------------------------------- | ----------------------------------- |
| POST   | `/shops`    | platform admin (role not defined yet) | Create a shop and its owner account |
| GET    | `/shops/me` | any                                   | Current shop profile and settings   |
| PATCH  | `/shops/me` | owner                                 | Edit shop profile and settings      |
| GET    | `/shops`    | platform admin (role not defined yet) | List every shop                     |

## Rules for changing the API

1. Additive changes (new fields, new endpoints) are safe. Removing or renaming needs a new version path.
2. Every new endpoint gets an entry here or in the OpenAPI spec before it is merged.
3. Every admin endpoint must apply tenant scoping and role checks, and have a test for both.
