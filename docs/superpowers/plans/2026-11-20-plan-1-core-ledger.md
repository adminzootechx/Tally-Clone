# Plan 1 — Core Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A running multi-tenant accounting API that can sign up an organisation, create companies with a seeded chart of accounts, manage ledgers, post balanced vouchers (accounting mode, bill-wise), and produce the Trial Balance, P&L, Balance Sheet, Day Book, ledger statements, outstandings, and the core dashboard panels.

**Architecture:**
- **Shape:** a NestJS modular monolith over one PostgreSQL database.
- **Data access:** Kysely is the typed query builder; all reports are raw SQL.
- **Tenant isolation:** enforced by Postgres Row-Level Security on `org_id`. Every request runs in a transaction that sets `app.org_id`.
- **Balanced books:** a deferred constraint trigger guarantees every voucher balances.
- **Money:** exact `numeric(18,2)` in the database, decimal strings over the wire, `decimal.js` in TypeScript.

**Tech Stack:**
- Node 22+ (the dev machine runs 26) with pnpm workspaces;
- NestJS 10, Kysely 0.27 with `pg`, PostgreSQL 16 (Docker), `argon2`, `decimal.js`;
- Jest with `@swc/jest` and supertest;
- Docker Compose for Postgres 16 and MinIO.

**Spec:** `docs/superpowers/specs/2026-11-20-accounting-engine-design.md` and `docs/design/2026-11-20-ui-wiring.md` (§0–§4: table and column names, endpoint shapes and error copy are taken from there).

## Global Constraints

- **Money:**
  - every money column is `numeric(18,2)`;
  - the API carries money as decimal **strings** with exactly 2 decimals (`"236000.00"`);
  - never JS `number` for money.
- **Voucher entry sign:** `voucher_entries.amount` is signed: **Dr positive, Cr negative**. The API exposes `{dr, cr}` per line, never a negative number.
- **Tenancy:**
  - every tenant table carries `org_id uuid not null` and has an RLS policy `org_id = current_setting('app.org_id', true)::uuid`;
  - the runtime DB role `bahi_app` has **no BYPASSRLS**;
  - if `app.org_id` is unset, queries return no rows.
- **Edit log:**
  - `edit_log` is append-only: `bahi_app` has INSERT and SELECT only;
  - every create, alter or cancel of a voucher or master writes one row in the same transaction.
- **Error envelope:** `{ "error": { "code", "message", "field"? } }`; success is `{ "data", "meta"? }`. Error codes and copy are taken verbatim from wiring §4.6.
- **Financial year:** starts in `companies.fy_start_month` (default 4 = April). FY label format is `2026-27`.
- **Time zone:** dates are `date` columns (no time zone); "today" is computed in Asia/Kolkata.
- **Statelessness:** config comes only from env (`DATABASE_URL`, `DATABASE_URL_MIGRATOR`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `PORT`, `SESSION_TTL_HOURS=12`).
- **Opening balances:** only ledgers whose group nature is `asset` or `liability` may have a non-zero `opening_amount` (income/expense openings rejected with `OPENING_NOT_ALLOWED`).
- **Out of scope for this plan:** GST and invoice mode, TDS, banking/BRS, cost centres, budgets, credit limits, integration API keys, exports, platform console (see Roadmap).

## Review Focus

1. **Cross-tenant leak through a guessed id.** A user of org A sends org B's `companyId` or `ledgerId`. Expect 404 (not 403 and not data), because RLS hides the row. Tested in Task 3 and Task 6.
2. **A retried save creating a duplicate voucher.** The same `Idempotency-Key` is POSTed twice. Expect the same voucher returned and one row in the DB. Tested in Task 8.
3. **Concurrent auto-numbering.** Two vouchers of the same type saved at once must get distinct consecutive numbers, with no duplicate and no gap. Tested in Task 8.
4. **Altering a voucher into a locked period.** Moving a voucher's date to on or before `locked_until`, or altering or cancelling a voucher already dated there, must be rejected with `PERIOD_LOCKED`. Tested in Task 8.
5. **Reports disagreeing with each other.** Balance Sheet assets must equal liabilities, P&L net profit must equal the "Profit & Loss A/c" movement in the Balance Sheet, and Trial Balance Dr must equal Cr, including when opening balances don't tally (shown as "Difference in opening balances"). Tested in Task 10 against a hand-computed fixture.

---

## File structure

```
package.json, pnpm-workspace.yaml, docker-compose.yml, .env.example, tsconfig.base.json
packages/shared/src/{money.ts, fy.ts, index.ts}            # money + FY helpers, used by api and (later) web
packages/shared/test/{money.spec.ts, fy.spec.ts}
apps/api/src/main.ts, app.module.ts
apps/api/src/common/{app-error.ts, envelope.filter.ts, envelope.interceptor.ts}
apps/api/src/db/{database.ts, schema.ts, tx.ts, migrate.ts}
apps/api/migrations/{0001_roles_tenancy.sql, 0002_masters.sql, 0003_vouchers.sql}
apps/api/src/auth/{auth.module.ts, auth.controller.ts, auth.service.ts, session.guard.ts, permissions.ts, current.ts}
apps/api/src/audit/edit-log.ts
apps/api/src/companies/{companies.module.ts, companies.controller.ts, companies.service.ts, seed-chart.ts, members.controller.ts}
apps/api/src/masters/{masters.module.ts, groups.controller.ts, ledgers.controller.ts, ledgers.service.ts, gstin.ts}
apps/api/src/vouchers/{vouchers.module.ts, vouchers.controller.ts, posting.service.ts, numbering.ts, dto.ts}
apps/api/src/reports/{reports.module.ts, reports.controller.ts, balances.ts, statements.service.ts, outstanding.service.ts}
apps/api/src/dashboard/{dashboard.module.ts, dashboard.controller.ts}
apps/api/test/{global-setup.ts, helpers.ts, *.e2e-spec.ts}
```

