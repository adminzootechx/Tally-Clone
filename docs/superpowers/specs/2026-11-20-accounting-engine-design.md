# Accounting Engine — Design (Phase 1)

Date: 2026-11-20
Status: Approved 2026-11-20 (UI deferred; backend first)

## 1. Intent

The owner builds several software products for different factories. They want one **proprietary
accounting system** that all of those products integrate with, forming an ecosystem — instead of
each product syncing to Tally or carrying its own half-built accounts.

So this is a **standalone accounting application** (Tally-class, India-first) with:

- its own web UI for accountants (masters, vouchers, reports), and
- a documented **REST API** that every factory app uses to post transactions and read data.

Success for Phase 1: an accountant can run a company's complete books in it — enter every standard
voucher, produce Balance Sheet / P&L / Trial Balance and all standard reports, handle GST and TDS,
reconcile banks — and a factory app can post its invoices/bills through the API and see them land
correctly in those books.

## 2. Goals, non-goals, anti-goals

### Goals (Phase 1)
- Full core accounting: masters, all standard voucher types, bill-wise, cost centres, budgets,
  credit limits, bank reconciliation, GST, TDS, period locking, users/roles, audit Edit Log.
- All financial and statutory reports with drill-down (report → group → ledger → voucher).
- Multi-company from day one.
- Integration API for the owner's factory apps.
- Cloud-ready: moving to cloud database/file storage later must be a config change, not a rewrite.

### Non-goals (later phases)
Inventory/stock (factory apps own stock for now), payroll, multi-currency/forex, e-Invoice (IRN)
and e-Way Bill portal integration, direct GST portal filing via GSP, POS, interest calculation,
job work, scenario/optional vouchers, multilingual UI, branch data sync (not needed — one central DB),
mobile app, event queue (Approach C, add only if a factory app needs offline posting), **importing existing books from Tally (confirmed not needed)**.

### Anti-goals — failure even if it "works"
- Books that can ever be unbalanced (Dr ≠ Cr) in the database.
- Floating-point money anywhere.
- A network retry from a factory app creating a duplicate voucher.
- Any change to financial data that is not in the Edit Log.
- Data entry noticeably slower than Tally for a keyboard user.
- Factory apps coupled to internal tables instead of the public API.

## 3. Constraints

- India: financial year April–March (configurable start month per company), GST (CGST/SGST/IGST/cess,
  place of supply), TDS, Indian number formatting (₹1,23,45,678.00).
- **Edit Log is mandatory and cannot be disabled** (Companies Act audit-trail rule, effective 1 Apr 2023).
- Stack (decided): TypeScript, NestJS, PostgreSQL, React.
- Architecture (decided): **Approach A** — one application, one database, internal modules.
- Cloud later (decided): app must be stateless; all storage reachable by configuration.

## 4. Approaches considered

| | Approach | Trade-off | Outcome |
|---|---|---|---|
| A | Modular monolith: one NestJS app + one Postgres, modules for ledger/vouchers/tax/banking/reports; serves UI and API | A voucher (all lines, tax, bill refs) commits in one DB transaction — trivially correct. Scales as one unit, which is ample for accounting volumes. | **Chosen** |
| B | Microservices (ledger, tax, reports separate) | Independent deploys, but a voucher spans services → distributed transactions to keep books balanced. Complexity with no payoff at this scale. | Rejected |
| C | A + message queue (factory apps publish events) | Factory apps survive accounting downtime, but adds infra and async failure handling. | Deferred — can be layered on A later |

## 5. Decided design

### 5.1 Tenancy and companies
- **Multi-tenant SaaS (confirmed)**: the owner's own businesses *and* unrelated customers share one
  deployment. **Organisation** = tenant → many **Companies**. Each company has fully separate books.
- Isolation enforced in the database, not only in code: every tenant table has `org_id` + `company_id`,
  and **Postgres Row-Level Security** policies filter on the session's org; the app sets
  `app.org_id` per request/transaction. A missing scope returns no rows rather than all rows.
