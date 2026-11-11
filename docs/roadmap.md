# Roadmap

Approach: build a small version that works end to end in the restaurant first, then add one layer at a time. Tick items as they are finished. Every step also includes keeping its docs up to date.

Last updated: 2026-11-11

# Version 1 - usable on a real shift

Goal: staff can log in, manage the menu, take walk-in orders, record payment manually, and show a digital receipt, all running on a server and tested in the restaurant.

Kept from day one because they are cheap now and painful later: `shop_id` on every table except `shops`, and payment, SMS, and printing behind small interfaces. Not built yet: multi-shop screens, online storefront, PSP, SMS, printing, POS.

## Step 1 - Setup

- [x] Backend stack chosen: TypeScript, Fastify, Zod, PostgreSQL, Prisma (no Redis in Version 1)
- [x] Front end stack chosen: Vue 3 with Vite, built by the front end developer; Nuxt for the storefront later
- [ ] Agree front end details with the front end developer: component library, design approach, UI language, calendar
- [x] Working name chosen: `restaurant-platform` (can be renamed later)
- [x] Create the Git repository
- [x] Set up the local environment: Node, PostgreSQL 17 (installed directly; `docker-compose.yml` kept as an optional alternative)
- [x] Set up linting, formatting, and environment variable handling
- [x] Write a short README describing the project and how to run it
- [x] Docs: move this `docs/` folder into the repository and fill in `overview.md`

## Step 2 - Data model

- [ ] Design the Version 1 tables: shops, users, categories, menu items, orders, order items, payments, receipts
- [ ] Add `shop_id` to every table except `shops` and plan how queries are scoped by it
- [ ] Define order statuses (new, preparing, ready, completed, cancelled) and payment statuses
- [ ] Write the Prisma schema and run the first migration
- [ ] Add seed data: one demo shop with a sample menu
- [ ] Docs: update `data-model.md` to match the real schema

## Step 3 - Backend core

- [ ] Authentication: login, password hashing, JWT (chosen over session tokens, see decision 010)
- [ ] Roles and permissions (owner, cashier, kitchen)
- [ ] Tenant scoping: every request resolves the shop and filters data by `shop_id`
- [ ] Menu API: categories and items (create, edit, hide, price)
- [ ] Orders API: create an order, add items, change status, list and filter orders
- [ ] Input validation and consistent error responses
- [x] Structured logging with pino, one instance shared with Fastify (decision 014)
- [ ] Automated tests for auth, tenant isolation, and order flow
- [ ] API documentation (OpenAPI/Swagger)
- [ ] Docs: update `api.md` and add decision-log entries for choices made

## Step 4 - Admin app

- [ ] Agree the Version 1 API contract (OpenAPI spec) with the front end developer before starting
- [ ] Create the admin app as a responsive PWA (installable, works on phone, tablet, and PC)
- [ ] Login screen and role-based navigation
- [ ] Order entry screen: menu grid, cart, item notes, total
- [ ] Orders list with status changes
- [ ] Menu management screen: add, edit, hide items and change prices
- [ ] Basic sales summary (orders and revenue per day)

## Step 5 - Manual payment and digital receipt

- [ ] Manual payment: staff records cash or card machine payment on an order
- [ ] Receipt data model: one structure that will later feed screen, SMS, and printer outputs
- [ ] Digital receipt page with its own shareable link
- [ ] Docs: update `data-model.md` and `api.md` for payments and receipts

## Step 6 - Deploy and pilot

- [ ] Choose hosting for the backend and database
- [ ] Set up production environment variables and secrets safely
- [ ] Domain name and HTTPS
- [ ] Automated database backups and a tested restore
- [ ] Basic logging and error monitoring
- [ ] Get the restaurant owner's approval to run the pilot
- [ ] Pilot in the restaurant with real staff for a short period
- [ ] Collect feedback and fix the top issues
- [ ] Docs: complete every `TODO` in `deployment.md`

# Later - one layer at a time, in this order

Each item below becomes its own small plan when Version 1 is working. Order can change based on what the restaurant needs most.

## L1 - SMS payment link and receipts

- [ ] Choose an SMS provider
- [ ] Send the digital receipt link by SMS
- [ ] Docs: record the provider in `decision-log.md`

## L2 - Online payment through a PSP (Shaparak)

- [ ] Choose a PSP and ask the restaurant owner about a merchant account
- [ ] Payment service module behind the `PaymentProvider` interface
- [ ] Payment link flow: create payment, redirect, callback, verify, mark the order paid
- [ ] Send the payment link by SMS
- [ ] Handle failed, cancelled, and duplicate payments safely
- [ ] Test the whole flow in the PSP sandbox
- [ ] Docs: record the PSP choice in `decision-log.md` and fill in the PSP variables in `deployment.md`

## L3 - Public storefront

- [ ] Public API endpoints: menu, restaurant info, create online order, order status
- [ ] Storefront app: home, menu, cart, checkout
- [ ] Online payment through the PSP checkout and callback
- [ ] Order confirmation page and tracking by link
- [ ] New online orders appear in the admin app (polling first, WebSocket or SSE later)
- [ ] SEO basics, fast mobile loading, and branding for the restaurant
- [ ] Make the storefront portfolio-ready: clean design, short case study, screenshots
- [ ] Docs: update `api.md` public endpoints and write the portfolio case study

## L4 - Thermal printing (optional per shop)

- [ ] "Printing enabled" setting per shop, and a manual "print receipt" button per order
- [ ] Print layout for an 80mm thermal printer (customer copy and restaurant copy)
- [ ] Printing method: choose after confirming the printer model and connection (USB, Bluetooth, or LAN/WiFi)
- [ ] Put printing behind a `printReceipt(receipt: ReceiptData)` interface
- [ ] Test printing on the real printer
- [ ] Docs: record the printing method in `decision-log.md` and `architecture.md`

## L5 - POS device integration

- [ ] Find out which POS device the restaurant uses and what the vendor offers (SDK or local protocol)
- [ ] Decide whether real integration is worth it, or whether manual confirmation is enough
- [ ] Docs: record the outcome in `decision-log.md`

## L6 - Multi-shop features and selling the platform

- [ ] Shop onboarding: create a shop, owner account, and default settings
- [ ] Per-shop settings screen (PSP credentials, printing, tax, hours, branding)
- [ ] Review tenant isolation tests and security before a second shop uses it
- [ ] Decide the business model (subscription, setup fee, or a share of online orders)
- [ ] Docs: user guide for shop owners and staff (create `staff-guide.md` and add it to the docs index)

# Open questions

Needed for Version 1:

- [ ] Front end details with the front end developer: component library, design approach, UI language, calendar
- [ ] Does the owner approve running the pilot and using the restaurant's name and menu?

Needed later:

- [ ] Which SMS provider? Affects L1
- [ ] Which PSP, and does the owner agree to a merchant account? Affects L2
- [ ] Which thermal printer model, and how does it connect (USB, Bluetooth, LAN/WiFi)? Affects L4
- [ ] Which POS device, and does the vendor offer an SDK or local protocol? Affects L5
