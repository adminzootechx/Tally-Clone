# FileIt: accounting and ERP design, part 1: foundation

Date: 2026-11-25
Status: Draft for owner review. Nothing in it is built unless marked "Built".
Extends: `../2026-11-20-accounting-engine-design.md` (approved). Where the two differ, section 2 lists the change.
Parts: 1 Foundation · 2 Modules (`02-modules.md`) · 3 Interrelations (`03-interrelations.md`) · 4 Delivery (`04-delivery.md`)

## 1. Intent

The owner builds software for several factories and wants one proprietary accounting product underneath all of them. The first version covered accounts only. The owner has now asked for a Tally-class product **with ERP included**, designed in depth, with every connection between parts written down.

So FileIt must work for three kinds of company on the same deployment:

| Company | Example | What FileIt does |
|---|---|---|
| Books only | A trader moving off Tally | Full accounting, GST, TDS, banking |
| Full ERP | A manufacturer with no other software | Accounting, sales, purchase, stock, production, payroll |
| Connected factory | AKOIRAH, Jewelrex | The factory app runs the floor; FileIt keeps the books and fills whichever gaps the app has |

Success means that each number has one owner, every document ends up in the books without re-entry, and anyone can click a Balance Sheet figure down to the gate entry, weighing slip or timesheet that caused it.

## 2. What changes from the approved Phase 1 spec

| Approved on 20 Nov | Now | Why |
|---|---|---|
| FileIt owns the ledger only; factory apps own stock | FileIt can also own stock, trade, production and payroll, switched on per company | The owner asked for ERP inclusions |
| Inventory, payroll, multi-currency, job work, e-invoice, interest, POS are non-goals | All are in scope, in later releases | Same |
| Party details sit on the ledger | A `parties` master, linked to one or more ledgers | A customer can also be a supplier, and needs several addresses, GSTINs and contacts |
| Company → GSTINs | Company → GSTINs → branches → warehouses | Stock transfers between two GSTINs of one company are taxable and need a place to happen |
| TDS exports 26Q and 27Q | Forms chosen by date from a statutory pack; Forms 138, 140 and 144 apply to deductions from 1 April 2026 | The Income-tax Act 2025 replaced the old forms |
| Webhooks not in Phase 1 | Outbox events and webhooks arrive with the Integration API | Connected factories need payment and credit status back |
| Consolidation without elimination | Intercompany matching and elimination added in release 4 | Needed once several group companies trade with each other |

Everything else in the approved spec stands: multi-tenant isolation by Row-Level Security, balanced vouchers enforced by the database, exact decimal money, the mandatory Edit Log, the modular monolith, TypeScript/NestJS/PostgreSQL/React, and no Tally import.

## 3. Approaches considered

| | Approach | Trade-off | Outcome |
|---|---|---|---|
| 1 | **One big ERP.** Move every factory function into FileIt and retire the factory apps | One product to sell. But hallmarking, CAD, karigar stages and certificates are specific to jewellery; every new factory would bend the core | Rejected |
| 2 | **Ledger only.** Keep FileIt as pure accounts; build ERP separately | Smallest. But a company without a factory app gets no stock or production, and it isn't what the owner asked for | Rejected |
| 3 | **Core plus switchable modules.** One application with generic ERP modules. For each kind of data, every company names one owner: FileIt or a factory app | Needs clear boundaries (section 8). Serves all three kinds of company from one codebase | **Chosen** |

**The line between FileIt and a factory app:** if two different factories would use the function the same way, it belongs in FileIt. If it only makes sense in one industry, it belongs in that industry's app. Job work is in FileIt. Hallmark HUID capture is in AKOIRAH.

## 4. Goals, non-goals, anti-goals

### Goals
- Feature parity with Tally Prime for an Indian business (checklist in part 4), and the ERP functions Tally lacks: approvals, MRP, shop floor, quality, portals and a real API.
- Every module usable alone or with others. Turning a module on later never requires re-entering data.
- All interrelations explicit: what each document posts, reads, blocks and triggers (part 3).
- Statutory rules as dated data, so a rate or form change is an update and not a rewrite.

