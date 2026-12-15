# FileIt: accounting and ERP design, part 4: delivery

## 1. Tally parity checklist

| Tally Prime area | FileIt | Release |
|---|---|---|
| Groups, ledgers, voucher types and classes | A1, A2 | R0, R1 |
| Contra, payment, receipt, journal, sales, purchase, credit and debit note | A2 | R0, R1 |
| Memo, reversing journal, optional, post-dated | A2 | R1 |
| Bill-wise, interest, credit limit, ageing, payment performance | A3, A9 | R0 to R4 |
| Cost categories, centres, classes; budgets; scenarios | A7, I3 | R1, R4 |
| Banking: reconciliation, cheques, deposit slips, post-dated, e-payments, feeds | A4 | R1 |
| Multi-currency | A10 | R4 |
| GST: multi-GSTIN, returns, 2B reconciliation, IMS, e-invoice, e-way, RCM, composition | A5 | R1 |
| TDS, TCS | A6 | R1 |
| MSME tracking | A3 | R1 |
| Stock items, groups, categories, units, batches, expiry, price levels, reorder | S1 to S4, T4 | R2 |
| Godowns, transfer, physical stock, stock journal, rejections | S2, S4 | R2 |
| Orders, delivery and receipt notes, tracking numbers, actual and billed quantity, zero value | T2, T3, T6, T7 | R2 |
| Landed cost, valuation methods | S3 | R2 |
| BOM, manufacturing journal, job costing, job work in and out | M1, M3, M4, M6 | R3 |
| POS | T5 | R5 |
| Payroll with statutory | H1 to H3 | R4 |
| Fixed assets (basic in Tally) | A8, fuller | R4 |
| Group company | A12, with elimination | R1 sum, R4 eliminate |
| Edit Log, security levels, audit | P1, P4 | R0, R1 |
| Reports, drill-down, save view, Go To, print, email, WhatsApp, Excel | I1, P3, P6 | R1 |
| Multilingual print and screens | P3, Web UI | R2 print, R5 screens |
| Import and export | P7 | R1 |
| Remote access | Native web and phone | R1 |
| TallyVault, backup, data split | Encryption, managed backup; split not needed | R1 |
| TDL customisation | Custom fields, templates, report builder, API | R1 to R4 |

**Beyond Tally:** approvals, document links, MRP, shop floor, quality, portals, CRM, payment runs, three-way match, ownership switch for other software, webhooks, books health checks, cash forecast, bill scanning, true multi-tenant access.

## 2. Report catalogue

| Family | Reports |
|---|---|
| Financial | Balance Sheet, P&L, Trial Balance, Schedule III statements and notes, cash flow, funds flow, ratios, comparative, branch, project, consolidated |
| Books | Day book, cash, bank, ledger, group, journal, sales, purchase, note registers, monthly summaries |
| Receivable, payable | Outstanding, ageing, bill history, statements, confirmations, overdue interest, follow-ups, MSME register, payer behaviour |
| GST | GSTR-1, 1A, 3B, 9, 9C, 4, 6, CMP-08, ITC-04, HSN summary, 2B match, IMS, ITC ledger, RCM, e-invoice, e-way, set-off, liability ledger |
| TDS, TCS | Computation, outstanding, challan, returns, certificates, lower deduction, tax credit match |
| Banking | Reconciliation, uncleared, cheque registers, payment run, cash position, limits and drawing power |
| Sales | Orders pending, fulfilment, sales by every dimension, price variance, margin, returns, salesperson, commission, quotation conversion |
| Purchase | Orders pending, received not billed, price history, supplier scorecard, landed cost, rate contract use |
| Stock | Summary, ledger, movement, lot trace, ageing, expiry, reorder, negative, valuation, count variance, consignment, with job workers |
| Make | Plan, work order status, WIP, consumption against BOM, efficiency, rejection, job-work register, downtime, cost and variance |
| Material | Party material statement, loss, unfixed position, customer metal |
| People | Register, attendance, leave, payslip, PF, ESI, PT, TDS, bonus, gratuity, cost by centre |
| Assets | Register, depreciation both books, additions and disposals, verification |
| Control | Edit Log, voids and cancels, backdated entries, period reopen, access changes, duplicate risk, tie-outs, exceptions, API failures |

## 3. Screens and navigation

Top navbar (chosen design): **Home · Vouchers · Sales · Purchase · Stock · Make · People · Banking · Taxes · Reports · Set up**. A company sees only the menus its modules and the user's role allow. An *Accounts only* company sees Home, Vouchers, Banking, Taxes, Reports and Set up.

Four page types cover almost everything: **register** (list with totals), **document** (entry), **statement** (drill-down report), **board** (stages). Estimated screens: R1 70, R2 60, R3 45, R4 55, R5 50. The wiring document gains a section per release before its screens are built. Voucher entry, approvals, receipts, stock counts, shop floor, attendance and claims are designed phone-first.

## 4. Quality targets

