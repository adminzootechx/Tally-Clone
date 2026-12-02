# Retailer and TallyPrime parity review — 2 December 2026

## Scope and confidence

Snapshot: branch `feat/gst-supply-types`, commit `870988a`, including the pre-existing uncommitted proforma changes. This is a preliminary code and automated-test review, not an exhaustive acceptance test. No browser was available, so no buttons or complete workflows were exercised through the UI. TallyPrime was not run side by side. The earlier [parity inventory](tally-parity-gaps.md) provides a more detailed, historical code-based comparison; its date and limitations matter, and it predates the current proforma work.

## Checks performed

- Shared arithmetic: 8 suites, 71 tests passed.
- API, including database-backed end-to-end tests: 22 suites, 205 tests passed, using the dedicated `bahi_test` database. The suite resets its public schema.
- Web TypeScript check passed. This is a type check, not a browser test.
- Design map checker passed: 49 modules and worked example balances.
- `pnpm test` could not run as written because the `pnpm` executable is not on PATH. Corepack was available after downloading pnpm, but the root script invokes `pnpm` by name. Equivalent package commands were run directly.

## Findings

Follow-up: the bank selection controls and stock-document history pagination were subsequently changed. The browser verification described below is still outstanding; see the current implementation and tests for the latest status.

1. **Keyboard access to bank reconciliation needs correction.** In `apps/web/src/screens/banking.tsx:71`, selection is attached to a table row and the controlled checkbox's `onChange` does nothing. Keyboard activation of the checkbox does not reliably follow the row click path. Verify with an actual browser and assistive technology, then move selection into the control and test keyboard and pointer behavior.
2. **A stock-document list is capped at 200.** `apps/api/src/stock/stock.controller.ts:199` returns the latest 200 with no cursor. If exposed through a list, older documents cannot be retrieved through that endpoint. The current stock screen does not appear to provide a stock-document history. This is separate from the historical invoice-list issue: invoice pagination is now implemented in `apps/api/src/invoices/invoices.service.ts:239`.
3. **Proforma support has changed since the earlier comparison.** Current uncommitted code includes proforma creation, alteration, cancellation and conversion paths and an API test suite. Its screen behavior and printed output remain unverified in a browser; do not label quotations generally complete on that basis.
4. **Retail inventory is partial.** Item records and average/FIFO stock valuation exist. Godowns, batches and expiry, stock groups, alternate units, reorder levels, price lists, purchase and sales orders and fulfilment links are absent or partial according to the prior code inventory. A retailer needing these cannot assume equivalent stock control.
5. **Accounting and reporting are partial.** Standard vouchers, bill allocation and core statements exist; cost centres, budgets, custom voucher types, wider registers, report comparisons and comprehensive drill-down are missing or incomplete in the prior inventory. API-only functions do not mean a business owner can perform them on screen.
6. **Tax and compliance are partial.** GST invoices and GSTR-1/3B exports exist, but the prior inventory identifies missing return scenarios, reconciliation and connected filing, e-invoicing and e-way bills. Item GST rates are not dated. Return JSON and calculations require independent validation against current portal requirements and representative cases before real filing. TDS is limited and TCS/payroll are absent in the prior inventory.
7. **Operational readiness is incomplete.** The prior inventory identifies no backup/restore workflow, missing account recovery and MFA, and no external integration API keys. Verify security and deployment requirements independently before using real customer data.

Tally's published feature descriptions include godowns and batches, price lists, cost centres, payroll and banking; its export documentation lists multiple formats. These support the categories above, but do not prove exact feature-by-feature equivalence: [TallyPrime features](https://help.tallysolutions.com/tallyprime-get-started/), [TallyPrime export](https://help.tallysolutions.com/export-data-in-tally/).

## Retailer acceptance work still required

Use an isolated test company and record inputs, expected ledger/stock/tax results, actual output, screenshots, and pass/fail for every control and role. Cover desktop, mobile, keyboard, errors and reloads. Compare equivalent cases with a specified TallyPrime release in educational or licensed mode.

1. Sign up, create company, GST registration, opening cash/bank, customers, suppliers and items; check opening balance and stock reports.
2. Record purchase, part payment, sales invoice, part receipt, outstanding ageing, return/credit note and cancellation/correction. Check that ledger, stock, tax and reports agree at every step.
3. Create, edit, print and convert a proforma; verify no accounting or stock posting before conversion, duplicate conversion, cancellation and audit history.
4. Import a bank statement, match and undo, create a voucher from an unmatched line, reconcile, and check keyboard-only operation.
5. Exercise every navigation link, button, form validation, filter, pagination control, print action, keyboard shortcut and permission for each role; include failure, empty and large-data states.
6. Check GST cases against current official requirements, portal/offline tools and a qualified accountant, including rate changes and amendments. Validate exported files rather than assuming acceptance from JSON generation.
7. Verify period locks, concurrency, double-entry balance, stock corrections, audit history, company isolation, backup and restore under failure conditions.

## Priority

First establish a working browser-test environment and complete the acceptance matrix. Then address confirmed correctness and security defects, followed by retailer essentials (inventory, purchase-to-sale workflow, tax and reports), before broader Tally parity. A production-ready conclusion requires evidence for each workflow, not just a passing suite.