### Non-goals
- Industry-specific floor functions (CAD, hallmarking, certification, dyeing recipes, and so on): factory apps.
- A storefront or website builder. FileIt takes orders from one through the API.
- Filing returns without a human. FileIt prepares and can submit, but a person presses the button.
- Importing Tally books (confirmed not needed).
- Microservices, offline posting, or an on-premise edition.

### Anti-goals: failure even if it "works"
- Two systems both able to change the same stock, invoice or balance.
- A sub-ledger (stock, bills, assets, payroll, GST) that disagrees with the books and nobody is told.
- An ERP module writing to voucher tables directly.
- A small trader seeing manufacturing menus they don't use.
- Switching on a module making plain voucher entry slower.

## 5. System map

```mermaid
flowchart TB
  subgraph Outside
    FA[Factory apps<br/>AKOIRAH, Jewelrex, future]
    GOV[GST, e-invoice, e-way bill,<br/>income tax portals]
    BNK[Banks and payment gateways]
    PPL[Customers, suppliers,<br/>employees, auditors]
  end
  subgraph FileIt
    HUB[P7 Integration hub<br/>API, webhooks, connectors]
    subgraph Operations
      TRD[Trade T1 to T9]
      STK[Stock S1 to S4]
      MAK[Make M1 to M8]
      PEO[People H1 to H3]
    end
    subgraph Books
      POST[A2 Posting engine<br/>the only way into the ledger]
      SUB[Sub-ledgers<br/>bills, GST, TDS, assets, loans]
      GL[(General ledger<br/>vouchers and entries)]
    end
    PLT[Platform P1 to P8<br/>access, masters, documents, audit, statutory packs]
    INS[Insight I1 to I4<br/>reports, dashboards, forecast, assistant]
  end
  FA --> HUB
  GOV <--> HUB
  BNK <--> HUB
  PPL --> TRD
  HUB --> TRD
  HUB --> POST
  TRD --> STK
  MAK --> STK
  TRD --> POST
  MAK --> POST
  PEO --> POST
  STK -- closing stock value --> INS
  POST --> GL
  POST --> SUB
  GL --> INS
  SUB --> INS
  PLT -.-> Operations
  PLT -.-> Books
```

## 6. Module catalogue

49 modules in seven groups. **Status**: Part (the core is in code and tested, the rest is planned) or Planned. **Reads** means it needs that module's data. **Sends** means it writes there through that module's service.

