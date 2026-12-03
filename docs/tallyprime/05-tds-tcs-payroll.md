# TDS, TCS, payroll

## TDS setup
- F11 enable TDS; deductor TAN, type, responsible person; options to ignore exemption limits, apply TDS on stock items, surcharge and cess slabs.
- **Nature of Payment** master: section, payment code, rates with and without PAN, threshold, dated history.
- Ledgers: duty ledger under Duties & Taxes (type TDS). Expense ledger "TDS applicable" with nature. Party "TDS deductible" with deductee type, deduct in same voucher, zero/lower certificate, PAN or PANAPPLIED / PANINVALID / PANNOTAVBL. Fixed asset ledgers can add TDS to cost.

## TDS flow
1. Deduct on expense, purchase or advance.
2. Pay: Payment voucher > Ctrl+F > Stat Payment > TDS and period. Late fee is a separate payment type. If another company paid, use a journal.
3. TDS Reports: Ledgers without PAN, TDS Outstandings (due date, overdue days), Challan Reconciliation (BSR code, challan number and date; Alt+R).
4. Recompute the return, export .txt, validate with the Protean FVU and .csi challan file, file with Form 27A. Unreconciled challans drop deductee details from the file.

## Income-tax Act 2025 (from 1 April 2026)
- Periods up to 31 Mar 2026 use old forms. Later periods use new forms **138, 140, 143, 144**. Tally's FAQ confirms 140 replaces 26Q. [BG: 138 replaces 24Q, 143 replaces 27EQ, 144 replaces 27Q.]
- Sections become **392** (salary and PF), **393(1)** residents, **393(2)** non-residents, **393(3)** others, each with a numeric **payment code**.
- In Tally, create a **new** Nature of Payment and re-link ledgers with revised applicability 01-Apr-2026. Editing the old section or code would alter past returns.

Common resident codes:

| Payment | 393(1) table | Code |
|---|---|---|
| Insurance commission | 1(i) | 1005 |
| Other commission or brokerage | 1(ii) | 1006 |
| Rent, machinery | 2(ii).D(a) | 1008 |
| Rent, other | 2(ii).D(b) | 1009 |
| Interest on securities | 5(i) | 1019 |
| Interest, senior / non-senior | 5(ii).D(a) / D(b) | 1020 / 1021 |
| Interest other than securities | 5(iii) | 1022 |
| Contractor, individual-HUF / other | 6(i).D(a) / D(b) | 1023 / 1024 |
| Technical fees, film royalty, call centre | 6(iii).D(a) | 1026 |
| Professional fees | 6(iii).D(b) | 1027 |
| Director fees | 6(iii).D(b) | 1028 |
| Dividend | 7 | 1029 |
| Purchase of goods (old 194Q) | 8(ii) | 1031 |
| Benefit or perquisite | 8(iv) | 1033 |
| E-commerce participant | 8(v) | 1035 |
| Virtual digital asset | 8(vi) | 1037 |

393(2) uses 1039-1057. 393(3) uses 1058-1067 (winnings, cash payments, NSS, partner payments at 1067). Full list: https://help.tallysolutions.com/tds-nature-of-payment-income-tax-act/ . **Verify codes and rates against the Act before relying on them.**

Limits Tally's own FAQ admits: no zero/lower deduction for 393(1) 8(ii) (workaround: section 194Q with code 1031); no 194N-style calculation; 395(1)/(2) provisions not selectable (use 197/197A); nature of remittance not updated; the no-PAN rate for 8(ii) defaults to 20% and must be set to 5% by hand.

## TCS
Nature of Goods master: section, code, rates, threshold, tax on whole or excess, on billing or on receipt. Applied through item, stock group, sales/purchase ledger or party (buyer type, lower-rate certificate), with a TCS duty ledger. Tally notes 206C(1H) sales TCS was removed from 1 Apr 2025.

## Payroll
- F11 Maintain Payroll and Payroll Statutory.
- Masters: employee categories, groups, employees (statutory and tax regime details), payroll units, attendance and production types, **pay heads** (earnings, deductions, employer contributions, gratuity, loans, reimbursements). A predefined pay-head XML can be imported.
- [BG] Pay-head calculation types: On Attendance, Flat Rate, As Computed Value (formula or slabs), On Production, As User Defined Value.
- **Salary structure** per employee or group, effective-dated, with revisions and arrears.
- Monthly: Attendance voucher > Payroll voucher (autofill: salary, employer PF/ESI and so on) accrues to payables > salary payment > statutory payments.
- Reports: pay slips, pay sheet, payroll register, attendance; PF forms and ECR, ESI forms, PT, NPS; Form 24Q, Form 16, 12BA (names as on Tally's pages; new-Act forms apply from FY 2026-27).
