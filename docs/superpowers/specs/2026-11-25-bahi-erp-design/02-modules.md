# FileIt: accounting and ERP design, part 2: modules

Each module lists what it does, the rules that matter, and what it connects to. Posting entries are in part 3, section 1. Statutory rates and dates are never written here as fixed values; they come from P5.

## 1. Platform

### P1 Organisations and access
**Built:** signup, login, sessions, six roles, owner protection, RLS.
**Adds:** editable roles, scopes, field masks, portal users, MFA, device and session control, SSO, accountant access (a CA firm's user works across several client organisations by invitation, with each organisation able to revoke).
**Connects:** every request sets organisation, company, user, role and scope; nothing else decides access.

### P2 Masters hub
- **Parties:** one record per real-world business or person. Multiple GSTINs, addresses (bill-to, ship-to), contacts, bank accounts. Duplicate check on GSTIN, PAN, phone and similar name. Merge two parties with full re-pointing and Edit Log.
- **GSTIN lookup** fills legal name, address, status; re-checked monthly; a cancelled supplier GSTIN warns on every bill.
- **MSME status** with Udyam number and date drives payment due dates (A3, A4).
- **Branches, warehouses, units, tax classes, terms, transporters, banks (IFSC), pin codes.**
- **Rules:** a master in use can't be deleted, only deactivated. Changing a name never changes an already printed document: documents snapshot party name, address, GSTIN and state.

### P3 Document engine
Described in part 1, section 9. Also:
- **Global search and Go To:** one box finds any voucher, party, item, document number, UTR, IRN, lot or amount.
- **Keyboard:** the Tally key map from the wiring document, extended to every document.
- **Saved views** per user and shared per company.
- **Comments and mentions** on any document, kept with it.

### P4 Edit Log and audit
**Built:** append-only log for vouchers and masters; no update or delete rights for the app user.
**Adds:** log for every document, role change, export, login and support access; a daily hash chain so tampering at database level is detectable; version compare screen; auditor marks (verified, query, resolved); audit sampling; a single "audit file" download per year.

### P5 Statutory packs
Versioned data files shipped by us, each row with `valid_from`, `valid_to`, source notification and a reviewer.

| Pack | Holds |
|---|---|
| GST | Rate by tax class, cess, RCM list, composition rates, e-invoice and e-way thresholds, return formats, due dates, HSN digits rule |
| TDS/TCS | Nature, section (1961 Act before 1 Apr 2026, 2025 Act after), rate by deductee, threshold, return form, payment code |
| Payroll | Wage definition, PF, ESI, professional tax and labour welfare fund by state, bonus, gratuity, income-tax slabs |
| Depreciation | Companies Act useful lives, income-tax blocks |
| Payment | MSME limits, bank rate for interest |
| Calendar | Filing due dates, bank and state holidays |

**Rules:** lookups always pass the document date. A pack is never edited, only superseded. An override per company is allowed, logged and shown. Each release lists the packs that were checked and when.

### P6 Notifications and tasks
Task inbox per user (approvals, mismatches, due returns); in-app, email, SMS, WhatsApp; templates per language; quiet hours; opt-out per party; delivery log. Customer-facing: invoice, receipt, payment reminder, statement, order status. Nothing customer-facing is sent until the company turns that message on.

### P7 Integration hub
- **API keys** per app, scoped to companies, GSTINs, domains and permissions; rotation; IP allow-list; per-key rate limit; sandbox company.
- **Idempotency** on `(company, app, external_ref)`, as approved.
- **Webhooks** signed, retried with backoff, replayable, with a delivery screen.
- **Error inbox** (`api_post_failures`): every rejected post with the reason and a retry button, so nothing from a factory goes missing silently.
- **Connectors:** GST via a GSP, e-invoice, e-way bill, banks (feeds and payouts), payment gateways, WhatsApp, email, storage, biometric devices, weighing scales, barcode printers, e-commerce marketplaces.
- **Bulk import and export** in Excel, CSV and JSON. A company can export everything it owns at any time.

### P8 Platform console
Organisation signup and onboarding checklist, plans and limits (companies, users, vouchers, modules), subscription billing (FileIt bills its own customers through T3), trial and suspension (suspended means read-only plus export, never deletion), support access granted by the tenant with expiry and full log, usage and error monitoring, announcement banner, feature flags, white-label (logo, colour tokens, domain) for partners.

## 2. Accounting

### A1 Chart of accounts
**Built:** 28 groups, ledgers, search, GSTIN check, opening balances, deactivate.
**Adds:** ledger code ranges, bulk edit, merge, templates per industry, Schedule III mapping (each group maps to a Balance Sheet and P&L line for company format), ledger-level controls (mandatory cost centre, allowed voucher types, branch restriction), auto-created tax ledgers per GSTIN.

### A2 Vouchers and posting engine
**Built:** Contra, Payment, Receipt, Journal; numbering; balance enforced in the database; alter, cancel, idempotency, period lock.
**Adds:**
- **Voucher types:** Sales, Purchase, Credit Note, Debit Note in invoice mode; Memo; Reversing Journal (auto-reverses on a date); Optional; Post-dated (turns active on its date); custom types.
- **Voucher classes** for preset ledgers and automatic lines.
- **Entry aids:** templates, duplicate voucher, recurring, narration presets, calculator in amount fields, paste from Excel, copy from previous, warnings for likely duplicates (same party, amount, reference).
- **Posting rules:** each document type maps to ledgers through `posting_rules(doc_type, condition, line_role → ledger)`. Resolution order: line → item → item group → party → branch → company default. A missing ledger is an error naming what to set, never a guess.
- **Preview:** any document shows its accounting entries before posting.
- **Reverse:** a posted source document is corrected by cancel-and-repost inside an open period, or by a dated reversal if the period is locked.

### A3 Bills, credit and collections
**Built:** bill-wise (New, Against, Advance, On Account), outstanding, ageing, over-settlement guard.
**Adds:** auto-allocate (oldest first, or by reference), bulk settlement screen, credit limit by amount, days and overdue, with warn, block or approval; interest on overdue; collection follow-ups with promise dates; dunning levels; customer statements and balance confirmation letters; payment links; bad-debt provisioning by age; TDS and GST-TDS deducted by customers tracked as receivable and matched to the tax credit statement; payer behaviour (average days, broken promises).
**MSME payables:** due date is the lower of agreed terms and the pack limit; a register flags amounts at risk of disallowance and the half-yearly return data.

### A4 Banking and treasury
- Statement import (Excel, CSV, PDF, MT940), live feeds through connectors, rules that code repeated lines (bank charges, EMI).
- Auto-match by amount, reference, date and party; many-to-one and one-to-many; unmatched lines become a voucher in one step. Never auto-posts without review.
- Bank reconciliation statement for any date, with uncleared aged list.
- Cheques: books, printing by bank layout, issued, presented, bounced (reverses, adds charges, notifies), stale, post-dated register; deposit slips; cash denomination.
- **Payment runs:** pick due bills with MSME first, net debit notes and TDS, check bank details, maker then checker, export the bank file or send by API, read back UTRs, email advice.
- Collections: gateway settlements split into gross, fee, GST on fee.
- Treasury: fixed deposits, cash position across banks, limits and drawing power from stock and debtors, bank guarantees and letters of credit (margin, commission, expiry alerts).

### A5 GST
- **Registrations:** many per company; regular, composition, SEZ, casual, ISD; per-GSTIN ledgers, series and returns.
- **Computation:** place of supply; intra, inter, export (with payment or LUT), SEZ, deemed export; composite and mixed supply; inclusive pricing; rate by document date; RCM with self-invoice; advances on services; TCS by marketplaces; rounding rules.
- **ITC:** eligibility by ledger and item; blocked credits; common-credit reversal; reversal for unpaid suppliers after the limit and re-claim on payment; capital goods; ISD distribution; ledger for reclaimable ITC.
- **Returns:** GSTR-1 and 1A, IFF, 3B, CMP-08, 4, 6, 7, 8, 9 and 9C working papers, ITC-04. For each: draft → checked → frozen → filed, with ARN. A voucher changed after freezing is listed as an amendment.
- **Matching:** GSTR-2B against books, IMS actions (accept, reject, pending) with reasons, vendor mail for mismatches, ITC hold on unpaid or unmatched bills. Whether 3B credit is hard-locked to 2B is a dated pack setting.
- **E-invoice:** queue, validate, IRN, QR, cancel inside the window, otherwise credit note. Age limit for reporting enforced from the pack.
- **E-way bill:** from invoice, challan, job work or transfer; part B, extension, consolidation, cancel.
- **Set-off and payment:** computes the legal order of credit use, posts the set-off, tracks cash, credit and liability ledgers against the portal.
- **Stock transfer between two GSTINs** of one company is a taxable document with no effect on company profit (part 3, row 12).

### A6 TDS and TCS
Natures from the dated pack; PAN, deductee type and lower-deduction certificates on the party; threshold tracking across the year and across branches; deduct at the earlier of bill or payment; TDS on provisions with reversal; higher rate when PAN is missing or inoperative; TCS on sales where due; challan payment and matching; returns (Forms 138, 140, 144 and the TCS form, or the older ones for earlier periods); correction returns; certificates; interest and late-fee calculator; reconciliation of TDS deducted from us with the tax credit statement.

### A7 Cost centres, projects and budgets
Cost categories (Department, Project, Machine, Vehicle, Product line) so one amount can be split on several axes; allocation templates and automatic re-allocation (rent by area, power by units); project P&L with stages, retention and unbilled revenue; budgets by ledger, group or centre, by month, with versions; commitments from approved purchase orders counted against budget; warn, block or approve; variance with drill-down.

### A8 Fixed assets
Register with tag, location, custodian, photo, invoice; capital WIP and capitalisation from supplier bills; component accounting; two books (Companies Act and income tax blocks) and deferred-tax difference; half-year rule; revaluation, impairment, transfer, sale, scrap with gain or loss; GST on sale and ITC reversal; insurance and warranty dates; physical verification by scan; depreciation run per month.

### A9 Loans, interest and deposits
Loans taken and given, EMI schedules, floating rate resets, moratorium, prepayment; interest accrual monthly; interest on overdue bills and on partner or director capital; security deposits; fixed deposits with TDS on interest; inter-corporate deposits; covenant and renewal reminders; lease schedules.

### A10 Currency
Currencies and daily rates (manual or feed), foreign-currency parties and banks, bills held in foreign and base amount, realised difference on settlement, unrealised revaluation at close with auto-reversal, forward contract register, export realisation tracking and shipping-bill details, import bill with customs duty and IGST from bill of entry.

### A11 Expenses and petty cash
Claims from phone with bill photo, mileage and per-diem policy, limits by grade, GST credit captured where eligible, approval, reimbursement through payroll or payment run; travel and other advances with settlement; petty-cash imprest with float and replenishment; corporate card statement matching.

### A12 Group and intercompany
Group companies with ownership percent; one document in company A creates a draft mirror in company B; matching screen; elimination of balances, sales, unrealised stock profit; consolidated statements; minority interest; branch accounts and head-office current accounts; common-cost recharge with GST.

### A13 Period close
**Built:** lock date.
**Adds:** lock by module and role; a close checklist per month with owner and due date; automatic checks (the tie-outs in part 3); accruals for goods received not billed and delivered not invoiced; prepaid and provision schedules; depreciation, interest, currency revaluation, overhead and payroll runs in the right order; freeze balances and stock value; year-end checklist, audit adjustments tagged as such, partner or director profit appropriation, Schedule III statements with notes, tax audit data, audit file.

## 3. Trade

### T1 CRM and quotations
Leads, opportunities with stage and value, activities and reminders, quotation with versions, validity, margin check, optional items, terms; convert to order without re-typing; lost reasons; territory and salesperson targets; commission rules accrued on invoice or on receipt.

### T2 Sales orders and fulfilment
Orders from screen, portal, API, marketplace; blanket and scheduled orders; credit check at order, dispatch or both; availability and promise date; reservations with expiry; allocation from warehouses, open production or purchase; pick lists, packing, cartons, delivery challan, transporter and e-way bill, proof of delivery; partial and back orders; short close; made-to-order lines linked to work or purchase orders; consignment out; drop shipment; order P&L.

### T3 Invoicing and returns
From order, challan, project milestone, contract, time or directly; proforma; advance receipts adjusted; tax invoice, bill of supply, export invoice, credit and debit notes linked to the original; batch invoicing; recurring; multiple dispatches into one invoice; free samples, actual and billed quantity; freight, packing, insurance and discount lines with correct tax; rounding; e-invoice and e-way in the background; print, email, WhatsApp; sales returns through quality to stock, rework or scrap; price-difference notes without stock.

### T4 Pricing and schemes
Price lists by customer, group, branch, currency, quantity and date; formulas (metal rate × weight + making + margin) with a **rate table** fed daily; rate lock on payment or advance; discounts with approval limits; schemes (buy X get Y, slab, cash discount, year-end rebate accrual); price history and why a price was chosen.

### T5 Counter sales
Touch and scan billing, shifts with opening and closing cash, split tender (cash, card, UPI, gift voucher, advance, loyalty), hold and recall, returns with original bill, old-goods exchange (purchase from an unregistered person netted against the bill), day-end posting, offline queue on the device that posts when online (drafts only; the number is taken on sync).

### T6 Procurement
Requisitions from users, reorder, MRP or projects; RFQ and comparison sheet; rate contracts; purchase orders with delivery schedule, terms, advance and budget check; amendments with versions; import orders; service orders with completion certificates; supplier scorecard from T7 and M5.

### T7 Receipts and supplier bills
Gate entry, weighment, GRN against order with tolerance, excess and shortage, quality hold, put-away; supplier bill by entry, scan (I4), email or GSTR-2B pull; **three-way match** of order, receipt and bill for quantity, rate and tax, with tolerance and an exception queue; landed cost allocation; advance adjustment; TDS at booking; RCM self-invoice; purchase return and debit note; capital goods to A8; duplicate bill check on supplier GSTIN, number and financial year.

### T8 Portals
**Customer:** orders, invoices, statement, pay now, raise dispute, download, confirm balance. **Supplier:** orders to accept, upload bill, payment status, TDS certificates, MSME details. **Job worker:** material held, challans due, return entries. **Accountant or auditor:** many clients, queries, downloads. **Employee:** payslip, leave, claims, tax declaration.

### T9 After-sales
Warranty from serial or lot, complaint to resolution, repair with estimate and customer approval, spares and labour to invoice, AMC contracts with schedule and deferred income, exchange and buy-back valuation, refund path with credit note, return to vendor.

## 4. Stock

### S1 Items, lots and serials
Groups, categories, variants by attributes, kits, alternate items, barcodes and QR, multiple units with fixed or variable conversion, **second quantity** (pieces and weight, gross and fine), lots with expiry and free attributes, serials, HSN and tax class, images, shelf life, price and cost visibility by role.

### S2 Warehouses and movements
Warehouse and bin, virtual locations (transit, job worker, customer consignment, quality, scrap), receipts, issues, transfers with in-transit stage, stock journal, conversion and repack, consignment in (held, not owned, zero value), negative stock policy (block by default, warn by choice), scan-first mobile screens, weigh-scale input, forward and reverse lot trace from purchase to customer and back.

### S3 Valuation and landed cost
Weighted average (default), FIFO, or actual by lot or serial; by company or by warehouse; landed cost added to layers, including late freight and duty (adjusts what is left, and shows the part already sold as a variance); net realisable value write-down; consumption cost for production; closing stock to reports at any date; frozen at close; source can be FileIt, a factory app or manual.

### S4 Counting, reorder, ageing
Full and cycle counts by scan with blind entry, recount rule, approval and adjustment; reorder level, minimum, maximum and lead time; slow, non-moving and expiry lists; ABC; stock turnover; movement analysis by party and item.

## 5. Make

### M1 BOM and routing
Multi-level BOM with versions and dates, scrap percent, by-products and co-products, phantom, alternates, formula quantities, second quantity; operations with work centre, setup and run time, outside operations (become job work); cost roll-up; where-used; change orders with approval.

### M2 Planning
Demand from orders, forecast and minimum stock; supply from stock, open purchase, work and job orders; net requirements by date and level; suggestions for purchase, work or job-work orders that a person accepts; pegging (which order needs this); capacity load by work centre; simulation without saving.

### M3 Work orders and shop floor
Release checks material and BOM version; issue by plan or actual (backflush option); operation start, stop and quantity from phone or kiosk; labour and machine time; output, rejection, rework, scrap, by-product; split and merge; traveller print with QR; downtime reasons; completion, short close and reopen with approval; WIP value by order.

### M4 Job work
**Outward:** order, challan with e-way bill, material at job worker by lot, process loss allowance, partial returns, direct supply from the job worker's place, scrap returned or sold, charges bill matched to receipts, statutory return-by alerts and deemed-supply invoice if missed, ITC-04 data. **Inward:** customer material received (not our stock value), consumed, returned, billed for service. Both directions reconcile quantity, and fine weight where used.

### M5 Quality
Inspection plans by item, supplier or operation; sampling; measured and visual checks; hold, accept, accept with deviation (approval), rework, reject; supplier debit note from a rejection; certificates; corrective actions; cost of poor quality.

### M6 Production costing
Standard cost per BOM version; actual material, labour, machine and overhead per work order; overhead rates from A7 and actual ledgers; by-product credit; variances (price, usage, rate, efficiency, overhead) as a report; value to S3. No extra ledger posting (part 1, section 10.4).

### M7 Material accounts
A second ledger kept in **material, not rupees**: who owes whom how much gold, yarn, steel or chemical. Gross, purity and fine weight; issue, return, loss allowed, loss charged, conversion to rupees at a fixed rate; unfixed purchases (metal received now, rate fixed later) with mark-to-market; customer metal advances and old metal; a party statement showing grams and rupees side by side. For AKOIRAH and Jewelrex the factory app owns it and FileIt displays it.

### M8 Plant maintenance
Machines linked to assets, preventive schedule by time or meter, breakdown calls, spares issue, service vendors, calibration, downtime and cost per machine.

## 6. People

### H1 Employees
Master, department, grade, reporting line, documents with expiry, bank and statutory numbers (encrypted), assets issued, contractors, onboarding and exit checklists, self-service portal.

### H2 Attendance and leave
Shifts and rosters, biometric and phone punches with location, overtime approval, leave types, accrual, carry forward and encashment, holidays by state, regularisation, month lock to payroll.

### H3 Payroll and statutory
Salary structures with formulas, monthly and weekly and daily and piece-rate pay (piece quantity from M3), arrears, bonus, loans and advances recovery (A9, A11), reimbursements, PF, ESI, professional tax and labour welfare fund by state, gratuity and leave provision, income tax by regime with declarations and proofs, full and final settlement, payslips, bank file, returns and challans, cost split by centre. The wage definition and each state's rules come from P5 and are checked before release, because the labour codes' state rules are still arriving.

## 7. Insight

### I1 Reports
**Built:** Trial Balance, P&L, Balance Sheet, Day Book, ledger statement, group summary, outstanding.
**Adds:** the full catalogue in part 4. Every report has date range, comparison (period, year, budget, branch), filters, columns, drill-down to source document, save view, schedule by email, Excel, PDF and print. A report builder over a documented read model, obeying the same access rules.

### I2 Dashboards and attention
**Built:** cash and bank, receivables, payables, trend, header data.
**Adds:** one home per role (owner, accountant, sales, purchase, store, production, HR). **Needs attention**: ranked, each with one action, never more than it can explain. **Books health**: the tie-outs in part 3, green or with the exact difference.

### I3 Forecast and analysis
Cash forecast (13 weeks) from bills, orders, payroll, taxes, EMIs and payment behaviour; scenarios including optional vouchers and budgets; ratios with formulas shown; profitability by customer, item, salesperson, branch and project; break-even; working-capital cycle; cash flow and funds flow statements.

### I4 Assistant
Bill and receipt scanning into a draft with confidence shown per field; bank line suggestions; unusual-entry detection (round sums, weekend posting, just under a limit, duplicate, new supplier with large payment); question answering over reports with links to the figures; draft narrations and reminder text. **Rules:** it only suggests and drafts, never posts or sends; tenant data is never used for training; each company can turn it off.