| Code | Module | What it owns | Reads | Sends | Release | Status |
|---|---|---|---|---|---|---|
| P1 | Organisations and access | Orgs, users, roles, scopes, sessions |  | P4 | R0 | Part |
| P2 | Masters hub | Parties, addresses, branches, units, tax classes | P5 | P4 | R1 | Planned |
| P3 | Document engine | Numbering, states, approvals, links, attachments, print | P1 P2 | P4 P6 | R1 | Part |
| P4 | Edit Log and audit | Append-only change history, audit marks | P1 |  | R0 | Part |
| P5 | Statutory packs | Dated rates, sections, forms, thresholds, holidays | | | R1 | Planned |
| P6 | Notifications and tasks | Reminders, inbox, email, SMS, WhatsApp | P1 P2 | P7 | R2 | Planned |
| P7 | Integration hub | API keys, webhooks, connectors, data ownership, imports | P1 | A2 T2 T3 T7 S2 M7 H3 | R1 | Planned |
| P8 | Platform console | Plans, subscriptions, onboarding, support access | P1 P4 | P6 | R1 | Planned |
| A1 | Chart of accounts | Groups, ledgers, opening balances | P2 | P4 | R0 | Part |
| A2 | Vouchers and posting | Vouchers, entries, posting rules | A1 P3 P5 | A3 A5 A6 A7 P4 | R0 | Part |
| A3 | Bills, credit and collections | Bill references, ageing, credit limits, dunning | A1 A2 P2 | A2 P6 | R0 | Part |
| A4 | Banking and treasury | Bank feeds, BRS, cheques, payment runs | A2 A3 P2 | A2 P7 P6 | R1 | Planned |
| A5 | GST | Registrations, tax lines, returns, ITC, IMS, e-invoice, e-way | A2 P2 P5 | A2 P7 | R1 | Planned |
| A6 | TDS and TCS | Deductions, challans, returns, certificates | A2 A3 P2 P5 | A2 P7 | R1 | Planned |
| A7 | Cost centres, projects, budgets | Categories, centres, project P&L, budgets | A1 A2 | P6 | R1 | Planned |
| A8 | Fixed assets | Asset register, depreciation, disposal, capital WIP | A2 P5 | A2 | R4 | Planned |
| A9 | Loans, interest and deposits | Schedules, interest, EMI, security deposits, guarantees | A2 A3 | A2 | R4 | Planned |
| A10 | Currency | Rates, foreign bills, revaluation | A2 A3 | A2 | R4 | Planned |
| A11 | Expenses and petty cash | Claims, advances, imprest, corporate cards | P2 A7 P3 | A2 | R4 | Planned |
| A12 | Group and intercompany | Group companies, matching, elimination, branch accounts | A2 | A2 P6 | R4 | Planned |
| A13 | Period close | Close checklist, accruals, locks, year end, audit file | A2 A3 A4 A5 A6 A8 | A2 P4 | R1 | Part |
| T1 | CRM and quotations | Leads, opportunities, activities, quotations | P2 S1 T4 | T2 | R2 | Planned |
| T2 | Sales orders and fulfilment | Orders, reservations, delivery challans | P2 S1 S2 T4 A3 | S2 | R2 | Planned |
| T3 | Invoicing and returns | Tax invoices, credit notes, e-invoice, e-way | T2 S2 T4 P2 A5 | A2 S2 | R1 | Planned |
| T4 | Pricing and schemes | Price lists, discounts, schemes, rate locks | P2 S1 S3 | | R2 | Planned |
| T5 | Counter sales | POS bills, shifts, tenders, old-goods exchange | S1 S2 T4 | T3 A2 M7 | R5 | Planned |
| T6 | Procurement | Requisitions, RFQs, purchase orders, contracts | P2 S1 S4 A7 |  | R2 | Planned |
| T7 | Receipts and supplier bills | GRN, supplier bills, three-way match, debit notes | T6 S2 A5 | A2 S2 S3 A8 | R1 | Planned |
| T8 | Portals | Customer, supplier, job-worker and accountant access | A3 T2 T3 T6 T7 M4 P1 | T2 T7 P6 | R5 | Planned |
| T9 | After-sales | Warranty, repairs, AMC, complaints | T3 S1 P2 | S2 T3 M3 | R5 | Planned |
| S1 | Items, lots and serials | Items, variants, units, lots, serials | P2 P5 | | R2 | Planned |
| S2 | Warehouses and movements | Stock ledger, reservations, transfers | S1 P2 | S3 A2 A5 | R2 | Planned |
| S3 | Valuation and landed cost | Cost layers, landed cost, closing stock | S2 |  | R2 | Planned |
| S4 | Counting, reorder, ageing | Counts, adjustments, reorder levels, ageing | S2 S3 | S2 P6 | R2 | Planned |
| M1 | BOM and routing | Bills of material, operations, work centres | S1 | | R3 | Planned |
| M2 | Planning | MRP, production plan, capacity | T2 S2 M1 T6 | T6 M3 M4 | R3 | Planned |
| M3 | Work orders and shop floor | Work orders, issues, output, time, scrap | M1 M2 H1 | S2 M5 M6 | R3 | Planned |
| M4 | Job work | Outward and inward job work, challans, ITC-04 | M1 S2 P2 | S2 M5 M7 T7 A5 | R3 | Planned |
| M5 | Quality | Inspection plans, results, holds, rejections | S1 T7 M3 | S2 | R3 | Planned |
| M6 | Production costing | Standard and actual cost, overhead, variance | M1 M3 M4 A7 H2 H3 | S3 | R3 | Planned |
| M7 | Material accounts | Material owed to or by parties, in fine weight | P2 S1 | S2 A2 | R3 | Planned |
| M8 | Plant maintenance | Machines, schedules, breakdowns, spares | A8 S1 | S2 T6 A7 | R5 | Planned |
| H1 | Employees | Employee master, documents, self-service | P1 P2 A7 | | R4 | Planned |
| H2 | Attendance and leave | Shifts, punches, leave, overtime | H1 P5 |  | R4 | Planned |
| H3 | Payroll and statutory | Salary, PF, ESI, PT, gratuity, bonus, TDS on salary | H1 H2 M3 P5 A11 A9 | A2 A6 | R4 | Planned |
| I1 | Reports | Statements, registers, drill-down, report builder | A2 A3 A5 A6 S3 M6 H3 | | R0 | Part |
| I2 | Dashboards and attention | Role dashboards, alerts, books health | I1 A3 A4 A5 S4 | P6 | R0 | Part |
| I3 | Forecast and analysis | Cash forecast, scenarios, ratios, profitability | I1 A3 A4 T2 T6 A7 | | R4 | Planned |
| I4 | Assistant | Bill scanning, matching, anomalies, questions | I1 A2 A4 T7 | T7 A4 | R5 | Planned |