---

### Task 1: Workspace, Docker, API skeleton, test harness

**Files:**
- Create: root `package.json` (scripts `dev`, `test`, `db:up`, `db:migrate`), `pnpm-workspace.yaml` (`apps/*`, `packages/*`), `tsconfig.base.json` (strict, `experimentalDecorators`, `emitDecoratorMetadata`), `docker-compose.yml`, `.env.example`.
- Create: `apps/api/src/{main.ts, app.module.ts}`, `apps/api/src/common/{app-error.ts, envelope.filter.ts, envelope.interceptor.ts}`, `apps/api/src/db/{database.ts, migrate.ts, tx.ts}`, `apps/api/jest.config.ts`, `apps/api/test/{global-setup.ts, helpers.ts, health.e2e-spec.ts}`.
- Create: `apps/api/migrations/0001_roles_tenancy.sql` (roles only in this task).

**Interfaces:**
- Produces:
  - `class AppError extends Error { constructor(code: string, message: string, status = 400, field?: string) }`;
  - `envelope.filter` maps `AppError` to `{error:{code,message,field}}` with its status, and any other error to `500 INTERNAL` with message "Something went wrong.";
  - `envelope.interceptor` wraps controller return values in `{data}`, unless the value already has `data`;
  - `db: Kysely<DB>` (provider token `DB`), connected as `bahi_app`;
  - `withOrgTx<T>(db, orgId: string, fn: (tx: Transaction<DB>) => Promise<T>): Promise<T>`, which runs `select set_config('app.org_id', $1, true)` and then `fn`;
  - `migrate(): Promise<void>` applies `apps/api/migrations/*.sql` in order as `DATABASE_URL_MIGRATOR`, tracked in table `_migrations(name text primary key, applied_at timestamptz)`;
  - test helpers `createApp(): Promise<INestApplication>` and `http(app)` (supertest agent).
- **Docker Compose services:**
  - `db`: postgres:16, port **54320**, db `bahi`;
  - `db-test`: postgres:16, port **54329**, db `bahi_test`, tmpfs;
  - `minio`: ports 9000/9001.
- **`0001_roles_tenancy.sql`:**
  - creates role `bahi_app` LOGIN, password from the migration env default `bahi_app_dev`, with no BYPASSRLS;
  - grants `usage on schema public`;
  - `alter default privileges … grant select, insert, update, delete on tables to bahi_app`;
  - `create extension if not exists pg_trgm`.
- **Jest `globalSetup`:** drops and recreates schema `public` on `bahi_test`, then runs `migrate()`.

- [ ] **Step 1:** Write `apps/api/test/health.e2e-spec.ts`:
  - `GET /api/v1/health` returns 200 with body `{data:{status:"ok", db:"ok"}}`;
  - `GET /api/v1/nope` returns 404 with body `error.code === "NOT_FOUND"`.
- [ ] **Step 2:** Run `docker compose up -d db-test && pnpm --filter api test health`. Expected: FAIL (no app).
- [ ] **Step 3:** Implement the skeleton, envelope, migration runner and the health controller (`select 1` via `db`). Set the global prefix to `api/v1`. Map Nest's NotFound to the `NOT_FOUND` code in the filter.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit `feat: workspace, api skeleton, migrations, test harness`.

---

### Task 2: Shared money and FY helpers

**Files:**
- Create: `packages/shared/src/{money.ts, fy.ts, index.ts}`
- Test: `packages/shared/test/{money.spec.ts, fy.spec.ts}`

**Interfaces:**
- Produces in `money.ts`:
  - `parseMoney(s: string): Decimal`. It throws `AppError`-compatible `{code:'INVALID_AMOUNT'}` for anything that isn't `^-?\d{1,16}(\.\d{1,2})?$`.
  - `toMoneyString(d: Decimal): string` returns exactly 2 decimals, rounded half-up.
  - `formatINR(d: Decimal | string, opts?: {abbr?: 'L' | 'Cr'}): string` uses Indian grouping.
  - `splitDrCr(amount: string): {dr: string, cr: string}`. The non-applicable side is `""`.
  - `fromDrCr(dr?: string, cr?: string): Decimal` throws `INVALID_AMOUNT` if both or neither side is filled.
- Produces in `fy.ts`:
  - `fyOf(date: string, startMonth: number): {label: string, start: string, end: string}`;
  - `todayIST(): string` (YYYY-MM-DD).