- Platform layer (owner's staff): organisation signup/onboarding, plan/status (active/suspended),
  platform admin console. Platform admins cannot read tenant books without an explicit, logged
  support-access grant from the tenant owner.
- Company fields: name, address, PAN, TAN, FY start month (default April), books-beginning date,
  base currency INR, `locked_until` date (period lock).
- **Multiple GSTINs per company (confirmed)**: `gst_registrations` table (company, GSTIN, state,
  registration type, address, effective-from). Every GST-bearing voucher carries `gst_registration_id`;
  intra/inter-state is judged against **that registration's state**. Voucher numbering series,
  GSTR-1/3B, 2B reconciliation and all GST reports are **per GSTIN**. Factory API keys can be pinned
  to a default GSTIN.
- Users belong to an organisation and get a **role per company** (optionally restricted to specific
  GSTINs/branches and voucher types). Owner-level users manage their org's users and API keys.

### 5.2 Chart of accounts
- **Groups**: the 28 Tally-equivalent predefined groups seeded per company (15 primary, 13 sub-groups),
  marked system (not deletable). Users may add sub-groups.
  Group attributes: nature (Asset / Liability / Income / Expense), parent, `affects_gross_profit`
  (Direct vs Indirect, for the trading section of P&L), behaves-like (e.g. bank, cash, sundry debtor).
- **Ledgers**: name, alias, optional `code` (stable external key for API), group, opening balance (Dr/Cr),
  flags: bill-wise on/off with default credit days, cost-centre applicable, credit limit.
  Party details (address, state, GSTIN, registration type, PAN), GST applicability for
  income/expense ledgers (HSN/SAC, rate), TDS details (section, deductee type), bank details for bank ledgers.
- Opening balances: allowed to be entered gradually; any Dr/Cr mismatch is shown, as in Tally, as
  "Difference in opening balances" on the Balance Sheet and Trial Balance (never silently absorbed).
- Profit & Loss A/c is a system ledger; P&L of past years accumulates into it automatically
  (no year-end closing entries; balances are always computed).

### 5.3 Vouchers
- Voucher types seeded: Contra, Payment, Receipt, Journal, Sales, Purchase, Credit Note, Debit Note.
  Users can create custom types under a base type, each with its own numbering
  (auto / manual, prefix/suffix, restart each FY).
- Tables:
  - `vouchers`: company, type, number, date, narration, party ledger (optional), source
    (`ui` or app id), `external_ref`, status (`active` / `cancelled`), created/updated by/at.
  - `voucher_entries`: voucher, ledger, signed amount (Dr positive, Cr negative), line narration, bank date.
  - `bill_allocations`: entry, kind (New Ref / Agst Ref / Advance / On Account), bill name, due date, amount.
  - `cost_allocations`: entry, cost centre, amount.
  - `gst_lines`: voucher, taxable ledger, HSN/SAC, taxable value, rates and CGST/SGST/IGST/cess amounts,
    place of supply, reverse charge flag.
  - `tds_lines`: voucher, section, deductee ledger, base amount, rate, TDS amount.
- **Balance rule enforced in the database**: a deferred constraint trigger rejects any transaction
  where a voucher's entries don't sum to zero. App-level validation is a nicety on top, not the guarantee.
- **Money**: `numeric(18,2)` in Postgres, `decimal.js` (or equivalent) in TS. Never JS `number` for money.
  Rounding per GST line; a Round Off ledger absorbs invoice-level rounding.
- **Invoice mode** for Sales/Purchase/Credit/Debit Note: user (or API) supplies party + lines
  (ledger, HSN, taxable value, rate); the engine computes GST split (intra-state → CGST+SGST,
  inter-state → IGST by place of supply) and generates the Dr/Cr entries. Accounting mode is also available.
- Editing: vouchers may be altered or cancelled only if their date is after `locked_until`.
  Every create/alter/cancel/delete writes the Edit Log. Cancel keeps the number and zeroes the effect.
- **API-posted vouchers are read-only in the UI** — corrections go through the source app (re-post via API)
  or a separate journal. *(Builder/owner call — see §7.)*

### 5.4 Bill-wise, credit, cost centres, budgets
- Bill-wise outstanding derived from `bill_allocations`; powers receivables/payables, ageing,
  and party payment performance (average days to pay).
- Credit limit per party: setting per company = warn or block when a Sales voucher would exceed it.
- Cost categories → cost centres (tree). Allocation on entries of cost-centre-applicable ledgers.
- Budgets: named, per period, amounts on groups/ledgers/cost centres; variance reports.

### 5.5 Banking
- Bank reconciliation: per bank ledger, mark bank date on entries; import statement (CSV/Excel)
  and auto-match on amount + reference/cheque no + date window; manual match for the rest; BRS report.
- Cheque details on payment/receipt entries; deposit slip printing; post-dated cheque register.

### 5.6 GST and TDS (Phase 1 scope)
- GST: calculation (as 5.3), GSTR-1 and GSTR-3B reports with portal-compatible **JSON export**,
  GSTR-2B JSON **import + reconciliation** against purchase books (matched / mismatched / missing),
  mismatch report exportable to send to suppliers, vouchers changed during reconciliation flagged.
  Reverse charge and advances handled.
- TDS: sections with rates/thresholds, auto-calc on expense/party vouchers, TDS payable tracking,
  26Q/27Q data export.

### 5.7 Reports (all computed from entries, all drillable, all exportable to Excel/PDF)
Balance Sheet, Profit & Loss (trading + P&L sections), Trial Balance, Cash Flow, Funds Flow, Day Book,
Ledger, Group Summary/Vouchers, Sales/Purchase/Journal/Cash/Bank registers, Receivables/Payables outstanding,
Ageing, Party payment performance, Cost centre reports, Budget variance, Ratio analysis, GST reports,
TDS reports, BRS, Edit Log viewer.
- Any report for any date range; comparison of two periods side by side.
- **Group company**: consolidated BS/P&L across selected companies by summing (no inter-company
  elimination in Phase 1).
- Performance: plain SQL aggregates over indexed `voucher_entries(company_id, ledger_id, date)`.
  No cached balances in Phase 1. If reports get slow, add a rebuildable daily balance table — never
  a hand-maintained running balance.

### 5.8 Users, roles, audit
- Auth: email + password (argon2), session tokens; MFA later.
- Roles per company: Owner, Admin, Accountant, Data Entry (create only, no alter of others' vouchers),
  Viewer, Auditor (read-only + Edit Log).
- **Edit Log**: append-only table (no UPDATE/DELETE grants for the app DB user) recording
  entity, action, before/after JSON, user or API app, timestamp, IP. Covers vouchers and masters.

### 5.9 Integration API
- REST under `/api/v1`, OpenAPI spec generated from the code; this is the contract factory apps use.
- Auth: **API key per factory app**, scoped to specific companies and permissions (post vouchers,
  upsert masters, read reports).
- **Idempotency**: `(company_id, source_app, external_ref)` is unique. Re-posting the same ref returns
  the existing voucher; posting the same ref with different content returns 409.
- Ledgers can be referenced by id or `code`, so factory apps can upsert their customers/suppliers
  as party ledgers with their own codes.
- Endpoints (Phase 1): upsert/list ledgers; post voucher (invoice mode or accounting mode);
  cancel voucher by external_ref; get voucher; ledger balance and statement; party outstanding;
  BS / P&L / Trial Balance.
- **Corrections**: `PUT /vouchers/{external_ref}` replaces the whole voucher (same ref, new content),
  subject to the period lock, written to the Edit Log as an alter. Plain re-POST of an existing ref with
  identical content returns the existing voucher; with different content → 409 (use PUT).
  Cancel keeps the ref reserved; a cancelled ref cannot be re-posted, only PUT (reactivates).
- **Voucher numbers**: the source app is the invoice issuer, so an API-posted voucher's number is the
  number the app sends (its legal invoice number). Each source app gets its own voucher type
  (e.g. "Sales – Factory A"), so its series is separate and GSTR-1 document summary reports it per series.
  Uniqueness of number enforced per voucher type per FY.
- **Credit limits do not block API posts** — the invoice already exists in the factory app; the response
  carries a `warnings: ["credit_limit_exceeded"]` flag instead. Blocking applies to UI entry only.
- Webhooks: not in Phase 1.

### 5.10 UI
- React (Vite) SPA, keyboard-first: Tally-familiar shortcuts (F4–F9 voucher types, Alt+C create master
  inline, Ctrl+A accept, Esc back), Enter moves between fields, fast ledger search-as-you-type.
- Print/PDF of GST tax invoice, credit note and debit note for vouchers entered in the UI
  (one clean template; company logo, bank details, terms on the company master). API-posted
  vouchers are printed by their source app.
- Gateway-style home: Create / Alter / Vouchers / Day Book / Reports.
- Indian number and date formats.

### 5.11 Cloud-readiness
- App is stateless; all config via environment variables (12-factor).
- Database by connection string — works unchanged with managed Postgres (RDS/Cloud SQL/Neon etc.).
- All files (statement uploads, exports, attachments, backups) go through the **S3 API**; locally
  served by MinIO in Docker Compose. Moving to AWS S3 / R2 / GCS-interop = change endpoint + keys.
- No writes to local disk except temp.
- Docker image for the app; `docker compose up` brings up app + Postgres + MinIO for development.

### 5.12 Repository layout
pnpm monorepo:
- `apps/api` — NestJS
- `apps/web` — React
- `packages/shared` — API types, money helpers, Indian formatting

Tests: unit tests for posting/GST/TDS math; integration tests against a real Postgres (Docker)
for the balance constraint, idempotency, period lock, and every report against a hand-computed fixture
company.

## 5.13 UI and wiring
Design system and sample screens: design canvas https://claude.ai/artifact/MUjhBAXcVBhwA57faP2tH6
(source in `design/canvas/project/`). Screen → API → table/column wiring, including the full
column list referenced here: `docs/design/2026-11-20-ui-wiring.md`. That document adds
`memberships`, `gstr2b_lines`, `bank_statement_lines`, `api_apps`, `api_post_failures` and
`voucher_number_seq` to the schema.

## 6. Left to the builder
ORM/query layer (must support `numeric` precisely and raw SQL for reports), UI component library,
PDF/Excel export libraries, migration tool, exact API payload shapes, the order of modules
within Phase 1 (suggested: masters → vouchers + balance constraint → core reports → bill-wise →
GST → TDS → banking → budgets/cost centres → API keys + idempotency → edit-log viewer).

## 7. Calls made without the owner (please check)
1. API-posted vouchers are read-only in the accounting UI (prevents the factory app and the books drifting apart).
2. Edits allowed until the period lock date, all logged — rather than strictly immutable vouchers (matches Tally users' expectations; the law requires an audit trail, not immutability).
3. e-Invoice/e-Way Bill and direct GST portal filing deferred; Phase 1 produces portal-ready JSON instead (portal APIs need a GSP contract).
4. Consolidation sums companies without inter-company elimination.
5. No inventory in Phase 1; Sales/Purchase vouchers carry ledger lines with HSN, not stock items.
6. Project location: `C:\Users\Archit Jain\accounting-engine`.
