# Decision Log

Each entry records a decision, why it was made, and what follows from it. Add new entries at the bottom and never delete old ones; if a decision changes, add a new entry that supersedes it.

Template:

```markdown
## NNN - Title

Date: YYYY-MM-DD
Status: proposed | accepted | superseded by NNN
Context: Why this came up.
Decision: What we chose.
Consequence: What this means going forward.
```

---

## 001 - Backend runs on a server, not in the shop

Date: 2026-11-07
Status: accepted
Context: The restaurant only has a low-end PC, and the goal is that a small shop owner can run everything without needing a PC. A phone should work, but the app is not phone-first.
Decision: Host the backend in the cloud. The admin app is a responsive PWA that works on a phone, a tablet, or a PC.
Consequence: Printing cannot rely on a local PC, so it needs a browser, Bluetooth, or cloud-print method.

## 002 - Printing is optional, digital receipt comes first

Date: 2026-11-07
Status: accepted
Context: Shops without a PC may not have a printer.
Decision: Every order gets a digital receipt with its own shareable link. Thermal printing is a per-shop setting added after the digital receipt works.
Consequence: Receipt data is one structure that feeds screen, SMS, and printer output.

## 003 - Modular monolith, multi-tenant from day one

Date: 2026-11-07
Status: accepted
Context: The platform should be sellable to other shops, but it is built by one developer.
Decision: One backend with clean internal modules. Every table except `shops` carries `shop_id`. The public storefront is a separate client of the same API.
Consequence: No service-to-service overhead now. Modules can be split out later if needed.

## 004 - Payments go through a PSP, with a manual fallback

Date: 2026-11-07
Status: accepted
Context: Online payments via Shaparak are accessed through a licensed PSP, and POS device integration depends on the device vendor.
Decision: Integrate one PSP behind a `PaymentProvider` interface when its step comes (see 006). Version 1 supports manual payment recording only; SMS payment links and real POS integration come later, after checking the vendor's options.
Consequence: The PSP can be swapped later. The restaurant needs a merchant account with the chosen PSP.

## 005 - Tech stack

Date: 2026-11-07
Status: accepted
Context: The developer is comfortable with SQL and has only worked with Express on the backend. The front end is built by a separate developer experienced with Vue.js. Printers and POS devices do not favor a backend language.
Decision: Backend in TypeScript with Fastify, Zod, PostgreSQL, and Prisma. No Redis in Version 1. Front end in Vue 3 with Vite, Vue Router, Pinia, and `vite-plugin-pwa`, with Nuxt for the public storefront later. The front end details (component library, design) are agreed with the front end developer.
Consequence: Fastify is the closest step from Express and generates the OpenAPI spec from the same Zod schemas used for validation. PostgreSQL is used instead of MongoDB because orders and payments are relational and need transactions. NestJS was considered and skipped because of its learning curve.

## 006 - Build a working Version 1 first, then expand

Date: 2026-11-07
Status: accepted
Context: The project is built by one developer who also studies and works, and the goal is something that works in the restaurant, not a big plan.
Decision: Version 1 is staff login, menu management, walk-in orders, order status, manual payment recording, and a digital receipt, deployed and piloted in the restaurant. Everything else (SMS, PSP payments, storefront, thermal printing, POS integration, multi-shop features) is added later, one layer at a time, in the order listed in the roadmap.
Consequence: `shop_id` on every table except `shops`, and small interfaces for payment, SMS, and printing, are kept from the start. No multi-shop screens or integration code are built before Version 1 works.

## 007 - Responsive PWA, not phone-first

Date: 2026-11-07
Status: accepted
Context: The shop may have no PC, but the app is not meant to be designed around phones only.
Decision: The admin app is a responsive PWA that works on phone, tablet, and PC with no device treated as the main one.
Consequence: Screens are designed to work at different sizes. Printing must not depend on a specific device.

## 008 - API-first split: one developer builds the backend, another builds the front end

Date: 2026-11-07
Status: accepted
Context: The developer is comfortable with SQL and prefers backend work. The front end is built by a separate developer.
Decision: The backend publishes an OpenAPI spec as the contract. The front end is built against that spec, using mock data until the real endpoints exist.
Consequence: The API contract for Version 1 must be agreed before Step 4 starts. The front end framework is agreed with the front end developer, not fixed in advance.