## 7. How the parts are allowed to touch

1. **One door to the ledger.** Modules call `posting.post(tx, draft)`. Only A2 writes `vouchers`, `voucher_entries`, `bill_allocations`, `gst_lines`, `tds_lines` and `cost_allocations`. Database grants and a lint rule enforce it.
2. **One door to stock.** Only S2 writes `stock_moves`. Everything else calls `stock.move(tx, ...)`.
3. **One business action, one database transaction.** Posting an invoice writes the document, stock moves, voucher, bill reference, tax lines and Edit Log together or not at all.
4. **Dependencies point down.** Insight → Trade/Make/People → Stock → Accounting → Platform. A lower group never imports a higher one; inside a group, modules call each other only through their services. When a lower module must tell a higher one something (a receipt settles an invoice), it records an event. When a lower module needs a higher one to check something (period close needs stock counted), the higher module registers its check. P7 is the gateway: it authenticates a call and passes it to the module's own endpoint. `check-map.mjs` in this folder verifies the catalogue against this rule.
5. **Events use an outbox.** `domain_events` rows commit with the business change. An in-process worker delivers them to modules and webhooks, at least once, and consumers are idempotent. No message broker until volume needs one.
6. **External calls never sit inside a business transaction.** E-invoice, bank and WhatsApp calls run as jobs after commit, with their own status on the document.
7. **A posted document is corrected at its source.** The accounting screen shows the voucher read-only with a link to the document that made it. This extends the rule already built for API vouchers.

```mermaid
flowchart LR
  D[Document saved] --> V{Valid, approved,<br/>period open?}
  V -- no --> E[Clear error, nothing written]
  V -- yes --> TX[One transaction]
  TX --> S1[Stock moves]
  TX --> S2[Voucher and entries]
  TX --> S3[Bills, GST, TDS,<br/>cost allocations]
  TX --> S4[Edit Log]
  TX --> S5[Outbox event]
  S5 --> J[After commit]
  J --> W[Webhooks to factory apps]
  J --> I[IRN, e-way bill]
  J --> N[Notifications]
```

## 8. Who owns what: the ownership switch

Each company sets one owner for each **data domain**: `bahi`, `app:<name>` or `off`. This is the rule that lets FileIt carry ERP without fighting the factory apps.

