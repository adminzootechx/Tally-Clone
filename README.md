# FileIt

FileIt is a multi-tenant, India-first accounting application (first draft). It keeps a double-entry ledger per company (groups, ledgers, vouchers with gap-free numbering, bill-wise outstanding, an audit/edit log) with row-level security isolating organisations, and serves the core reports (trial balance, P&L, balance sheet, day book, ledger statements) plus dashboard data. GST invoices, purchase bills and notes post through the same ledger; stock is valued by average or FIFO and flows into the statements as closing stock. Stack: NestJS, Kysely, PostgreSQL 16, React.

## Prerequisites

Node >= 22, pnpm, Docker.

## Setup

```sh
pnpm i
docker compose up -d db db-test
cp .env.example .env
pnpm db:migrate
pnpm dev            # API:     http://localhost:3000/api/v1/health
pnpm dev:web        # screens: http://localhost:5173 (second terminal)
node apps/api/scripts/seed-demo.mjs   # optional made-up company; the sign-in is at the top of that file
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
- `apps/web` - React screens (top navigation, desktop and phone)
- `packages/shared` - all arithmetic: money, GST, credit set-off, TDS, stock valuation; used by the API and the screens
- `docs/superpowers/specs` - product spec; `docs/superpowers/plans` - implementation plans
- `docs/design` - UI wiring doc (API-to-screen mapping); `design/` - design system canvas

## API overview (`/api/v1`)

- `auth` - signup, login, logout; `me`
- `companies` - create/get/update, edit-log; `companies/:id/members`
- `companies/:id/groups` and `.../ledgers` - chart of accounts (plus ledger search and open bills)
- `companies/:id/vouchers` - create (requires `Idempotency-Key`), update (`If-Match`), cancel, list, get
- `companies/:id/reports` - outstanding, trial-balance, profit-loss, balance-sheet, day-book, group-summary; `ledgers/:id/statement`
- `companies/:id/dashboard` - liquidity, receivables, payables, pnl-trend, header
- `companies/:id/invoices` - sales, purchase, credit and debit notes; `invoices/preview` computes without saving; `replacesVoucherId` cancels an invoice and saves its correction in one step
- `companies/:id/items`, `stock-journals`, `landed-costs`, `stock-docs` - stock
- `companies/:id/gst-registrations`, `gst/set-off`, `reports/gst` - GST, per GSTIN
- `companies/:id/bank/:ledgerId` (+ `/statement`, `/match`, `/clear`, `/reconciled`, `/brs`), `bank/lines/:id/unmatch|voucher` - bank reconciliation
- `companies/:id/reports/gstr1`, `reports/gstr3b` - returns for a month and GSTIN, as portal JSON plus a summary
- `companies/:id/reports/stock`, `reports/health` - stock value; books-health checks that prove the parts agree
- `health`
