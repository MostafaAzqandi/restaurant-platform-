# Data Model

Status: Draft. Update this file in the same commit as any schema change.

## Conventions

- Every table except `shops` has a `shop_id` column. Every query must filter by it.
- IDs are `text` columns holding UUID format strings (Prisma `String @default(uuid())`). Timestamps are stored in UTC.
- Money is stored as an integer in the shop's currency unit. Each shop chooses `rial` or `toman` when it is created (decision 011), and every money column for that shop is read and displayed in that unit.
- Prices on orders are copied from the menu at the time of ordering, so later menu edits never change old orders.

## Version 1 scope

Version 1 uses all tables below, but with fewer features: payments are recorded manually (`cash` or `manual_card`), receipts are digital only, and shop settings stay minimal. The other payment methods, provider fields, and settings keys are added with their later steps.

## Tables

### shops

| Column     | Type        | Notes                                                             |
| ---------- | ----------- | ----------------------------------------------------------------- |
| id         | text        | UUID format; primary key                                          |
| name       | text        | Display name                                                      |
| slug       | text        | Unique; used in storefront URLs                                   |
| phone      | text        |                                                                   |
| address    | text        |                                                                   |
| currency   | enum        | `rial` or `toman`; set when the shop is created, see decision 011 |
| settings   | jsonb       | Per-shop settings, see below                                      |
| created_at | timestamptz |                                                                   |
| updated_at | timestamptz | Auto-updated on every change                                      |

Settings keys (draft, each added with the feature that needs it): `printing_enabled`, `tax_percent`, `opening_hours`, `branding`, `psp` (provider name; credentials are stored encrypted or in a secrets store, never in plain text).

### users

| Column        | Type        | Notes                        |
| ------------- | ----------- | ---------------------------- |
| id            | text        | UUID format                  |
| shop_id       | uuid        |                              |
| name          | text        |                              |
| phone         | text        | Unique across all shops      |
| password_hash | text        | Never store plain passwords  |
| role          | enum        | `owner`, `cashier`           |
| is_active     | boolean     |                              |
| created_at    | timestamptz |                              |
| updated_at    | timestamptz | Auto-updated on every change |

### categories

| Column     | Type        | Notes                        |
| ---------- | ----------- | ---------------------------- |
| id         | text        | UUID format                  |
| shop_id    | uuid        |                              |
| name       | text        |                              |
| sort_order | int         |                              |
| is_active  | boolean     |                              |
| created_at | timestamptz |                              |
| updated_at | timestamptz | Auto-updated on every change |

### menu_items

| Column       | Type        | Notes                        |
| ------------ | ----------- | ---------------------------- |
| id           | text        | UUID format                  |
| shop_id      | uuid        |                              |
| category_id  | uuid        |                              |
| name         | text        |                              |
| description  | text        |                              |
| price        | integer     | In the shop's currency unit  |
| image_url    | text        | Optional                     |
| is_available | boolean     | Hide without deleting        |
| sort_order   | int         |                              |
| created_at   | timestamptz |                              |
| updated_at   | timestamptz | Auto-updated on every change |

### orders

| Column         | Type        | Notes                                                 |
| -------------- | ----------- | ----------------------------------------------------- |
| id             | text        | UUID format                                           |
| shop_id        | uuid        |                                                       |
| number         | int         | Human-friendly, unique per shop                       |
| source         | enum        | `in_store`, `online`                                  |
| status         | enum        | `new`, `preparing`, `ready`, `completed`, `cancelled` |
| payment_status | enum        | `unpaid`, `paid`, `refunded`                          |
| customer_name  | text        | Optional                                              |
| customer_phone | text        | Optional; needed for SMS                              |
| note           | text        |                                                       |
| subtotal       | integer     |                                                       |
| tax            | integer     |                                                       |
| total          | integer     |                                                       |
| created_by     | uuid        | User id for in-store orders; null for online          |
| created_at     | timestamptz |                                                       |
| updated_at     | timestamptz |                                                       |

### order_items

| Column        | Type        | Notes                        |
| ------------- | ----------- | ---------------------------- |
| id            | text        | UUID format                  |
| shop_id       | uuid        |                              |
| order_id      | uuid        |                              |
| menu_item_id  | uuid        |                              |
| name_snapshot | text        | Item name at order time      |
| unit_price    | integer     | Price at order time          |
| quantity      | int         |                              |
| note          | text        | For example "no onions"      |
| created_at    | timestamptz |                              |
| updated_at    | timestamptz | Auto-updated on every change |

### payments

| Column       | Type        | Notes                                                                                             |
| ------------ | ----------- | ------------------------------------------------------------------------------------------------- |
| id           | text        | UUID format                                                                                       |
| shop_id      | uuid        |                                                                                                   |
| order_id     | uuid        |                                                                                                   |
| method       | enum        | Version 1: `cash`, `manual_card`. Later: `pos`, `link`, `online`                                  |
| provider     | text        | PSP name, if any (later)                                                                          |
| provider_ref | text        | PSP reference; unique per provider (later)                                                        |
| amount       | integer     |                                                                                                   |
| status       | enum        | `pending`, `paid`, `failed`, `cancelled`, `refunded`                                              |
| created_by   | uuid        | Staff user who recorded it; null for online payments                                              |
| created_at   | timestamptz |                                                                                                   |
| paid_at      | timestamptz | Version 1: set when staff records the payment. Later: set only after server-side PSP verification |

### receipts

| Column       | Type        | Notes                                     |
| ------------ | ----------- | ----------------------------------------- |
| id           | text        | UUID format                               |
| shop_id      | uuid        |                                           |
| order_id     | uuid        |                                           |
| public_token | text        | Long random string for the shareable link |
| created_at   | timestamptz |                                           |
| updated_at   | timestamptz | Auto-updated on every change              |

A receipt row is created at the same time as its order, so every order always has exactly one receipt and its shareable link works immediately.

## Relationships

- A shop has many users, categories, menu items, orders, payments, and receipts.
- A category has many menu items.
- An order has many order items, many payments (retries, split payments), and one receipt.

## Tenant isolation rules

1. The shop is taken from the authenticated user (admin) or the shop slug (storefront), never from a request body field.
2. Every repository or service method receives `shop_id` and applies it in the query.
3. Automated tests must prove that shop A cannot read or change shop B's data.

## Indexes (as created by the migration)

- `orders (shop_id, created_at desc)`
- `orders (shop_id, status)`
- `orders (shop_id, number)` unique
- `menu_items (shop_id, category_id)`
- `users (phone)` unique
- `users (shop_id)`
- `categories (shop_id)`
- `payments (provider, provider_ref)` unique
- `payments (shop_id, order_id)`
- `receipts (public_token)` unique
- `receipts (order_id)` unique
- `receipts (shop_id)`
- `order_items (shop_id, order_id)`
