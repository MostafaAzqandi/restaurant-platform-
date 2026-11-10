# AGENTS.md

## What this is

Multi-tenant restaurant platform. Fastify + Zod + Prisma + PostgreSQL modular
monolith; Vue 3 admin PWA built separately; Nuxt storefront later.
Start at `docs/README.md` — it indexes every doc.

## Commands

- `npm run dev`        tsx watch, no build step
- `npm run typecheck`  tsc --noEmit — run before you finish
- `npm run build`      emit to dist/
- `npm start`          run compiled output

## Git workflow

- **One commit per change.** A feature, a fix, and a doc update each get their
  own commit. Never bundle unrelated changes into one commit.
- **The developer reviews and understands every change before it is committed.**
  Do not run `git commit` uninvited. Show what changed and why, then wait for
  approval.
- Use conventional prefixes: `feat:`, `fix:`, `docs:`, `refactor:`, `chore:`.

## Invariants (do not break these)

1. **Tenant isolation.** Every table except `shops` has `shop_id`; every query
   filters by it. The shop comes from the auth token or the URL slug — never
   from a request body field.
2. **Money is integers**, in the shop's own `currency` (`rial` | `toman`,
   decision 011). No floats. Never assume a unit.
3. **The server owns prices.** Clients send `menuItemId` + quantity only;
   subtotal, tax, and total are computed server-side.
4. **No secrets in the repo.** Environment variables only; `.env` is gitignored.
5. **Docs move with code.** A schema change updates `docs/data-model.md` in the
   same commit. A new decision gets a `docs/decision-log.md` entry the same day.

## Boundaries

- Modules live in `src/modules/<name>/`: auth, shops, menu, orders, payments,
  receipts.
- PSP, SMS, and printing sit behind interfaces (`docs/architecture.md`). Do not
  implement them before their roadmap step.
- No Redis in Version 1 (decision 005). No `/shops` endpoints until L6.
- Version 1 = login, menu, walk-in orders, status, manual payment, digital
  receipt. Everything else is later — check `docs/roadmap.md` first.
