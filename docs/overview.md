# Overview

## What this is

A multi-tenant restaurant platform made of a backend API and an admin web app (PWA), plus a separate public storefront for online ordering. It first runs the restaurant where the developer works, doubles as a portfolio project, and is designed so other shops can use it later.

## Approach

Build a small version that works end to end in the restaurant first, then expand it one layer at a time. See [roadmap.md](roadmap.md) for the steps.

|                      | Included                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Version 1**        | Staff login, menu management, walk-in orders, order status, manual payment recording (cash or card machine), digital receipt, deployed on a server and piloted in the restaurant |
| **Later (in order)** | SMS receipts and payment links, online payment through a PSP (Shaparak), public storefront, thermal printing, POS integration, multi-shop features and selling the platform      |

Kept from day one because they are cheap now and painful later: `shop_id` on every table except `shops`, and payment, SMS, and printing behind small interfaces.

## Goals

- Let staff enter walk-in orders from any device, save them to the database, and record payment.
- Give shop owners an admin panel to manage the menu, orders, and basic sales reports.
- Later: let customers browse the menu and order online, paying through a Shaparak-connected payment provider (PSP).
- Later: keep the platform sellable, with every shop's data isolated and settings per shop.

## Non-goals for Version 1

- Many separate network microservices. The backend is one modular monolith.
- A native mobile app. The admin app is a responsive PWA that works on phone, tablet, and PC. It is not phone-first.
- Online storefront, PSP payments, SMS, thermal printing, POS integration, and multi-shop screens. These come later.

## Users and roles

| Role     | Who                    | Typical actions                                       |
| -------- | ---------------------- | ----------------------------------------------------- |
| Owner    | Shop owner             | Everything, including menu, prices, settings, reports |
| Cashier  | Front-of-house staff   | Create orders, record payment, show receipts          |
| Kitchen  | Kitchen staff          | View orders, change status (preparing, ready)         |
| Customer | Public visitor (later) | Browse menu, place and pay for online orders          |

## Core flows

**In-store order (Version 1)**

1. Staff logs into the admin app on any device (phone, tablet, or PC).
2. Staff enters the customer's order (for example a pizza), which is saved to the database.
3. Staff records the payment (cash or card machine) on the order.
4. A digital receipt with a shareable link is available for the order.

Later additions to this flow: payment link and receipt by SMS, POS integration, and optional thermal printing.

**Online order (Later)**

1. Customer opens the storefront and builds a cart.
2. Customer pays through the PSP checkout.
3. The order appears in the admin app for staff.

## Tech stack

| Layer              | Choice                                                                              |
| ------------------ | ----------------------------------------------------------------------------------- |
| Language           | TypeScript everywhere                                                               |
| Backend            | Fastify with Zod                                                                    |
| Database           | PostgreSQL with Prisma                                                              |
| Admin app          | Vue 3, Vite, Vue Router, Pinia, `vite-plugin-pwa`; built by the front end developer |
| Storefront (later) | Nuxt                                                                                |
| Cache              | Redis (not needed in Version 1)                                                     |
| Payments (later)   | A PSP with Shaparak access (to be chosen)                                           |
| SMS (later)        | An SMS provider (to be chosen)                                                      |

## Open questions

Needed for Version 1:

- Front end details to agree with the front end developer: component library, design approach, UI language, and calendar.
- Does the owner approve running the pilot and using the restaurant's name and menu?

Needed later:

- Which SMS provider sends receipts and payment links?
- Which PSP, and does the owner agree to a merchant account?
- Which thermal printer model, and how does it connect (USB, Bluetooth, LAN/WiFi)?
- Which POS device does the restaurant use, and does the vendor offer an SDK or local protocol?