| Area | Target |
|---|---|
| Speed | Save a voucher p95 300 ms; ledger search 100 ms; Balance Sheet 2 s on 50 lakh entries; API post p95 400 ms |
| Scale | 1,000 companies, 10 crore entries on one database; `voucher_entries` and `stock_moves` partitioned by year when a table passes 5 crore rows |
| Concurrency | 200 people posting in one company without lost numbers or wrong balances |
| Availability | 99.9% monthly; read-only mode during maintenance |
| Recovery | Lose at most 5 minutes; back within 1 hour; restore drill each quarter |
| Hosting | Database, files and backups in an Indian region; daily backup on a server in India |
| Retention | Books, logs and attachments at least 8 years; leaving customers get a full export |
| Security | Tenant-isolation tests on every table, dependency scanning, yearly penetration test, secrets in a vault |
| Privacy | Consent, access, correction and erasure where law allows; books can't be erased inside retention |
| Accessibility | WCAG 2.2 AA, full keyboard use, 44 px touch targets |
| Tests | Database-level tests for every invariant; a fixture company per profile; the worked example; property tests that random documents always tie out |

## 5. Releases

Each release is usable on its own. R0 is built and waiting to be merged.

| Release | What a customer can do after it | Plans |
|---|---|---|
| **R0 Core ledger** | Post basic vouchers, see statements and outstanding through the API | 1 (done) |
| **R1 Complete accounting** | Run a full GST-registered business and connect a factory app, on screen | 2 to 13 |
| **R2 Trade and stock** | Quotation to cash, purchase to pay, stock with valuation | 14 to 20 |
| **R3 Make** | Plan, produce, job work, quality, cost, material accounts | 21 to 26 |
| **R4 People and assets** | Payroll, fixed assets, loans, currency, claims, groups, forecasts | 27 to 33 |
| **R5 Reach** | Portals, POS, after-sales, maintenance, assistant, more languages | 34 to 39 |

```mermaid
flowchart LR
  R0[R0 Core ledger<br/>built] --> P2[2 Parties, branches,<br/>statutory packs]
  P2 --> P3[3 Document engine<br/>and approvals]
  P3 --> P4[4 Invoices, bills,<br/>GST computation]
  P4 --> P5[5 GST returns, 2B, IMS]
  P4 --> P6[6 TDS and TCS]
  P4 --> P7[7 Banking]
  P4 --> P8[8 Cost centres, budgets]
  P4 --> P9[9 Integration API]
  P5 --> P10[10 E-invoice, e-way]
  P5 --> P11[11 Close, tie-outs, exports]
  P6 --> P11
  P7 --> P11
  P9 --> P13
  P8 --> P12[12 Web UI core]
  P11 --> P12
  P12 --> P13[13 Platform console,<br/>MFA, go-live]
  P13 --> R2[R2 Trade and stock]
  R2 --> R3[R3 Make]
  R2 --> R4[R4 People and assets]
  R3 --> R5[R5 Reach]
  R4 --> R5
```

| Plan | Delivers | Replaces in the old roadmap |
|---|---|---|
| 2 | Parties, party registrations, branches, tax classes, GST and TDS packs, migration from ledger party fields | new |
| 3 | Document engine, links, approvals, attachments, templates, roles and scopes | new |
| 4 | Invoice mode, direct supplier bills, credit and debit notes, GST computation, per-GSTIN ledgers and series, invoice PDF | Plan 2, part |
| 5 | GSTR-1, 1A, 3B, 2B match, IMS, set-off, ITC holds | Plan 2, part |
| 6 | TDS and TCS on dated packs | Plan 3 |
| 7 | Bank import, matching, BRS, cheques, payment runs | Plan 4 |
| 8 | Cost centres, projects, budgets, credit control, cash and funds flow, comparison | Plan 5 |
| 9 | API keys, idempotency, ownership switch, webhooks, error inbox, AKOIRAH and Jewelrex mapping | Plan 6 |
| 10 | E-invoice and e-way bill through a GSP | new |
| 11 | Close checklist, tie-outs, Edit Log hash chain, Excel and PDF, audit file | Plan 7, part |
| 12 | Web UI for everything in R1 | Plan 8 |
| 13 | Platform console, billing, MFA, backup drill, production hosting | Plan 7, part |

In R1, T3 and T7 are the direct forms only: an invoice or bill with ledger lines or simple item names. Orders, receipts and stock arrive in R2, and the same documents gain the links.

## 6. Changes to what is already built

| Built | Change needed | Risk |
|---|---|---|
| `ledgers.gstin`, `party_state_code`, credit fields | Copy to `parties` and `party_registrations`; keep columns readable for one release | Low |
| `companies` → `gst_registrations` | Add `branches`; one default branch per company | Low |
| `vouchers.status` active or cancelled | Add draft, pending, memo, optional, post_dated. Balances already count `active` only; a test pins it | Medium |
| `vouchers.source` ui or api | Add `module` and source document columns | Low |
| Six fixed roles | Become editable templates; the permission helper reads from the database | Medium |
| `edit_log` | Add entities and the hash chain | Low |
| Reports | Closing stock line from S3, factory app or manual | Medium |
| Deferred items in the Plan 1 follow-ups | Fold each into the plan that touches its area | Low |

