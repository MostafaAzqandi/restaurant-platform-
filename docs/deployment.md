# Deployment and Operations

Status: Draft. Hosting is not chosen yet; fill in the blanks marked `TODO` when it is.

## Environments

| Environment | Purpose                      | Notes                                                           |
| ----------- | ---------------------------- | --------------------------------------------------------------- |
| Local       | Development                  | PostgreSQL 17 installed directly; `docker-compose.yml` optional |
| Staging     | Testing with the PSP sandbox | TODO: decide whether to have one                                |
| Production  | Real restaurant use          | TODO: hosting provider                                          |

## Local setup

Prerequisites: Node.js (LTS), Git, and PostgreSQL 17.

PostgreSQL runs natively on the developer machine (installed with `winget install PostgreSQL.PostgreSQL.17`). `docker-compose.yml` is kept as an optional alternative for CI or another machine; it must use the same database name, role, and password as `DATABASE_URL`.

One-time database setup, matching the credentials in `.env.example`:

```sql
CREATE ROLE restaurant LOGIN PASSWORD 'restaurant';
CREATE DATABASE restaurant_platform OWNER restaurant;
```

Then:

```bash
git clone <repository-url>
cd <project>
cp .env.example .env        # then fill in the values
npm install
npx prisma migrate dev      # create tables
npx prisma db seed          # demo shop and sample menu
npm run dev
```

## Environment variables

Never commit real values. Keep a `.env.example` in the repository with placeholders only.

The API loads `.env` and validates every variable at startup (`src/config/env.ts`). If one is missing or malformed, the process logs a `fatal` line naming the variable and exits with code 1 instead of failing later at the first request.

Version 1 needs only `NODE_ENV`, `PORT`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `LOG_LEVEL`, and `APP_BASE_URL`. The PSP, SMS, and storefront variables are added with their later steps. Redis is not used in Version 1 (see decision 005), so `REDIS_URL` is added only if Redis is adopted later.

| Variable                | Example                               | Description                                        |
| ----------------------- | ------------------------------------- | -------------------------------------------------- |
| `NODE_ENV`              | `production`                          | Environment name                                   |
| `PORT`                  | `3000`                                | API port                                           |
| `DATABASE_URL`          | `postgresql://user:pass@host:5432/db` | PostgreSQL connection                              |
| `JWT_SECRET`            | long random string                    | Signs login tokens                                 |
| `JWT_EXPIRES_IN`        | `1d`                                  | Token lifetime                                     |
| `LOG_LEVEL`             | `info`                                | `fatal`, `error`, `warn`, `info`, `debug`, `trace` |
| `PSP_NAME`              | TODO                                  | Chosen payment provider                            |
| `PSP_MERCHANT_ID`       | TODO                                  | Provider merchant identifier                       |
| `PSP_CALLBACK_BASE_URL` | `https://api.example.com`             | Where the PSP sends users back                     |
| `SMS_PROVIDER`          | TODO                                  | Chosen SMS provider                                |
| `SMS_API_KEY`           | TODO                                  | SMS provider key                                   |
| `APP_BASE_URL`          | `https://admin.example.com`           | Admin app URL                                      |
| `STOREFRONT_BASE_URL`   | `https://shop.example.com`            | Storefront URL                                     |

## Deploying

TODO: fill in after choosing hosting. Document these steps once they exist:

1. How the code gets to the server (CI pipeline or manual).
2. How database migrations run (`npx prisma migrate deploy`).
3. How to restart the app and check it is healthy.
4. How to roll back to the previous version.

## Backups and restore

Backups must be automatic and the restore must be tested before launch.

Create a backup:

```bash
pg_dump --format=custom --file=backup-$(date +%F).dump "$DATABASE_URL"
```

Restore a backup into an empty database:

```bash
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" backup-YYYY-MM-DD.dump
```

Checklist:

- [ ] Daily automatic backup is running
- [ ] Backups are stored somewhere other than the main server
- [ ] A restore has been tested on a copy of the database
- [ ] The retention period is decided (for example 14 daily backups)

## Secrets

- Secrets live only in environment variables or the hosting provider's secret store.
- Rotate `JWT_SECRET` and PSP/SMS keys if anyone who had access leaves or a leak is suspected. Rotating `JWT_SECRET` logs everyone out.
- PSP credentials for each shop are stored encrypted, not in plain text.

## Monitoring

The application writes structured JSON logs with pino (decision 014); development prints them in a readable format through `pino-pretty`. The checklist below is about collecting and alerting on those logs in production, which happens in Step 6.

- [ ] Application logs are collected and searchable
- [ ] Error monitoring is set up and sends alerts
- [ ] A simple health endpoint exists and is checked by an uptime monitor
- [ ] Failed payments and failed SMS sends are logged with the order id

## Incident quick guide

| Symptom                  | First checks                                                            |
| ------------------------ | ----------------------------------------------------------------------- |
| Staff cannot log in      | API health, database connection, `JWT_SECRET` unchanged                 |
| Orders not saving        | API logs, database disk space, migrations applied                       |
| Payment stuck on pending | PSP status page, callback URL reachable, logs for the verify call       |
| SMS not arriving         | SMS provider balance and status, phone number format                    |
| Receipts will not print  | Printer power and connection, print method setting, browser permissions |
