# Plan 1 — rulings and deferred follow-ups

Carried forward from the Plan 1 build ledger (2026-11-20). Rulings are decisions made during the build; deferred items are known minor gaps triaged as safe to wait.

## Rulings
- Ruling: migrator connection = postgres superuser (DATABASE_URL_MIGRATOR) in dev/test — simplest; it owns tables and creates bahi_app — if wrong, prod needs a dedicated owner role (one migration line).
- Ruling: `bahi_app` role created with `DO $$ … if not exists` because roles are cluster-wide and the test DB is recreated — avoids failure on rerun — none.
- Ruling: signup creates org via auth_create_org then sets app.org_id in the same tx before inserting the user/membership — keeps RLS on for users — none.
- Ruling: plan's Node floor "22+" with machine Node 26; pin engines ">=22" — none.
- Task 4: Ruling: duplicate email on signup/member-create → 409 EMAIL_TAKEN "An account with this email already exists." (users.email is globally unique) — cost if wrong: copy change
- Task 4: Ruling: only an owner may grant the owner role or change/remove a member whose current role is owner → 403 FORBIDDEN — spec makes owner the top role (company.manage/users.manage shared with admin, but owner must be protected from takeover) — cost if wrong: owners must do these themselves.
- Task 5: Ruling: masters migration file is 0003_masters.sql (0002_auth.sql taken by Task 4) — none.
- Task 6: Ruling: INVALID_GSTIN copy — wrong length → "GSTIN has 15 characters; this has {n}." (wiring §4.6); right length but bad format/checksum → "This GSTIN isn't valid. Check it for typos."; trim + uppercase input before validating — wiring only fixed the length case — cost: copy.
- Task 7: Ruling: Task 7 (where voucher_entries is born) also completes ledgerBalance (opening + sum of entries of active vouchers dated ≤ asOf) and LEDGER_IN_USE on delete — keeps the "// Task 8" stub from outliving the table — cost: slightly larger Task 7.
- Task 8: Ruling: add migration 0006_voucher_integrity.sql with same-company FKs for vouchers.voucher_type_id, vouchers.party_ledger_id and bill_allocations→entry (company_id) — reviewer out-of-scope note; cheap now — cost: one migration.
- Task 8: Ruling: UI PUT/cancel on a source='api' voucher → 409 API_VOUCHER_READONLY "Correct this in the app that posted it, or post a journal." (spec 5.3); altering/cancelling a cancelled voucher → 409 VOUCHER_CANCELLED "This voucher is cancelled and can't be changed."; TOO_FEW_LINES → 400 "A voucher needs at least two lines."
- Task 9: Ruling: bills = allocations of kind new_ref/agst_ref/advance grouped by (party, bill_name); on_account allocations are not bills and fall into `unallocated` (matches plan's expected unallocated −5,000) — cost: none.
- Task 9: Ruling: debtor/creditor tree = groups whose behaves_as is sundry_debtor/sundry_creditor (Task 6 propagates behaves_as to subgroups) — simpler than recursive CTE — cost: none.
- Task 9: Ruling: open-bills endpoint allowed with voucher.create OR report.view (data entry needs it while entering); outstanding report needs report.view.
- Task 10: Ruling: Trial Balance shows income/expense ledgers' movement within the FY of asOf; earlier FYs' net profit rolls into the P&L A/c line (Tally behaviour) — cost: none in the single-FY fixture.
- Task 10: Ruling: BS profitAndLoss = {opening: P&L A/c ledger opening + net profit books_from→day before FY start, currentPeriod: net profit FY start→asOf, total}; P&L A/c ledger excluded from the Capital Account rollup; profit sits on liabilities, loss on assets (as positive). openingDifference = {amount, side:'assets'|'liabilities'} where −Σopening_amount Dr → assets.
- Task 10: Ruling: set Decimal precision 40 in packages/shared money.ts (Task 2 deferred minor) — report rollups sum many amounts.
- Task 10: Ruling: system ledgers may be renamed but not moved to another group (409 SYSTEM_LEDGER_GROUP "Built-in ledgers can't be moved to another group."); P&L A/c found by is_system within Capital Account… simpler: by is_system (only seeded system ledger). Group summary drill-down follows Balance Sheet convention (P&L A/c ledger excluded from Capital Account) so drill-down matches the sheet — cost: group summary differs from TB for Capital Account.
- Task 12: review → reviewer flagged commit trailer "should be Haiku 5.5". Ruling: finding is wrong — the attribution rule for this session names Claude Opus 5.5; the reviewer read its own model's reminder — commit stands — cost if wrong: one amended trailer.
- Final review: Ruling: VERSION_CONFLICT keeps the simpler copy "Someone else changed this voucher. Reload to see their version." (Task 8 ruling) — wiring §4.6's {user}/{time} variant deferred to UI plan — cost: copy.
- Final review: Ruling: bahi_app role password comes from env BAHI_APP_PASSWORD (migration creates LOGIN role with no password; migrate() sets it via ALTER ROLE when the env var is present) — keeps secrets out of git — cost: one env var in deploy.

## Deferred follow-ups
- Task 1: minor (deferred): jest.config regex escapes; migrate-cli no .catch; no advisory lock in migrate(); pg Pool lacks 'error' listener; no direct withOrgTx/migrate tests; duplicated test env defaults. (Cheap ones folded into fix round 1 as optional.)
- Task 1: minor (deferred): 5xx HttpExceptions collapse to 500 INTERNAL (envelope.filter.ts:73-77); db-name guard untested
- Task 2: minor (deferred): Decimal precision 20 sig digits (carry fix precision:40 into Task 10 dispatch — report rollups); negative-zero in splitDrCr/formatINR; abbr not grouped; missing edge tests (16-digit, boundary dates, -0); fyOf no input validation; root `pnpm test` runs only api
- Task 3: minor (deferred): isolation tests only cover companies INSERT; auth_create_org unlimited (rate-limit at API layer later)
- Task 3: minor (deferred): existing bahi_owner not forced BYPASSRLS (add alter role); ALTER FUNCTION OWNER needs create-on-schema for non-superuser migrator; tests leave org Z rows behind
- Task 4: minor (deferred): executeTakeFirstOrThrow on /me cosmetic 500
- Task 4: minor (deferred): mutual owner-demotion deadlock → 500 (lock owner rows in consistent order); UUID regex imported from guard into members controller (move to common); 'disabled' status value unverified; members create reuses existing same-org user silently
- Task 5: minor (deferred): edit_log TRUNCATE (default privileges don't grant truncate — likely fine, confirm); owner-check after body validation; same-value PATCH still logs alter; non-UUID entityId on edit-log → 500; pan not format-checked
- Task 6: minor (deferred): N+1 balance in search (batch in Task 10); no-op PATCH still logs alter
- Task 6: minor (deferred): GSTIN >50 chars gets generic "too long" copy; full-suite evidence in fix report unquantified
- Task 7: minor (deferred): NO_ORG_CONTEXT means every voucher write/cascade needs org context (maintenance scripts must set_config); old org-composite FKs now redundant
- Task 8: minor (deferred): idempotency key reused with different body returns old voucher (revisit in integration-API plan); cancel has no If-Match; API_VOUCHER_READONLY untestable until Plan 6
- Task 9: minor (deferred): bill_date from min over all kinds (prefer new_ref); N+1 ledgerBalance per party; on-account-only parties omitted from parties[]; missing tests (billwise opening → unallocated, advance-only bill, cross-company 404, 403); manual OR permission check
- Task 10: minor (deferred): console.error vs Logger; non-April FY test
- Task 10: minor (deferred): enforce one is_system ledger per company with a partial unique index; 'INTERNAL' code string unverified vs filter
- Task 11: minor (deferred): profitLoss doesn't use incomeExpense (equivalent; guarded by e2e); asOfOf imported from reports controller (move to common/dates.ts); per-month chart re-query; thin dueThisWeek / non-April FY / reconciled tests
- Task 12: minor (deferred): smoke test reads voucher_types via DB and uses `as any`
- Final review: re-review clean (all 11 addressed). Residual minors: FK 23503 on delete/post race may surface as 500; I/E statement spanning FY boundary does not reset running balance.
