# Banking

## Reconciliation concept [BG]
Each bank line gets a **bank date** when the bank clears it. Unreconciled items explain the gap between book balance and bank balance.

## Setup (on the bank ledger)
Auto-reconciliation settings (default voucher types for deposits and withdrawals, contra or journal for inter-bank, when to apply exact matches). **Reconciliation Beginning Date** (default: FY start). **Opening BRS** for older uncleared items (date, nature, instrument, amount).

## Statement import
Alt+O > Bank Statement. CSV or Excel from the bank portal (145+ banks); this page excludes PDF, which has separate pages. Preview, then I to import, S for the summary.

## Auto reconciliation
- Exact matches come pre-linked; F8 reconciles. Manual grouping 1:1, many:1, 1:many.
- Potential matches (Alt+S) with tolerances for amount, reference zeros and characters, and a date window (default 30 days). 7.1 adds rule-wise summaries.
- For items only in books or only in bank: F8 find match. Partial match: correct the voucher or add the difference line.
- Create vouchers from bank lines singly, in bulk, or consolidated (F7, Alt+F7), optionally as optional vouchers; bill-wise details since 7.1.
- F9 set status; F8/F10 change a match; Alt+F8 unlink.

**Manual reconciliation**: type the bank date against each book line. Revert with status "System Inferred".

Usual causes of differences after migrating: missing opening BRS, wrong default period, items before the start date, vouchers without bank allocation, entries on one side only.

## Cheques
Cheque ranges and print format per bank ledger (custom formats allowed). Print from payment, contra or post-dated vouchers, singly or in batches, with or without date. Cheque Printing report and Cheque Register (blank, available, reconciled).

## Post-dated cheques
F2 future date, then Ctrl+T; PDC issue date and note. Books change on the cheque date. Post-Dated Summary by bank. An optional **Notional Bank** ledger parks them. Status: Pending, Unlinked, Regularized.

## Slips and advice
Cash deposit slip (with denominations), cheque deposit slip, and supplier payment advice with bill details (print or e-mail).

## e-Payments
Offline: export a payment instruction file and upload it to the bank (18 banks). Statuses: ready, incomplete or mismatched details, in progress, successful, unsuccessful. Import the bank's reverse file to update them.

## Connected Banking
6.0+ with TSS and a Tally.NET ID: balance and statement fetch; non-admins need approval. 7.0+: payments with OTP, limits, live status, payment advice. Banks cited: Axis, SBI, Kotak, ICICI (ICICI payments added in 7.1). Support varies by bank and release.