## 009 - Working name: restaurant-platform

Date: 2026-11-07
Status: accepted
Context: A name is not urgent and checking domains and handles takes time.
Decision: Use `restaurant-platform` as the project and repository name for now.
Consequence: The name can be changed later, ideally before the first public release or a second shop uses it.

## 010 - JWT for authentication

Date: 2026-11-10
Status: accepted
Context: Step 3 of the roadmap listed "JWT or session tokens" as an open choice, while `deployment.md` already required `JWT_SECRET` and `JWT_EXPIRES_IN`, and the data model has no sessions table.
Decision: Use stateless JWTs signed with `JWT_SECRET`. A token carries the user id, the shop id, and the role, so tenant scoping and role checks can be made without a database lookup.
Consequence: `JWT_SECRET` and `JWT_EXPIRES_IN` are required from the first deploy. A token cannot be revoked before it expires, so `JWT_EXPIRES_IN` controls how long a logged-out or leaked token stays valid, and rotating `JWT_SECRET` logs everyone out. Moving to server-side sessions later would add a sessions table and change only the auth module.

## 011 - Each shop chooses its own currency

Date: 2026-11-10
Status: accepted
Context: Money is stored as an integer, so every price depends on knowing whether the shop works in Rial or Toman. The data model only said to "decide once" and did not say who decides or where the choice is stored.
Decision: The shop owner chooses `rial` or `toman` when the shop is created. The choice is a `currency` column on `shops`, not a key in `shops.settings`, because every money column in that shop depends on it. The API returns the currency with shop and order data, so clients never assume a unit.
Consequence: 1 Toman is 10 Rial, so the same physical price is a different integer in each unit. Switching a shop's currency later would mean converting every menu price and leaving old orders ambiguous, so the value is fixed once set and changing it is a manual migration, not a settings toggle. Receipts, SMS messages, and print output must carry the unit.

## 012 - Receipt data is a Zod schema, not a table

Date: 2026-11-10
Status: accepted
Context: Decision 002 requires one receipt structure to feed the screen, the SMS message, and the printer. The structure was referenced as `ReceiptData` in `architecture.md` but never defined, which left open whether it should be persisted as a table.
Decision: `ReceiptData` is a Zod schema assembled by a builder function from `shops`, `orders`, `order_items`, and `payments`. It is never stored. `GET /orders/:id/receipt` returns its parsed shape, and the SMS text and the 80mm print layout are derived from that same value.
Consequence: There is no second copy to keep in sync, because every field already lives in a table and `order_items` carries `name_snapshot` and `unit_price`, so historical orders never change. The schema must include the shop currency unit (decision 011) or SMS and print output would silently assume one. `ReceiptPrinter.printReceipt` receives a `ReceiptData`, not an order.

## 013 - oxlint and Prettier, with Zod-validated environment variables

Date: 2026-11-11
Status: accepted
Context: Step 1 of the roadmap required linting, formatting, and environment variable handling. The usual TypeScript choice, `typescript-eslint`, declares a peer dependency on `typescript >=4.8.4 <6.1.0` while this project uses TypeScript 7.0.2, so installing it fails with `ERESOLVE`; its canary build depends on an `@typescript/native` package that does not exist on npm.
Decision: Lint with oxlint, which parses TypeScript itself and does not depend on the installed TypeScript version. Format with Prettier. Validate environment variables with `dotenv` plus a Zod schema in `src/config/env.ts`, so a missing or malformed variable stops the process at startup with a message naming the variable.
Consequence: `npm run lint` and `npm run format:check` must pass before every commit, and `npm run typecheck` stays the type-level check because oxlint has no type-aware rules. If `typescript-eslint` gains TypeScript 7 support, type-aware linting (for example catching floating promises) can be added on top without replacing anything.

## 014 - Pino for structured logging

