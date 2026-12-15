# FileIt: working notes for agents

Read `PRODUCT.md` (who and why) and `DESIGN.md` (look) first. The full design is `docs/superpowers/specs/2026-11-25-bahi-erp-design/`.

## Stack
pnpm monorepo. `apps/api`: NestJS 12, Kysely, PostgreSQL 16 with row-level security. `apps/web`: React 19, Vite. `packages/shared`: money, GST and stock arithmetic used by both.

## Commands
```sh
docker compose up -d db db-test
pnpm db:migrate
pnpm dev            # API on :3000
pnpm dev:web        # screens on :5173
pnpm test           # everything
node docs/superpowers/specs/2026-11-25-bahi-erp-design/check-map.mjs
```

## Rules
- **Money is `Decimal` or a decimal string.** Never a JS number, in code or JSON. Quantities are strings too.
- **All arithmetic lives in `packages/shared`**, as pure functions with property tests. The API posts from it and screens preview with it, so they can't disagree.
- **Only `PostingService` writes** `vouchers`, `voucher_entries` and `bill_allocations`. Modules hand it a draft.
- Dr is positive, Cr is negative in the database. The API exposes `{dr, cr}`.
- A new tenant table needs `org_id`, `company_id`, RLS (enable, force, policy) and company-scoped foreign keys.
- Never edit an existing migration. Add a file.
- Every change to a master or document calls `recordEdit` in the same transaction.
- A calculation change needs a test that fails without it.
- Tax rates and forms are dated data. Check the notification before adding one.
- Commit small, often, with a plain message. Never commit `.env`.
- UI: follow `DESIGN.md`, navigation on top, WCAG AA, 44px touch targets, `prefers-reduced-motion`.