- [ ] **Step 1:** Write the tests:
  - `formatINR("12480500")` is `"₹1,24,80,500.00"`;
  - `formatINR("-64210.5")` is `"-₹64,210.50"`;
  - `formatINR("9900000", {abbr:'L'})` is `"₹99.0 L"`;
  - `formatINR("12000000", {abbr:'Cr'})` is `"₹1.2 Cr"`;
  - `toMoneyString(new Decimal("0.005"))` is `"0.01"`;
  - `parseMoney("1.234")` throws `INVALID_AMOUNT`;
  - `splitDrCr("-50.00")` is `{dr:"", cr:"50.00"}`;
  - `fyOf("2026-11-20",4)` is `{label:"2026-27", start:"2026-04-01", end:"2027-03-31"}`;
  - `fyOf("2027-02-10",4).label` is `"2026-27"`;
  - `fyOf("2026-03-31",4).label` is `"2025-26"`;
  - `fyOf("2026-06-01",1).label` is `"2026"`, because a January start gives a single-year label.
- [ ] **Step 2:** Run `pnpm --filter shared test`. Expected: FAIL.
- [ ] **Step 3:** Implement with `decimal.js` (`Decimal.set({rounding: Decimal.ROUND_HALF_UP})`). For Indian grouping, take the last 3 digits, then group the rest in pairs.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(shared): money and FY helpers`.

---

### Task 3: Tenancy schema and RLS

**Files:**
- Modify: `apps/api/migrations/0001_roles_tenancy.sql` (append tables)
- Create: `apps/api/src/db/schema.ts`
- Test: `apps/api/test/rls.e2e-spec.ts`

**Tables** (columns exactly as in wiring §1, plus the following):
- `orgs`: `created_at`.
- `users`: `email citext unique`, `preferences jsonb default '{}'`.
- `sessions(id uuid pk, org_id, user_id, token_hash bytea unique, expires_at timestamptz)`.
- `memberships`: `unique(user_id, company_id)`, role check in `('owner','admin','accountant','data_entry','viewer','auditor')`.
- `companies`: `locked_until`, `credit_limit_mode default 'warn'`, `state_code char(2)`, `created_at`.
- `gst_registrations`: table only. The GST logic comes in Plan 2.

**RLS:** `alter table … enable row level security; force row level security;` with policy `tenant_isolation` on `orgs` (`id = …`) and on every other table (`org_id = current_setting('app.org_id', true)::uuid`).

**Auth exception:** login and signup need to look up rows before the org is known. Use a `security definer` function `auth_find_user(email citext) returns table(id uuid, org_id uuid, password_hash text, status text)`, owned by the migrator role and granted to `bahi_app`. Do the same for `auth_find_session(token_hash bytea)` and `auth_create_org(name text) returns uuid`.

**Interfaces:**
- Produces: `DB` interface in `schema.ts` with one interface per table. `numeric` columns are typed as `string`.

- [ ] **Step 1:** Write `rls.e2e-spec.ts`:
  - Insert org A and org B with a company each, as the migrator.
  - Inside `withOrgTx(db, A, …)`, `selectFrom('companies')` returns only A's company.
  - With no `app.org_id`, `db.selectFrom('companies').selectAll().execute()` returns `[]`.
  - Inside A's transaction, inserting a company with `org_id = B` fails with an RLS violation (`new row violates row-level security policy`).
  - `select rolbypassrls from pg_roles where rolname='bahi_app'` is `false`.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Write the SQL and `schema.ts`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit `feat(db): tenancy tables with row-level security`.

---

### Task 4: Auth, sessions, permissions, members

**Files:**
- Create: `apps/api/src/auth/*`, `apps/api/src/companies/members.controller.ts`
- Test: `apps/api/test/auth.e2e-spec.ts`

**Interfaces:**
- **Endpoints:**
  - `POST /auth/signup {orgName, name, email, password}` → `201 {data:{token}}`. Creates the org and an owner user.
  - `POST /auth/login {email, password}` → `{data:{token}}`. On failure: `401 INVALID_LOGIN` "Email or password is wrong."
  - `POST /auth/logout` → `204`.
  - `GET /me` → `{data:{id, name, email, orgId, companies:[{id, name, role, permissions: string[]}]}}`.
- **Password rules:** at least 10 characters, otherwise `400 WEAK_PASSWORD` "Use at least 10 characters." Hashed with argon2id.
- **Session token:** 32 random bytes, base64url, sent as `Authorization: Bearer <token>`. Only the sha256 is stored. Sessions expire after `SESSION_TTL_HOURS`.
- **`SessionGuard`:**
  - resolves the session via `auth_find_session`;
  - attaches `req.ctx = {userId, orgId}`;
  - for routes with `:companyId`, loads the membership inside `withOrgTx`; no membership means `404 NOT_FOUND`;
  - attaches `req.ctx.role` and `req.ctx.companyId`.
- **`permissions.ts`:** `PERMISSIONS: Record<Role, Permission[]>`, exactly per wiring §0.4. The decorator `@Requires('voucher.create')` returns `403 FORBIDDEN` "You don't have access to do this." when the permission is missing.
- **`current.ts`:** `@Ctx()` param decorator. Every service runs `withOrgTx(db, ctx.orgId, …)`.
- **Members (`users.manage`):**
  - `POST /companies/:companyId/members {email, name, role, password}`. Creates the user in the same org if new, plus a membership.
  - `GET /companies/:companyId/members`.
  - `PATCH /companies/:companyId/members/:userId {role}`.
  - `DELETE /companies/:companyId/members/:userId`. Removing the last owner gives `409 LAST_OWNER` "A company needs at least one owner."

- [ ] **Step 1:** Write tests:
  - signup then `/me` shows the org and an empty companies list;
  - a wrong password gives 401 `INVALID_LOGIN`;
  - a short password gives `WEAK_PASSWORD`;
  - an expired session (set `expires_at` in the past) gives 401 `UNAUTHENTICATED`;
  - a viewer member gets 403 on `POST /companies/:id/members`;
  - a user of org B sees 404 on org A's `GET /companies/:A/members`;
  - deleting the last owner gives 409 `LAST_OWNER`.
- [ ] **Step 2:** Run the tests. Expected: FAIL. (The company-scoped tests depend on Task 5's `POST /companies`. Write them now and mark them `it.todo` until Task 5, then un-todo them in Task 5, Step 1.)
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: the non-todo tests PASS.
- [ ] **Step 5:** Commit `feat(auth): signup, login, sessions, roles`.

---

### Task 5: Companies and seeded chart of accounts, edit log

**Files:**
- Create: `apps/api/migrations/0002_masters.sql`, `apps/api/src/companies/{companies.module.ts, companies.controller.ts, companies.service.ts, seed-chart.ts}`, `apps/api/src/audit/edit-log.ts`
- Test: `apps/api/test/companies.e2e-spec.ts`

**`0002_masters.sql`:**
- `groups`, `ledgers` and `voucher_types` as in wiring §1, with `unique(company_id, lower(name))` on groups and on ledgers, and `unique(company_id, code)`.
- `edit_log` with `revoke update, delete on edit_log from bahi_app`.
- RLS on every table.

**`seed-chart.ts`:** `SEED_GROUPS` array of `{name, parent?: string, nature, affectsGrossProfit, behavesAs?}`, exactly these 28:
- **Primary:** Capital Account (liability), Loans (Liability) (liability), Current Liabilities (liability), Fixed Assets (asset), Investments (asset), Current Assets (asset), Branch / Divisions (liability), Misc. Expenses (ASSET) (asset), Suspense A/c (liability), Sales Accounts (income, GP), Purchase Accounts (expense, GP), Direct Incomes (income, GP), Indirect Incomes (income), Direct Expenses (expense, GP), Indirect Expenses (expense).
- **Sub-groups:** Reserves & Surplus → Capital Account; Bank OD A/c → Loans (Liability), behaves `bank`; Secured Loans and Unsecured Loans → Loans (Liability); Duties & Taxes → Current Liabilities, `duties_taxes`; Provisions → Current Liabilities; Sundry Creditors → Current Liabilities, `sundry_creditor`; Stock-in-Hand, Deposits (Asset) and Loans & Advances (Asset) → Current Assets; Sundry Debtors → Current Assets, `sundry_debtor`; Cash-in-Hand → Current Assets, `cash`; Bank Accounts → Current Assets, `bank`.

**Seeded ledgers:**
- **Cash** under Cash-in-Hand;
- **Profit & Loss A/c** under Capital Account (`is_system`, holds no entries, BS only);
- **Round Off** under Indirect Expenses.

**Seeded voucher types:** Contra, Payment, Receipt, Journal, Sales, Purchase, Credit Note, Debit Note. Each has `numbering='auto'` and a prefix: CT, PY, RC, JV, SL, PU, CN, DN.

**Interfaces:**
- **Endpoints:**
  - `POST /companies {name, pan?, stateCode, booksFrom, fyStartMonth?}` → `201 {data:{id,…}}`, requires an org owner. Creates the company, seeds it, and gives the creator an `owner` membership.
  - `GET /companies/:companyId`.
  - `PATCH /companies/:companyId {name?, lockedUntil?: string|null}`, requires `company.manage`. Setting `lockedUntil` earlier than the current value is allowed, but only for the `owner` role.
- **Edit log:** `recordEdit(tx, ctx, {companyId, entity: 'voucher'|'ledger'|'group'|'company'|'membership', entityId, action: 'create'|'alter'|'cancel'|'delete', before?: unknown, after?: unknown}): Promise<void>`.
- `GET /companies/:companyId/edit-log?entity=&entityId=&limit=50`, requires `editlog.view`.

- [ ] **Step 1:** Un-todo Task 4's company-scoped tests. Add:
  - after `POST /companies`, the group count is 28, the Sundry Debtors nature is `asset` with `behavesAs` `sundry_debtor`, the Sales Accounts `affectsGrossProfit` is `true`, and 8 voucher types exist;
  - `PATCH lockedUntil` writes one `edit_log` row with `action='alter'`;
  - an `update edit_log set action='x'` run as `bahi_app` fails with `permission denied`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(companies): company creation with seeded chart and edit log`.

---

### Task 6: Masters — groups and ledgers

**Files:**
- Create: `apps/api/src/masters/*`
- Test: `apps/api/test/masters.e2e-spec.ts`, `apps/api/src/masters/gstin.spec.ts`

**Interfaces:**
- **GSTIN:** `isValidGstin(s: string): boolean`. Requires 15 characters matching `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$` and the **mod-36 checksum**. The last character is the check digit computed over the first 14, with the charset `0-9A-Z`, alternating factors 1 and 2, and `(q + r)` summing.
- **Groups:**
  - `GET /companies/:c/groups` returns a flat list with `parentId`.
  - `POST /companies/:c/groups {name, parentId}` inherits nature, GP flag and `behavesAs` from the parent.
  - `PATCH /companies/:c/groups/:id {name?, parentId?}`. Changing anything other than `name` on a system group gives `409 SYSTEM_GROUP` "Built-in groups can be renamed but not moved or deleted."
  - `DELETE /companies/:c/groups/:id` gives `409 GROUP_IN_USE` when the group has children or ledgers.
- **Ledgers:**
  - `POST /companies/:c/ledgers {name, groupId, code?, openingDr?, openingCr?, billwise?, defaultCreditDays?, gstin?, partyStateCode?, bankAccountNoLast4?}`.
  - `PATCH /companies/:c/ledgers/:id` takes the same fields.
  - `GET /companies/:c/ledgers/:id` returns the ledger plus `balance: {dr, cr}` as of today.
  - `DELETE /companies/:c/ledgers/:id` gives `409 LEDGER_IN_USE` "This ledger has vouchers. Mark it inactive instead." when the ledger has entries, and otherwise does a soft-delete (`active=false`).
  - `GET /companies/:c/ledgers/search?q=&limit=8&context=` searches `name`, `alias` and `code` with `ILIKE q%` first, then `%` with a trigram similarity order. Returns `[{id, name, groupName, balance:{dr,cr}}]`. Contexts: `party` = sundry_debtor/creditor/cash/bank, `bank_cash` = bank/cash, `any`.
- **Validation errors:**
  - `INVALID_GSTIN` (copy from wiring §4.6);
  - `OPENING_NOT_ALLOWED` "Income and expense ledgers can't have an opening balance.";
  - `DUPLICATE_NAME` "A ledger called {name} already exists.";
  - `billwise` is only allowed under sundry_debtor/creditor groups, otherwise `BILLWISE_NOT_ALLOWED`.
- **Edit log:** every write calls `recordEdit`.
- **Produces:** `ledgerBalance(tx, ledgerId, asOf: string): Promise<Decimal>` in `ledgers.service.ts`. Task 10 reuses its SQL in `balances.ts`.

- [ ] **Step 1:** Write the tests:
  - `isValidGstin("27AAPFU0939F1ZV")` is `true`;
  - `isValidGstin("27AAPFU0939F1ZX")` is `false`, because the check digit is wrong;
  - creating a ledger under Indirect Expenses with `openingDr:"100.00"` gives `OPENING_NOT_ALLOWED`;
  - a duplicate name in a different letter case gives `DUPLICATE_NAME`;
  - searching "meh" returns "Mehta Packaging LLP" before "Kamehta Traders";
  - org B fetching org A's ledger by id gets 404;
  - deleting a system group's parent link gives `SYSTEM_GROUP`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(masters): groups, ledgers, search, GSTIN validation`.

---

### Task 7: Voucher schema, balance trigger, numbering

**Files:**
- Create: `apps/api/migrations/0003_vouchers.sql`, `apps/api/src/vouchers/numbering.ts`
- Test: `apps/api/test/voucher-schema.e2e-spec.ts`

**`0003_vouchers.sql`:**
- Tables: `vouchers` (wiring §1 columns, plus `fy text not null` and `idempotency_key uuid null`), `voucher_entries`, `bill_allocations`, `voucher_number_seq(org_id, company_id, voucher_type_id, fy, next_no int, primary key(company_id, voucher_type_id, fy))`.
- Constraints:
  - `unique(company_id, voucher_type_id, fy, number)`;
  - `unique(company_id, idempotency_key)`;
  - `unique(company_id, source_app_id, external_ref)`;
  - `check (amount <> 0)` on entries.
- Indexes per wiring §1. RLS on every table.
- **Balance trigger:** `create constraint trigger voucher_balanced after insert or update or delete on voucher_entries deferrable initially deferred for each row execute function check_voucher_balanced()`. The function raises `exception 'UNBALANCED:%', diff` using `errcode 'P0001'` when `sum(amount) <> 0` **or** `count(*) < 2` for that voucher (a voucher whose entries were all deleted is fine if the voucher row is gone too).

**Interfaces:**
- Produces: `nextNumber(tx, {orgId, companyId, voucherTypeId, fy, prefix}): Promise<string>`.
  - Does an `insert … on conflict do nothing`, then `update voucher_number_seq set next_no = next_no + 1 … returning next_no - 1` (the row lock serialises concurrent saves).
  - Format: `${prefix}/${String(n).padStart(4,'0')}`, e.g. `PY/0001`.

- [ ] **Step 1:** Write the tests:
  - a transaction inserting a voucher with entries `+100` and `-90` fails at commit with a message starting `UNBALANCED:10.00`;
  - a voucher with a single entry fails;
  - `+100` and `-100` commits;
  - 20 parallel `nextNumber` calls in separate transactions return exactly `PY/0001`…`PY/0020`, with no duplicates.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the migration and `nextNumber`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(db): vouchers with deferred balance trigger and gap-free numbering`.

---

### Task 8: Voucher posting (accounting mode, bill-wise)

**Files:**
- Create: `apps/api/src/vouchers/{vouchers.module.ts, vouchers.controller.ts, posting.service.ts, dto.ts}`
- Test: `apps/api/test/vouchers.e2e-spec.ts`

**Interfaces:**
- **DTO (`dto.ts`):**
  ```ts
  type VoucherInput = {
    voucherTypeId: string; date: string; number?: string; narration?: string; partyLedgerId?: string;
    lines: { ledgerId: string; dr?: string; cr?: string; narration?: string;
             instrumentNo?: string; instrumentDate?: string;
             bills?: { kind: 'new_ref'|'agst_ref'|'advance'|'on_account'; billName?: string; dueDate?: string; amount: string }[] }[];
  }
  type VoucherOut = VoucherInput & { id: string; number: string; fy: string; status: 'active'|'cancelled'; version: number;
                                     source: 'ui'|'api'; warnings: string[]; totals: { dr: string; cr: string } }
  ```
- **Endpoints:**
  - `POST /companies/:c/vouchers`, header `Idempotency-Key: <uuid>` (required, otherwise `400 IDEMPOTENCY_KEY_REQUIRED`), requires `voucher.create`. Returns `201 VoucherOut`, or `200` with the existing voucher when the key has been seen before.
  - `PUT /companies/:c/vouchers/:id`, header `If-Match: <version>`. Requires `voucher.alter_any`; `data_entry` may alter only vouchers where `created_by_user_id` = self.
  - `POST /companies/:c/vouchers/:id/cancel`, requires `voucher.cancel`. Sets `status='cancelled'` and keeps the entries. Reports filter on `status='active'`.
  - `GET /companies/:c/vouchers/:id` returns `VoucherOut`.
  - `GET /companies/:c/vouchers?from&to&typeId&limit&cursor&sort=-created_at|date` returns `[{id, date, typeName, baseType, number, status, party, enteredBy, amount}]`, where `amount` is the sum of positive entries.
- **Posting rules** (all in one `withOrgTx`):
  1. Lock the company row (`select … for update`).
  2. Date must be `>= books_from`, otherwise `DATE_BEFORE_BOOKS` "Date is before the books begin on {date}.".
  3. Date must be after `locked_until`, otherwise `PERIOD_LOCKED`. On PUT and cancel, check **both** the old and the new date.
  4. Every `ledgerId` must resolve within the company and be active, otherwise `404 LEDGER_NOT_FOUND`, with `field` set to `lines[n].ledgerId`.
  5. Base-type rules:
     - **contra:** every line is bank or cash;
     - **payment and receipt:** at least one bank or cash line and at least one other line;
     - **sales, purchase, credit_note, debit_note:** rejected in this plan with `400 INVOICE_MODE_NOT_AVAILABLE` (Plan 2).
     - Violations give `VOUCHER_TYPE_RULE` with copy per rule, e.g. "A contra voucher can only move money between cash and bank accounts."
  6. Bills:
     - only on lines whose ledger has `billwise`;
     - the sum of the bills must equal the line amount, otherwise `BILL_ALLOC_MISMATCH` (wiring copy);
     - `new_ref` requires a `billName`, and `dueDate` defaults to date + `default_credit_days`;
     - `agst_ref` must name an existing open bill of that party, otherwise `BILL_NOT_FOUND`;
     - a bill allocation's sign follows its line's sign.
  7. Numbering: `auto` uses `nextNumber`, and a client-supplied number is ignored; `manual` requires a number, otherwise `NUMBER_TAKEN` on a unique violation.
  8. Insert, then call `recordEdit` (`create`, or `alter` with before/after `VoucherOut`, or `cancel`). Bump `version` on PUT. A version mismatch gives `409 VERSION_CONFLICT` (wiring copy).
  9. If the trigger raises `UNBALANCED:x` at commit, map it to `400 UNBALANCED` "Debits and credits differ by ₹{x}.".
- **The controller never trusts totals sent by the client.**

- [ ] **Step 1:** Write the tests:
  - a payment Dr "Gujarat Gas Ltd" 64,210.00 / Cr HDFC 64,210.00 returns 201 with number `PY/0001`, `totals {dr:"64210.00", cr:"64210.00"}`, and one `edit_log` row;
  - a Dr/Cr mismatch of 10.00 returns 400 `UNBALANCED` with message "Debits and credits differ by ₹10.00.";
  - the same `Idempotency-Key` POSTed twice returns 201 then 200 with the same id, and `count(vouchers)=1`;
  - with `locked_until=2026-10-31`, a date of `2026-10-15` gives `PERIOD_LOCKED`, and PUT-ing a 2026-11-05 voucher to 2026-10-30 also gives `PERIOD_LOCKED`;
  - a contra with an expense ledger gives `VOUCHER_TYPE_RULE`;
  - a receipt against a non-existent bill gives `BILL_NOT_FOUND`;
  - bills summing to 1,00,000 on a 1,50,000 line give `BILL_ALLOC_MISMATCH`;
  - a stale `If-Match` gives 409 `VERSION_CONFLICT`;
  - a `data_entry` user altering someone else's voucher gets 403;
  - after cancel, the voucher's `status` is `cancelled` and `GET` still returns it;
  - two parallel POSTs of the same type get distinct consecutive numbers.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement `PostingService.create/alter/cancel/get/list`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(vouchers): accounting-mode posting with bill-wise, lock, idempotency`.

---

### Task 9: Outstanding bills and ageing

**Files:**
- Create: `apps/api/src/reports/outstanding.service.ts`
- Modify: `apps/api/src/reports/reports.controller.ts` (create if missing)
- Test: `apps/api/test/outstanding.e2e-spec.ts`

**Interfaces:**
- **Endpoints:**
  - `GET /companies/:c/ledgers/:id/open-bills?asOf` → `[{billName, billDate, dueDate, pending: {dr, cr}, overdueDays}]`.
  - `GET /companies/:c/reports/outstanding?side=receivable|payable&asOf` → `{parties:[{ledgerId, name, pending:{dr,cr}, bills:[…]}], buckets:{notDue, d1_30, d31_90, d90Plus, unallocated}, total}`. All amounts are strings, positive for the side asked.
- **Calculation:** exactly the bills CTE in wiring §3.3, where `debtor_group_tree` / `creditor_group_tree` is a recursive CTE over `groups` from the `behaves_as` root.
- **`unallocated`:** the group balance (sum of `ledgerBalance` over the tree) minus the sum of open bills.
- **Produces:** `outstanding(tx, companyId, side, asOf)`, used by Task 11.

- [ ] **Step 1:** Write the tests. The fixture is:
  - customer Mehta, credit 30 days;
  - Journal on 2026-07-01: Dr Mehta 1,00,000 (new_ref "A1") / Cr Sales 1,00,000. Sales is under Sales Accounts. Use a journal because invoice mode arrives in Plan 2.
  - Receipt on 2026-08-01 of 40,000 agst "A1".
  - Journal on 2026-11-01: Dr Mehta 50,000 (new_ref "A2").
  - Expected at `asOf=2026-11-20`:
    - A1 pending 60,000.00, due 2026-07-31, overdue 112 days, bucket `d90Plus`;
    - A2 pending 50,000.00, due 2026-12-01, bucket `notDue`;
    - `total` = "110000.00", which equals the Sundry Debtors group balance;
    - after an `on_account` receipt of 5,000, `unallocated` = "-5000.00" and the total is "105000.00".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(reports): bill-wise outstanding and ageing`.

---

### Task 10: Financial statements

**Files:**
- Create: `apps/api/src/reports/{balances.ts, statements.service.ts}`, `apps/api/src/reports/reports.module.ts`
- Test: `apps/api/test/statements.e2e-spec.ts`, `apps/api/test/fixtures/trading-co.ts`

**Interfaces** (all amounts `{dr, cr}` strings unless noted):
- **`balances.ts`:**
  - `ledgerBalances(tx, companyId, {from?: string, to: string}): Promise<Map<ledgerId, Decimal>>`. With `from`, it returns movement within `[from, to]` only. Without `from`, it returns opening + all movement to `to`. Active vouchers only.
- **`GET /reports/trial-balance?asOf`:**
  - returns `{rows:[{groupId, name, depth, closing:{dr,cr}, ledgers:[…]}], totals:{dr,cr}, openingDifference:{dr,cr}}`;
  - `openingDifference` = −Σ`opening_amount`;
  - totals include it, so `totals.dr == totals.cr` always.
- **`GET /reports/profit-loss?from&to`:**
  - `{trading:{income:[…], expense:[…], grossProfit:string}, pl:{income:[…], expense:[…]}, netProfit:string}`;
  - **trading section:** groups with `affects_gross_profit`;
  - `grossProfit` = Σtrading income − Σtrading expense;
  - `netProfit` = grossProfit + Σindirect income − Σindirect expense;
  - a loss is negative.
- **`GET /reports/balance-sheet?asOf`:**
  - `{liabilities:[groupTree], assets:[groupTree], profitAndLoss:{opening, currentPeriod, total}, openingDifference, totals:{liabilities, assets}}`;
  - "Profit & Loss A/c" = its own opening plus `netProfit(books_from → asOf)`, shown under liabilities (negative means a loss, shown under assets);
  - `openingDifference` sits on whichever side balances the sheet;
  - assert `totals.liabilities == totals.assets`, otherwise throw `500 INTERNAL` and log the gap (this is a bug, not a user error).
- **`GET /reports/day-book?from&to`:** vouchers with their entries, cancelled ones included with `status`.
- **`GET /ledgers/:id/statement?from&to`:**
  - `{opening:{dr,cr}, rows:[{date, voucherId, number, typeName, particulars, dr, cr, running:{dr,cr}}], closing:{dr,cr}}`;
  - `particulars` is the opposite ledger's name, or "(as per details)" when there are several.
- **`GET /reports/group-summary/:groupId?asOf`:** the child groups and ledgers with their closings.

- [ ] **Step 1:** Write `fixtures/trading-co.ts`. It builds a company with books from 2026-04-01 and these entries:
  - **Openings:** Capital Cr 5,00,000; HDFC Dr 3,00,000; Furniture Dr 1,50,000. That leaves an opening difference of 50,000 Cr short on the Dr side.
  - **Journals and vouchers:**
    - Dr Mehta / Cr Sales 2,00,000;
    - Dr Purchases / Cr Reliance 1,20,000;
    - Dr Freight Inward (Direct Expenses) / Cr HDFC 5,000;
    - Dr Rent (Indirect Expenses) / Cr HDFC 25,000;
    - Dr HDFC / Cr Interest Received (Indirect Incomes) 2,000;
    - Receipt of 1,50,000 from Mehta to HDFC.
  - **Assertions** (`from=2026-04-01`, `to=asOf=2026-11-20`):
    - P&L: `grossProfit` = "75000.00" (2,00,000 − 1,20,000 − 5,000) and `netProfit` = "52000.00";
    - Balance Sheet: P&L A/c `total` = "52000.00", `totals.assets == totals.liabilities`, and `openingDifference` = "50000.00" placed on the assets side;
    - Trial Balance: `totals.dr == totals.cr`;
    - HDFC statement: opening Dr 3,00,000, closing Dr 4,22,000, and the running balance after row 1 is Dr 2,95,000;
    - after cancelling the Rent voucher, `netProfit` = "77000.00" and it still appears in the Day Book with `status: 'cancelled'`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Group trees use a recursive CTE, and subtotals roll up in TypeScript with `Decimal`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(reports): trial balance, P&L, balance sheet, day book, ledger statement`.

---

### Task 11: Dashboard endpoints

**Files:**
- Create: `apps/api/src/dashboard/{dashboard.module.ts, dashboard.controller.ts}`
- Test: `apps/api/test/dashboard.e2e-spec.ts`

**Interfaces:**
- All endpoints require `dashboard.view` and take `asOf`.
- **`GET /dashboard/liquidity`:** `{rows:[{ledgerId, name, last4, kind:'bank'|'cash', balance:{dr,cr}, reconciled: boolean, reconciledUpto: string|null}], total:{dr,cr}}`. This is the SQL in wiring §3.2. `reconciled` is always false until Plan 4 adds banking, because `reconciled_upto` is null.
- **`GET /dashboard/receivables` and `/dashboard/payables`:** `{buckets, total, dueThisWeek?}`, from Task 9's `outstanding()`. `dueThisWeek` (payables only) = bills due within `asOf .. asOf+7` plus overdue bills.
- **`GET /dashboard/pnl-trend`:** `{months:[{month:'2026-04', income, expense}], income, expense, netProfit}` over the FY of `asOf`. Must equal `profit-loss` for the same range.
- **`GET /dashboard/header`:** `{asOf, lockedUntil, lastApiPosting: {at, appName}|null}`. `lastApiPosting` is null in this plan.
- **Recent vouchers:** reuse `GET /vouchers?sort=-created_at&limit=6`. There is no new endpoint.

- [ ] **Step 1:** Write the tests, using Task 10's fixture:
  - liquidity `total.dr` = "422000.00" plus Cash (0);
  - receivables `total` = "50000.00" (Mehta 2,00,000 − 1,50,000; the fixture bills are on-account, so that amount appears as `unallocated`);
  - the pnl-trend `netProfit` equals the profit-loss `netProfit`;
  - a `viewer` gets 200 and a `data_entry` user gets 403.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(dashboard): liquidity, receivables, payables, pnl trend`.

---

### Task 12: Dev run and README

**Files:**
- Create: `README.md` (setup: `pnpm i`, `docker compose up -d db minio`, `pnpm db:migrate`, `pnpm dev`, `pnpm test`), `apps/api/test/smoke.e2e-spec.ts`

- [ ] **Step 1:** Write a smoke test that runs the full flow in one go: signup, create company, create ledgers, post a payment, read the Balance Sheet. The Balance Sheet must balance.
- [ ] **Step 2:** Run `pnpm test`. Expected: all suites PASS.
- [ ] **Step 3:** Run `pnpm dev` and `curl localhost:3000/api/v1/health`. Expected: `{"data":{"status":"ok","db":"ok"}}`.
- [ ] **Step 4:** Commit `docs: README and smoke test`.

---

## Roadmap (each a separate plan after this one)

| Plan | Delivers | Spec sections |
|---|---|---|
| 2 — GST | Multi-GSTIN registrations, invoice mode (Sales/Purchase/CN/DN) with server-side GST computation, round-off, place of supply, GSTR-1/3B JSON, GSTR-2B import and reconciliation, the GST dashboard panel | 5.1, 5.3, 5.6 |
| 3 — TDS | Sections, auto-calculation on vouchers, payable tracking, 26Q/27Q export, the TDS attention rule | 5.6 |
| 4 — Banking | Statement import (CSV/Excel via S3/MinIO), auto-match, bank date, BRS report, cheque/deposit slip data, `reconciled_upto` | 5.5, 5.11 |
| 5 — Controls and analysis | Cost centres and categories, budgets and variance, credit limits (warn/block), Cash Flow, Funds Flow, ratios, period comparison, group-company consolidation, the Needs Attention endpoint | 5.4, 5.7 |
| 6 — Integration API | API apps and keys scoped to companies/GSTINs, `external_ref` idempotency, PUT-replace and cancel by ref, credit-limit warnings, `api_post_failures`, OpenAPI spec | 5.9 |
| 7 — Exports and platform | Excel/PDF export of every report, invoice PDF, platform admin console, org suspension, support-access grants | 5.1, 5.7, 5.10 |
| 8 — Web UI | React app built from the design system canvas | 5.10 |