Date: 2026-11-11
Status: accepted
Context: Step 6 of the roadmap requires logs that are collected and searchable, and the API will need request logs carrying a request id and the shop id. Logging with `console.log` would have to be replaced later, and Fastify's own logger is pino in any case.
Decision: Use pino from the start, through the single instance in `src/lib/logger.ts`. Development prints human-readable output through `pino-pretty`; every other environment writes one JSON object per line. The level comes from `LOG_LEVEL` (default `info`). Step 3 passes this same instance to Fastify, and modules log the shop id with `logger.child({ shopId })` instead of repeating it in every line. The environment check in `config/env.ts` reports failures through this same logger, so a start with a bad configuration produces a structured `fatal` line instead of a bare console message. Because of that the dependency points one way only (`config/env.ts` imports `lib/logger.ts`), and `.env` is loaded by `config/load-env.ts`, which both of them import.
Consequence: `pino-pretty` stays a development dependency and is only referenced inside the development branch of the logger, so it is never loaded in production. This decision fixes the log format only; log collection, alerting, and the health endpoint remain in Step 6.

## 015 - Password hashing with scrypt (Node built-in)

Date: 2026-11-16
Status: accepted
Context: Step 3 needs password hashing for `POST /auth/login`. Options considered: bcrypt (needs native build tools, fails in some CI/Windows setups), argon2 (native dependency), scrypt (Node built-in `node:crypto`, no native deps). The project already avoids native dependencies where possible (decision 005: no Redis; password hashing was raised as needing a non-native choice).
Decision: Use scrypt from Node's built-in `node:crypto` (no extra dependency). Stored format `scrypt$N$r$p$salt$hash` with salt and hash in base64, cost N=16384, block size r=8, parallelization p=1, keylen=64 — the parameters live next to the hash so raising cost later only affects new hashes while old rows still verify. Verification uses `timingSafeEqual` and fails closed (returns false, never throws) for malformed rows. Demo seed password `demo1234` for both users, printed on seed; development-only, never production.
Consequence: No `bcrypt`/`argon2` native module to install or rebuild on Node upgrades. Hashes are memory-hard (OWASP floor for scrypt). Existing placeholder hashes in the seed are replaced with real scrypt hashes on re-seed.

## 016 - Order lists filter by time range, not by a calendar date

Date: 2026-11-19
Status: accepted
Context: `docs/api.md` described `GET /orders` as filtering by "status, date, source", but a single `date=YYYY-MM-DD` parameter has to be interpreted against some timezone, and shops store no timezone (the schema has `shops.currency` and `shops.settings` only). The restaurant runs at UTC+3:30, so interpreting a date as a UTC day would report the wrong "today" between 00:00 and 03:30 local time, and adding a timezone column just for this would be a schema change for one filter.
Decision: `GET /orders` takes `from` and `to` as ISO 8601 instants with an explicit offset (`2026-11-19T00:00:00+03:30` or `...Z`), `from` inclusive and `to` exclusive. The client converts its local day into that range, so the server never needs to know a timezone. `docs/api.md` was updated from "date" to a time range.
Consequence: No timezone column or migration in Version 1, and a per-shop timezone setting can be added later without changing this contract. Callers must send full instants — a bare date string is rejected with 400 because it is not an instant. Day-based grouping (a sales-per-day summary) therefore happens in the client until the server needs it, at which point a shop timezone setting becomes the decision that supersedes this one.

## 017 - The manual payment amount comes from the order, not the client

Date: 2026-11-23
Status: accepted
Context: Step 5 needed the request contract for `POST /orders/:id/payments/manual`. `docs/api.md` said only "staff records a cash or card machine payment", and `architecture.md` described recording "a method and the amount", which left open whether the client sends the amount. Invariant 3 says the server owns prices, and Version 1 has no partial payments, discounts, or split payments, so a client-sent amount could only ever disagree with the order total by mistake or tampering.
Decision: The body carries `method` (`cash` or `manual_card`) only. The server sets the payment amount to the order's total, writes the payment row as `paid` with `paid_at` and `created_by` set, and flips the order's `payment_status` in one transaction. Two conflict cases answer `409`: an already-paid order (`ORDER_ALREADY_PAID`) and a cancelled order (`ORDER_CANCELLED`), and a conditional update inside the transaction lets exactly one of two simultaneous recordings win.
Consequence: A payment row can never disagree with the order it pays for, and clients cannot inject their own numbers. Adding partial or split payments later means adding an `amount` field back — a backward-compatible change under the api.md rules — plus a rule for when the order flips to paid, which would supersede this decision. `docs/api.md` and `architecture.md` were updated in the same change because both described the client sending an amount.
