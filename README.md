# restaurant-platform

A multi-tenant restaurant platform: a Fastify API plus a Vue 3 admin PWA, with a
public storefront later. It first runs one restaurant and is designed to be sold
to other shops.

Status: **Version 1, Step 3 (backend core) complete — next is Step 4 (admin
app)** — see [docs/roadmap.md](docs/roadmap.md).

## Stack

- **Backend:** TypeScript, Fastify, Zod, Prisma, PostgreSQL
- **Frontend:** Vue 3 + Vite admin PWA (built separately), Nuxt storefront later
- **Tooling:** `tsc` for type checking, [oxlint](https://oxc.rs/) for linting, Prettier for formatting
- **Logging:** Pino — structured JSON logs in production, pretty-printed in development

## Prerequisites

- Node.js 24+
- PostgreSQL 17 (installed directly, or through Docker — see below)
- Git

## Quick start

```bash
npm install
cp .env.example .env    # then fill in the values
# start PostgreSQL: native install, or `docker compose up -d`
npm run dev             # start the API
```

See [docs/deployment.md](docs/deployment.md) for the one-time database setup
(creating the `restaurant` role and the `restaurant_platform` database).

## Scripts

| Command                | What it does                        |
| ---------------------- | ----------------------------------- |
| `npm run dev`          | Run the API with hot reload         |
| `npm run build`        | Compile TypeScript to `dist/`       |
| `npm start`            | Run the compiled output             |
| `npm run typecheck`    | Type-check without emitting files   |
| `npm test`             | Run the test suite once with Vitest |
| `npm run test:watch`   | Run the tests in watch mode         |
| `npm run lint`         | Lint with oxlint                    |
| `npm run lint:fix`     | Lint and auto-fix                   |
| `npm run format`       | Format the repository with Prettier |
| `npm run format:check` | Check formatting without writing    |

Tests are integration tests: they call the real app with `app.inject()` and
write to the database from `.env`, so PostgreSQL must be running. Each test
file creates its own fixtures and deletes them again when it finishes.

## Environment variables

Copy `.env.example` to `.env`. The API validates every variable at startup
(`src/config/env.ts`) and, if one is missing or invalid, logs a structured
`fatal` line naming it and exits with code 1. Never commit `.env`.

## Documentation

Everything else lives in [docs/](docs/README.md): architecture, data model, API
reference, decision log, and the roadmap.