| Domain | If owned by FileIt | If owned by a factory app | If off |
|---|---|---|---|
| Items | Edited in FileIt; API read-only | App upserts by code; FileIt read-only | Invoices carry ledger lines with HSN |
| Stock | Movements in FileIt; closing stock computed | App sends closing stock value by date and category, or full movements | Closing stock typed on the Stock-in-Hand ledger, as in Tally without inventory |
| Sales documents | Quotation to invoice in FileIt | App posts final invoices; order stages stay in the app | Sales vouchers entered by hand |
| Purchase documents | Requisition to bill in FileIt | App posts bills, or posts GRNs and FileIt takes the bill | Purchase vouchers by hand |
| Production | Work orders in FileIt | App sends consumption, output and cost summary | Not tracked |
| Material accounts | Gram ledger in FileIt | App posts balances; FileIt shows them beside rupees | Not shown |
| Payroll | Run in FileIt | App posts the monthly salary voucher and TDS | Journal by hand |
| Counter sales | POS in FileIt | App posts daily bills or a day summary | Not used |

Always owned by FileIt: chart of accounts, vouchers, GST and TDS computation and returns, bank reconciliation, bill settlement, period locks, financial statements.

Rules:
- A write from the wrong owner is refused: `409 DOMAIN_OWNED_ELSEWHERE` "This company's {domain} is managed in {app}."
- The owner can change only at a period boundary, through a **hand-over**: both sides agree closing figures, FileIt records them as an opening position, and the old owner becomes read-only.
- Modules depending on a domain that is off are hidden, not shown broken.

**Profiles** set the switches in one step when a company is created: *Accounts only*, *Trading*, *Manufacturing*, *Connected factory*. Each can be changed later.

## 9. Document engine (P3)

Every business document (quotation, order, challan, GRN, invoice, bill, work order, claim, pay run) is built on one engine, so behaviour is identical everywhere.

| Part | Behaviour |
|---|---|
| Header | `org_id, company_id, branch_id, doc_type, number, fy, date, party_id, status, version, created_by, approved_by, source, source_app_id, external_ref, idempotency_key` |
| Numbering | The gap-free counter already built, per company, document type, financial year and, where law needs it, GSTIN. Drafts have no number; a number is taken when posted |
| Links | `doc_links(from_doc, from_line, to_doc, to_line, kind, qty, amount)`. Every "pending" figure is computed from links and never stored |
| Approvals | Rules by document type, amount, branch, discount, margin or party; one or more steps; a named delegate; nobody approves their own. Editing an approved value reopens approval |
| Attachments | S3 objects with hash, type and size; virus scan; kept as long as the document |
| Templates | Layouts per company, branch and document type; languages; QR; digital signature; email and WhatsApp send with log |
| Recurring | Any document or voucher can repeat on a schedule and arrive as a draft for review |
| Custom fields | Up to 30 per document type (text, number, date, list, yes/no), stored as validated JSON, searchable, printable, available to reports and API |
| Import | Excel template per document and master; preview, row-level errors, all-or-nothing commit, undo by batch while unposted |

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> PendingApproval : rule matches
  Draft --> Posted : no rule
  PendingApproval --> Draft : sent back
  PendingApproval --> Posted : last approval
  Posted --> PartlyFulfilled : linked lines, some quantity
  PartlyFulfilled --> Fulfilled : all quantity
  Posted --> Fulfilled
  Posted --> Cancelled : nothing depends on it
  PartlyFulfilled --> ShortClosed : close the rest
  Draft --> Discarded