## 7. Decisions made in this design: please check

1. **FileIt holds generic ERP; factory apps keep industry-specific work**, with one owner per data domain (part 1, section 8).
2. **Closing stock is computed, as in Tally**, not posted on every movement (part 1, section 10.4).
3. **Weighted average** is the default valuation. FIFO and actual cost are options.
4. **Order of work:** complete accounting first, then trade and stock, then manufacturing, then payroll and assets.
5. **Web UI for accounting comes inside R1** (Plan 12), before any ERP module.
6. **A branch belongs to one GSTIN** and can't be moved.
7. **The assistant never posts or sends.** It drafts.
8. **Payroll is in FileIt** but late (R4), because state rules under the labour codes are still arriving.
9. **Material (gram) accounts** exist in FileIt for companies without a factory app; AKOIRAH and Jewelrex keep theirs.
10. **Customers means both** FileIt's customers (separate organisations) and a company's own customers (portal users).

## 8. Questions only the owner can answer

None of these block Plans 2 and 3.

1. Beyond AKOIRAH and Jewelrex, which factories will connect, and what do they make? This decides whether M1 to M6 fit or need a second look.
2. Will FileIt be sold to the public, or only to your own clients? This decides how much of P8 (plans, billing) R1 needs.
3. Which GSP, bank and WhatsApp providers do you already have contracts with?
4. Who enters data today in each factory, and in which language?
5. Is there a date by which the first company must be live?

## 9. Statutory items to confirm before the plan that uses them

Research on 25 Nov 2026 found reliable agreement on the first three rows and conflicting or missing sources on the rest. Each becomes a dated pack entry after checking the official notification, reviewed by a chartered accountant.

| Item | What was found | Confirm before |
|---|---|---|
| GST slabs | 5%, 18% and 40% since 22 Sep 2025; 12% and 28% removed | Plan 2 |
| TDS law | Income-tax Act 2025 from 1 Apr 2026: section 392 salary, 393 other, 394 TCS; Forms 138, 140, 144 | Plan 6; TCS form and payment codes need the Rules |
| Audit trail | Edit log can't be disabled, from FY starting 1 Apr 2023 | Done in R0 |
| 3B credit hard-locked to 2B and IMS | Sources disagree on whether and when | Plan 5 |
| E-invoice threshold | ₹5 crore; reporting age limit by turnover not confirmed | Plan 10 |
| E-way bill changes of Aug 2026 | Reported without detail | Plan 10 |
| ITC-04 and job-work return periods | Not found in this research | Plan 22 |
| Labour codes | Central rules notified 8 May 2026; several state rules awaited | Plan 27 |
| Daily backup in India, 8-year retention | Partly confirmed | Plan 13 |
| MSME payment limits and interest | Not researched yet | Plan 8 |

Sources used: [Tally, GST rates](https://tallysolutions.com/gst/new-gst-rate-structure/), [GST Council FAQ](https://gstcouncil.gov.in/sites/default/files/2025-09/faq.pdf), [Zoho, TDS and TCS changes](https://www.zoho.com/in/books/academy/taxes-and-compliance/income-tax-act-tds-tcs-updates-india.html), [ClearTax, TDS from April 2026](https://cleartax.in/s/tds-and-tcs-changes-from-april-2026), [Income Tax Department FAQ](https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tax-payments-faq?mobile-app=1), [EY, labour code rules](https://www.ey.com/en_in/technical/alerts-hub/2026/05/final-rules-published-by-central-government-under-new-labour-codes), [Microsoft, India edit log](https://learn.microsoft.com/fr-fr/dynamics365/business-central/localfunctionality/india/india-audit-trail-edit-logs-accounting-software), [ITC locking commentary](https://www.anukram.in/blog/gstr-3b-itc-locking-ims-july-2026.html).

## 10. Risks

| Risk | Answer |
|---|---|
| Scope is several years of work for a small team | Releases stand alone. Stop after any one and have a product |
| ERP slows the accounting product | Modules off are not loaded, and voucher speed is a release test |
| Two owners of one number | Ownership switch enforced by the API, and tie-out 18 |
| Statutory change mid-build | Dated packs, checked each release |
| Computed stock mistaken by users of perpetual systems | Explained on the P&L line; accrual and tie-outs 4 and 5 |
| One database for all customers | RLS tests on every table; large customers can move to their own database by connection string |
| Posting rules misconfigured | Templates by industry, preview before posting, error names the missing ledger |

## 11. Left to the builder

Libraries for PDF, Excel, queues, charts and barcodes; exact payload shapes; index design; screen layouts inside the approved design system; pack file format; how jobs are scheduled.
