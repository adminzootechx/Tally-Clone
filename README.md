# Bahi

Bahi is a multi-tenant, India-first accounting API. It keeps a double-entry ledger per company (groups, ledgers, vouchers with gap-free numbering, bill-wise outstanding, an audit/edit log) with row-level security isolating organisations, and serves the core reports (trial balance, P&L, balance sheet, day book, ledger statements) plus dashboard data. Stack: NestJS, Kysely, PostgreSQL 16.

## Prerequisites

Node >= 22, pnpm, Docker.

## Setup

```sh
pnpm i
docker compose up -d db minio
cp .env.example .env
pnpm db:migrate
pnpm dev            # http://localhost:3000/api/v1/health
```

`bahi_app` (the runtime DB role) is created without a password; `pnpm db:migrate` sets it from
`BAHI_APP_PASSWORD` (see `.env.example`, dev value only) and it must match the password in `DATABASE_URL`.

## Testing

```sh
docker compose up -d db-test
pnpm test           # runs apps/api and packages/shared suites
```

## Layout

- `apps/api` - NestJS API, migrations (`src/db`), e2e specs (`test/`)
- `packages/shared` - shared money/decimal helpers and types
- `docs/superpowers/specs` - product spec; `docs/superpowers/plans` - implementation plans
- `docs/design` - UI wiring doc (API-to-screen mapping); `design/` - design system canvas

## API overview (`/api/v1`)

- `auth` - signup, login, logout; `me`
- `companies` - create/get/update, edit-log; `companies/:id/members`
- `companies/:id/groups` and `.../ledgers` - chart of accounts (plus ledger search and open bills)
- `companies/:id/vouchers` - create (requires `Idempotency-Key`), update (`If-Match`), cancel, list, get
- `companies/:id/reports` - outstanding, trial-balance, profit-loss, balance-sheet, day-book, group-summary; `ledgers/:id/statement`
- `companies/:id/dashboard` - liquidity, receivables, payables, pnl-trend, header
- `health`
