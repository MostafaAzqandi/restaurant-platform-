# Restaurant Platform - Documentation

A multi-tenant restaurant platform (API plus admin PWA) with a separate public storefront. It first runs one restaurant and is designed to be sold to other shops later.

Last updated: 2026-12-05

## Current stage

Version 1, Step 3 (backend core) complete; Step 4 (admin app) is next. See [roadmap.md](roadmap.md) for what is done and what is next.

## Index

| File                               | What it covers                                        | Update when                          |
| ---------------------------------- | ----------------------------------------------------- | ------------------------------------ |
| [overview.md](overview.md)         | Goals, scope, users, stack                            | Scope or stack changes               |
| [architecture.md](architecture.md) | How the parts fit together                            | A new module or integration is added |
| [decision-log.md](decision-log.md) | Why each major choice was made                        | Every time a major decision is made  |
| [data-model.md](data-model.md)     | Tables, fields, tenant scoping                        | The schema changes                   |
| [api.md](api.md)                   | Endpoint reference (draft)                            | An endpoint is added or changed      |
| [deployment.md](deployment.md)     | Environments, env vars, backups, restore              | Hosting or config changes            |
| [roadmap.md](roadmap.md)           | Version 1 and later steps, as a checklist to tick off | Every time a task is finished        |

## Status labels

- **Accepted**: decided, build on it.
- **Proposed**: suggested, not yet confirmed.
- **Draft**: written ahead of the code, expect changes.

## Rules for keeping docs useful

1. Write the decision-log entry on the day a decision is made.
2. Update the data model doc in the same commit as any schema change.
3. Never put real secrets, passwords, or API keys in any doc.
4. When a doc and the code disagree, fix the doc in the same pull request.