```

**Cancel rule.** A document can be cancelled only if no later document depends on it. The error names them: "Cancel delivery DC/0042 first." Cancelled documents keep their number.

## 10. Data model

Conventions, all already in force: UUID keys; `org_id` and `company_id` on every tenant table with Row-Level Security; composite foreign keys so a row can't point into another company; `numeric(18,2)` money, `numeric(18,6)` quantity and rate; `version` for optimistic locking; migrations only ever added.

### 10.1 Masters

```mermaid
erDiagram
  ORGS ||--o{ COMPANIES : owns
  COMPANIES ||--o{ GST_REGISTRATIONS : has
  GST_REGISTRATIONS ||--o{ BRANCHES : covers
  BRANCHES ||--o{ WAREHOUSES : contains
  WAREHOUSES ||--o{ BINS : contains
  COMPANIES ||--o{ PARTIES : knows
  PARTIES ||--o{ PARTY_ADDRESSES : has
  PARTIES ||--o{ PARTY_REGISTRATIONS : has
  PARTIES ||--o{ PARTY_BANK_ACCOUNTS : has
  PARTIES ||--o{ LEDGERS : "books under"
  GROUPS ||--o{ LEDGERS : contains
  ITEM_GROUPS ||--o{ ITEMS : contains
  ITEMS ||--o{ ITEM_VARIANTS : has
  ITEMS ||--o{ ITEM_UNITS : "measured in"
  ITEMS ||--o{ LOTS : "tracked by"
  TAX_CLASSES ||--o{ ITEMS : classifies
  PRICE_LISTS ||--o{ PRICE_LINES : has
  ITEMS ||--o{ PRICE_LINES : "priced by"
```

| Table | Key columns | Notes |
|---|---|---|
| `branches` | `gst_registration_id, name, address, state_code, is_default` | Null registration for an unregistered company |
| `parties` | `name, kind[], pan, msme_status, msme_no, credit_days, credit_limit, price_list_id, salesperson_id, blocked` | `kind` ⊂ customer, supplier, job_worker, transporter, agent, lender, employee |
| `party_registrations` | `gstin, state_code, reg_type, valid_from, valid_to` | One party, many GSTINs. Status checked from the portal |
| `party_bank_accounts` | `account_enc, ifsc, verified_at, verified_by` | Encrypted. A change needs a second person before the next payment run |
| `ledgers.party_id` | new column | A party that buys and sells can have a debtor and a creditor ledger; set-off is a journal |
| `tax_classes` | `name, kind, hsn_sac, default_treatment` | Points to dated rates in P5 |
| `items` | `code, name, kind, stock_unit, tax_class_id, tracking, valuation_method, purchase_ledger_id, sales_ledger_id, reorder_level, alt_qty_kind` | `kind`: goods, service, raw, wip, finished, consumable, asset, scrap. `tracking`: none, lot, serial, lot+expiry |
| `item_units` | `unit, factor, is_variable` | Variable factor for catch weight (piece and gram on one line) |
| `lots` | `item_id, lot_no, mfg_date, expiry, attributes, source_doc` | `attributes` carries purity, shade, heat number and similar |

### 10.2 Stock, trade and make

```mermaid
erDiagram
  SALES_ORDERS ||--o{ SALES_ORDER_LINES : has
  SALES_ORDER_LINES ||--o{ RESERVATIONS : holds
  DELIVERIES ||--o{ DELIVERY_LINES : has
  INVOICES ||--o{ INVOICE_LINES : has
  PURCHASE_ORDERS ||--o{ PO_LINES : has
  GRNS ||--o{ GRN_LINES : has
  BILLS ||--o{ BILL_LINES : has
  STOCK_MOVES }o--|| ITEMS : "moves"
  STOCK_MOVES }o--|| WAREHOUSES : "from or to"
  STOCK_MOVES }o--o| LOTS : "of"
  DELIVERY_LINES ||--o{ STOCK_MOVES : creates
  GRN_LINES ||--o{ STOCK_MOVES : creates
  COST_LAYERS }o--|| STOCK_MOVES : "opened by"
  BOMS ||--o{ BOM_LINES : has
  WORK_ORDERS }o--|| BOMS : "made to"
  WORK_ORDERS ||--o{ STOCK_MOVES : "issues and outputs"
  JOB_WORK_ORDERS ||--o{ STOCK_MOVES : "sends and receives"
  MATERIAL_ENTRIES }o--|| PARTIES : "owed by or to"
  INVOICES ||--|| VOUCHERS : posts
  BILLS ||--|| VOUCHERS : posts
  INSPECTIONS }o--|| GRN_LINES : checks
```

| Table | Key columns | Notes |
|---|---|---|
| `stock_moves` | `item_id, variant_id, lot_id, from_wh, to_wh, qty, alt_qty, unit_cost, value, kind, doc_ref, at` | Append-only; corrected by reversal. Virtual warehouses for supplier, customer, job worker, production, transit, loss |
| `cost_layers` | `item_id, scope, move_id, qty_in, qty_left, unit_cost` | FIFO layers or the running average |
| `reservations` | `item_id, lot_id, wh, qty, for_doc, expires_at` | Available = on hand − reserved − held |
| `work_orders` | `item_id, qty, bom_version, routing_version, plan_start, plan_end, status` | BOM version frozen at release |
| `job_work_orders` | `direction, party_id, item_id, qty, process, challan_no, return_by` | Statutory return dates from P5 |
| `material_entries` | `party_id, material_id, gross_qty, purity, fine_qty, direction, doc_ref` | Integer milligrams for metals |
| `inspections` | `plan_id, doc_ref, sample, results, decision` | Decision moves stock to accepted, rework or rejected |

### 10.3 Accounting additions

| Table | Key columns | Notes |
|---|---|---|
| `vouchers` (extend) | `branch_id, source_doc_type, source_doc_id, posting_rule, currency, fx_rate`; `status` adds draft, pending, memo, optional, post_dated | Only `active` counts in balances, as today |
| `voucher_types` (extend) | base types add memo, reversing_journal, sales_order, delivery, receipt_note, stock_journal, payroll | Non-accounting types never reach `voucher_entries` |
| `gst_lines` | `voucher_id, line_ref, gst_registration_id, hsn, qty, unit, taxable, cgst, sgst, igst, cess, pos, rcm, itc_status, itc_reason` | Feeds every return |
| `einvoices`, `eway_bills` | `voucher_id, status, irn, ack_no, qr, request, response` | One live IRN per document |
| `gstr2b_lines`, `ims_actions` | `period, supplier_gstin, doc_no, taxable, tax, match_status, action` | Reconciled against purchase `gst_lines` |
| `tds_lines`, `challans` | `nature_id, base, rate, amount, deductee_id, challan_id` | Nature comes from a dated pack |
| `cost_categories`, `cost_centres`, `cost_allocations` | tree, `entry_id, centre_id, amount` | A project is a cost centre in the Projects category |
| `budgets`, `budget_lines` | `scope, period, amount, control` | Control: none, warn, block |
| `bank_accounts`, `bank_statement_lines`, `bank_matches` | `ledger_id, txn_date, ref, amount, match_id` | Many-to-many matching |
| `payment_runs`, `payment_run_lines` | `status, bank_ledger_id, party_id, bill_ref, amount, utr` | Maker and checker |
| `assets`, `asset_books`, `depreciation_lines` | `cost, put_to_use, block, method, rate` | Two books: Companies Act and income tax |
| `loans`, `loan_schedule` | `principal, rate, method, due, interest, principal_due` | Given and taken |
| `pay_structures`, `pay_runs`, `pay_lines` | `employee_id, component, amount` | Posts one voucher per run and branch |
| `period_closes`, `period_balances` | `period, status, ledger_id, dr, cr, stock_value` | Frozen at close; speeds up old reports |
| `domain_events` | `type, entity, payload, at, delivered_at` | The outbox |
| `domain_owners` | `domain, owner, from_period` | The switch in section 8 |

### 10.4 One decision that shapes stock and accounts

**Closing stock is computed, not posted on every movement.** This is how Tally works: purchases and direct costs go to the P&L, and the stock ledger supplies opening and closing stock value to the P&L and Balance Sheet.

| | Computed (chosen) | Perpetual (posting every movement) |
|---|---|---|
| Accountants | Familiar; matches Tally and Schedule III lines | Cost-of-goods-sold entries they don't expect |
| Connected factory | Works: the app sends a value | Needs every movement posted through FileIt |
| Backdated stock entry | Changes the computed value; locked periods are frozen | Reposts every later entry |
| Margin per invoice | Available from cost layers | Available from the ledger |
| Risk | Goods received but not billed inflate profit | Handled in the ledger |

The risk is covered by **month-end accruals**: A13 finds goods received not billed and goods delivered not invoiced and posts one auto-reversing journal (part 3, tie-out 5).

## 11. Access control

"Users include customers too" has two meanings, and both are covered: customers who **buy FileIt** are separate organisations with their own data, and a company's own **customers and suppliers** get portal access limited to their own documents.

### 11.1 Four layers

```mermaid
flowchart LR
  A[Organisation<br/>database RLS] --> B[Company membership<br/>and role]
  B --> C[Permission<br/>module.action]
  C --> D[Scope<br/>branch, warehouse, type, party, amount]
  D --> E[Field masks<br/>cost, margin, salary, bank]
```

1. **Organisation.** Enforced by the database.
2. **Role per company.** The six built roles, plus templates: Sales, Purchase, Store, Production, Quality, HR, Cashier, Approver. Owners can copy and edit roles.
3. **Scope.** Branches or GSTINs, warehouses, document types, own customers only, cost centres, amount limit, how far back entries may be dated.
4. **Field masks.** Cost price, margin, salary and full bank numbers can be hidden from a role. The API omits the field; it isn't just hidden on screen.

### 11.2 Permission matrix (templates)

| Area | Owner | Admin | Accountant | Data entry | Sales | Purchase | Store | Production | HR | Approver | Viewer | Auditor |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Company, users, roles | full | full, not owners | | | | | | | | | | |
| Masters | full | full | full | create | customers | suppliers | items, view | items, view | employees | view | view | view |
| Accounting vouchers | full | full | full | create, own edit | | | | | | approve | view | view |
| Sales documents | full | full | full | create | full | | deliver | view | | approve | view | view |
| Purchase documents | full | full | full | create | | full | receive | request | | approve | view | view |
| Stock | full | full | view, value | | availability | availability | full, no value | issue, output | | approve | view | view |
| Production | full | full | cost view | | | | issue | full | | approve | view | view |
| Payroll | full | by grant | totals | | | | | | full | approve | | by grant |
| Banking and payment runs | full | full | prepare | | | | | | | release | view | view |
| GST and TDS returns | full | full | prepare, submit | | | | | | salary TDS | | view | view |
| Period lock | full | full | request | | | | | | | | | view |
| Edit Log | view | view | view | own | own | own | own | own | own | | | full |
| API keys, ownership switch | full | full | | | | | | | | | | |

### 11.3 Separation of duties
- Nobody approves their own document.
- The person who changes supplier bank details can't release the next payment to that supplier.
- The person who runs payroll can't release the salary payment.
- Reopening a locked period needs an owner, a reason and an expiry time. It relocks by itself.
- One-person companies can turn these off. The choice is logged and shown to the auditor.

### 11.4 Portal users
Separate user type bound to one party in one company. RLS adds `app.party_id`, so a portal session sees rows for that party only. A portal user can never be given a staff role by accident: the two are different tables.

### 11.5 Security baseline
Passwords with argon2id and session tokens (built). Then: authenticator-app MFA (required for owners, payment release and support staff), new-device alerts, IP allow-list per company, session list with revoke, rate limits, single sign-on for larger customers. Bank numbers, PAN, Aadhaar reference and connector secrets are encrypted with a key per organisation.
