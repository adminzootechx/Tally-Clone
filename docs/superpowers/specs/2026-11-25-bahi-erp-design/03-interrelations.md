# FileIt: accounting and ERP design, part 3: interrelations

How every part affects every other part: what posts, what must agree, what a change disturbs, and what is announced to the rest.

## 1. Posting matrix

Each row is one business action and everything it writes in a single transaction. "Stock" is the stock ledger, which is valued separately and does not post to the ledger (part 1, section 10.4). Tax ledgers are the ones for the document's GSTIN.

| # | Action | Dr | Cr | Bills | Tax lines | Stock |
|---|---|---|---|---|---|---|
| 1 | Sales order confirmed | none | none | | | Reserved |
| 2 | Delivery challan posted | none | none | | | Out, at cost |
| 3 | Sales invoice, same state | Customer | Sales; Output CGST; Output SGST; Round off | New | GST output | Out if not already delivered |
| 4 | Sales invoice, other state | Customer | Sales; Output IGST | New | GST output | As 3 |
| 5 | Export invoice under LUT | Customer | Export sales | New, in currency | Zero-rated | As 3 |
| 6 | Sales credit note with return | Sales returns; Output GST | Customer | Against invoice | GST reduced | In, to quality |
| 7 | Purchase order approved | none | none | | Budget commitment | Expected |
| 8 | Goods receipt | none | none | | | In, at order rate, provisional |
| 9 | Supplier bill | Purchases or expense; Input GST | Supplier; TDS payable | New, net of TDS | GST input, TDS | Cost updated to bill rate |
| 10 | Bill under reverse charge | Expense; Input GST (RCM) | Supplier; RCM payable | New | RCM both sides, self-invoice | As 9 |
| 11 | Purchase return, debit note | Supplier | Purchase returns; Input GST | Against bill | ITC reversed | Out |
| 12 | Transfer between two GSTINs | Sender: Branch current. Receiver: Transfers in at cost; Input GST in transit | Sender: Transfers out at cost; Output GST. Receiver: Branch current | | GST both sides, e-way bill | Moves at cost via transit |
| 13 | Transfer inside one GSTIN | As 12 without tax if branches differ; otherwise none | As 12 | | E-way bill if over limit | Moves at cost |
| 14 | Landed cost (freight, duty) | Freight inward or Duty; Input GST | Supplier | New | GST, TDS | Added to layers |
| 15 | Customer receipt | Bank | Customer | Against, advance or on account | GST on service advance | |
| 16 | Receipt with TDS deducted | Bank; TDS receivable | Customer | Against, full value | Matched to tax credit statement | |
| 17 | Supplier payment | Supplier | Bank | Against | TDS if advance | |
| 18 | Payment run | Supplier, each | Bank, one total | Against, each | | |
| 19 | Cheque bounced | Customer; Bank charges | Bank | Bill reopened | | |
| 20 | Material issued to work order | none | none | | | Raw out, work in progress in |
| 21 | Output from work order | none | none | | | Work in progress out, finished in |
| 22 | Job-work charges bill | Job work charges; Input GST | Job worker; TDS payable | New | GST, TDS | Cost added to output |
| 23 | Material sent to job worker | none | none | | ITC-04, e-way bill | To job worker location |
| 24 | Stock count difference | ITC reversal expense, if lost | Input GST, if lost | | ITC reversal if lost | Adjusted |
| 25 | Asset purchase | Fixed asset or capital WIP; Input GST | Supplier | New | Capital goods ITC | |
| 26 | Depreciation run | Depreciation | Accumulated depreciation | | | |
| 27 | Asset sold | Bank or customer; Accumulated depreciation | Asset; Output GST; Gain | New | GST output | |
| 28 | Payroll run | Salaries; Employer PF and ESI | Net salary payable; PF; ESI; PT; TDS on salary; Loan recovery | Per employee | Salary TDS | |
| 29 | Salary paid | Net salary payable | Bank | Against | | |
| 30 | Expense claim approved | Expense; Input GST | Employee | New | GST if eligible | |
| 31 | GST set-off for the month | Output GST ledgers | Input GST ledgers | | Electronic credit ledger | |
| 32 | GST paid in cash | GST payable | Bank | | Electronic cash ledger | |
| 33 | TDS challan | TDS payable | Bank | | Lines linked to challan | |
| 34 | Loan EMI | Loan; Interest | Bank | | TDS if due | |
| 35 | Currency settlement | Bank | Customer; Exchange gain (or Dr loss) | Against, both amounts | | |
| 36 | Month-end accrual, reverses on day 1 | Purchases, or Unbilled revenue | Goods received not billed, or Sales | | None until billed | |
| 37 | Deferred income release | Deferred income | Service income | | | |
| 38 | Intercompany sale | In seller: 3 or 4 | In buyer: draft of 9 | Linked pair | GST both sides | Out and in |
| 39 | Profit appropriation | P&L appropriation | Partner capital or reserves | | | |
| 40 | Old goods taken in exchange | Purchases, unregistered | Customer | Set against invoice | None, seller unregistered | In, as scrap or used |

**Row 12 in full.** The transfer is a taxable supply between two registrations of one legal company, so it appears in the sender's GSTR-1 and the receiver's input. Both vouchers post together at dispatch, one per branch, so each branch balances on its own. Transfers out and in are equal and cancel in the company P&L, while each branch P&L carries the goods at cost. Branch current carries cost plus tax and always nets to zero across the company. The receiver's tax waits in an in-transit ledger and becomes claimable when the goods are received.

**Row 14.** Whichever ledger landed cost is booked to, the same amount is added to stock layers once, through the link between the bill line and the receipt. Unlinked freight stays an expense and is listed in the close checklist.

## 2. Process flows

### 2.1 Order to cash

```mermaid
flowchart LR
  Q[Quotation T1] --> SO[Sales order T2]
  SO --> CR{Credit check A3}
  CR -- fail --> AP[Approval P3]
  AP --> RS
  CR -- pass --> RS[Reserve stock S2]
  RS -- short --> MRP[Plan M2 or buy T6]
  MRP --> RS
  RS --> DC[Challan and pick T2]
  DC --> INV[Tax invoice T3]
  INV --> GL[Voucher A2]
  INV --> IRN[E-invoice, e-way A5]
  GL --> BILL[Bill reference A3]
  BILL --> REM[Reminder P6]
  REM --> RCT[Receipt A4]
  RCT --> BRS[Bank match A4]
  INV --> G1[GSTR-1 A5]
```

### 2.2 Procure to pay

```mermaid
flowchart LR
  NEED[Reorder, MRP or request] --> PR[Requisition T6]
  PR --> BUD{Budget A7}
  BUD --> PO[Purchase order T6]
  PO --> GRN[Goods receipt T7]
  GRN --> QC[Quality M5]
  QC -- accept --> STK[Stock S2]
  QC -- reject --> DN[Debit note T7]
  GRN --> MATCH[Three-way match T7]
  SB[Supplier bill T7] --> MATCH
  MATCH --> GL[Voucher A2]
  GL --> TDS[TDS A6]
  GL --> TB[2B and IMS match A5]
  GL --> DUE[Due date, MSME A3]
  DUE --> PAY[Payment run A4]
  PAY --> BRS[Bank match A4]
```

### 2.3 Plan to produce

```mermaid
flowchart LR
  DEM[Orders, forecast, minimum stock] --> MRP[Planning M2]
  BOM[BOM and routing M1] --> MRP
  MRP --> WO[Work order M3]
  MRP --> JW[Job work M4]
  MRP --> PO[Purchase T6]
  WO --> ISS[Issue S2]
  ISS --> OP[Operations, time M3]
  OP --> QC[Quality M5]
  QC -- rework --> OP
  QC -- pass --> FG[Finished goods S2]
  JW --> FG
  H2[Attendance H2] --> COST
  OP --> COST[Costing M6]
  JW --> COST
  COST --> VAL[Valuation S3]
  VAL --> BS[Closing stock in reports I1]
```

### 2.4 Hire to pay and record to report

```mermaid
flowchart LR
  EMP[Employee H1] --> ATT[Attendance H2]
  ATT --> PAY[Payroll H3]
  PIECE[Piece output M3] --> PAY
  CLM[Claims A11] --> PAY
  LOAN[Loans A9] --> PAY
  PAY --> GL[Voucher A2]
  PAY --> ST[PF, ESI, TDS returns]
  GL --> CLOSE[Period close A13]
  STK[Stock value S3] --> CLOSE
  DEP[Depreciation A8] --> CLOSE
  BRS[Bank A4] --> CLOSE
  GST[GST A5] --> CLOSE
  CLOSE --> FS[Statements I1]
  FS --> GRP[Consolidation A12]
```

### 2.5 Connected factory

```mermaid
sequenceDiagram
  participant F as Factory app
  participant H as Integration hub
  participant P as Posting engine
  participant A as Accountant
  F->>H: Upsert customer and item codes
  F->>H: Post invoice, external_ref INV-101
  H->>P: Check owner, permission, period, ref
  P-->>H: Voucher and entries committed
  H-->>F: 201 with voucher id and warnings
  F->>H: Same post after a timeout
  H-->>F: 200 with the same voucher
  A->>P: Enters bank receipt against INV-101
  P-->>F: Webhook bill.settled
  F->>H: Closing stock value at month end
  H->>P: Used by Balance Sheet, frozen at close
```

## 3. Worked example, checked end to end

A company starts with ₹5,00,000 capital in the bank. Same-state purchases, one inter-state sale, GST 18%, TDS 2% on job work as sample rates.

| Step | Document | Entry | Stock |
|---|---|---|---|
| 1 | GRN and bill, 100 kg at ₹1,000 | Dr Purchases 1,00,000; Dr Input CGST 9,000; Dr Input SGST 9,000; Cr Supplier 1,18,000 | +100 kg |
| 2 | Freight ₹2,000 paid, linked to the GRN | Dr Freight inward 2,000; Cr Bank 2,000 | 100 kg at ₹1,020 |
| 3 | Issue 60 kg to job work for 50 pieces | none | 60 kg = ₹61,200 to work in progress |
| 4 | Job-work bill ₹10,000 | Dr Job work 10,000; Dr Input CGST 900; Dr Input SGST 900; Cr Job worker 11,600; Cr TDS payable 200 | 50 pieces at ₹1,424 |
| 5 | Invoice 40 pieces at ₹2,500, other state | Dr Customer 1,18,000; Cr Sales 1,00,000; Cr Output IGST 18,000 | 40 pieces out = ₹56,960 |
| 6 | Customer pays in full | Dr Bank 1,18,000; Cr Customer 1,18,000 | |
| 7 | Supplier paid in full | Dr Supplier 1,18,000; Cr Bank 1,18,000 | |
| 8 | GST set-off | Dr Output IGST 18,000; Cr Input CGST 9,900; Cr Input SGST 8,100 | |

**Closing stock:** 40 kg × 1,020 = 40,800, plus 10 pieces × 1,424 = 14,240. Total ₹55,040.

| Profit and loss | ₹ | Balance sheet, assets | ₹ | Balance sheet, liabilities | ₹ |
|---|---|---|---|---|---|
| Sales | 1,00,000 | Bank | 4,98,000 | Capital | 5,00,000 |
| Closing stock | 55,040 | Closing stock | 55,040 | Profit | 43,040 |
| Less purchases, freight, job work | 1,12,000 | Input SGST left | 1,800 | Job worker | 11,600 |
| **Profit** | **43,040** | | | TDS payable | 200 |
| | | **Total** | **5,54,840** | **Total** | **5,54,840** |

The margin from cost layers (1,00,000 − 56,960) is also 43,040. That the two routes agree is tie-out 4. This example becomes an automated test.

## 4. Tie-outs: the checks that prove the parts agree

Run nightly, at close, and on demand on the **Books health** screen. Each is green or shows the exact difference with the documents behind it. A period can't be closed with a red check unless an owner accepts it with a reason.

| # | These must be equal | On failure, list |
|---|---|---|
| 1 | Sum of all debits = sum of all credits, per voucher, branch and company | Never possible; the database refuses it. Alarm to platform staff |
| 2 | Bills outstanding by party = party ledger balance less unallocated | Parties and unallocated entries |
| 3 | Stock quantity by lot = sum of movements; none below zero | Items |
| 4 | Stock value from layers = closing stock in the Balance Sheet, and gross profit by both routes | Items, late landed cost |
| 5 | Received not billed and delivered not invoiced = accrual ledger | GRNs and challans |
| 6 | GST ledgers = `gst_lines` = return figures, per GSTIN and head | Vouchers posted straight to a tax ledger |
| 7 | ITC claimed ≤ 2B and IMS accepted, plus documented holds | Bills |
| 8 | TDS payable ledger = undeposited `tds_lines` | Vouchers, challans |
| 9 | Bank ledger = statement balance ± uncleared items | Lines and entries |
| 10 | Fixed asset ledgers = asset register, cost and depreciation | Assets |
| 11 | Loan ledger = schedule outstanding | Loans |
| 12 | Salary payable = unpaid net pay; PF, ESI and PT payable = runs less challans | Employees |
| 13 | Intercompany receivable in A = payable in B; branch current nets to zero | Document pairs |
| 14 | Material at job workers in stock = challans pending = job worker's confirmation | Challans |
| 15 | Material accounts: issued = used + returned + allowed loss + balance | Parties |
| 16 | Every posted document has exactly the vouchers its posting rule requires | Documents |
| 17 | Every IRN matches a live invoice of the same value | Invoices |
| 18 | Factory app totals by day = FileIt totals by day, per app | Missing or extra refs |
| 19 | Document numbers have no gaps | Series |
| 20 | Edit Log hash chain is intact | Day |

## 5. What a change disturbs

| Change | Immediate effect | What FileIt does |
|---|---|---|
| Item GST class | New documents from that date | Old documents untouched. Open orders re-taxed at invoicing with a notice |
| Party GSTIN or state | Place of supply on new documents | Posted documents keep their snapshot. Unfiled invoices listed for amendment |
| Ledger moved to another group | All statements, past and present | Preview of affected reports; refused if it crosses nature within a closed year |
| Valuation method | All stock values from the change date | Only at year start; shows effect on profit before saving |
| Backdated GRN or bill | Cost of everything issued since | Recosts forward in the open period, lists documents whose margin changed |
| Backdated sale causing negative stock | Later issues | Refused, naming the first date it goes negative |
| Cancel an invoice with an IRN | E-invoice, e-way, GSTR-1, bill, stock | Inside the window cancels all; after it, offers a credit note |
| Cancel a paid invoice | Receipt allocation | Refused; offers to unallocate the receipt to on account |
| Edit a bill in a filed return | GSTR amendment, ITC, TDS | Allowed only as an amendment in the open period |
| BOM revision | Planning and new work orders | Released work orders keep their version; list to update |
| Salary structure change | Next run, arrears | Computes arrears from the effective date |
| Reopen a closed period | Frozen balances, stock value, filed returns | Owner, reason, expiry; recheck of all tie-outs before relock |
| Customer credit limit lowered | Open orders | Orders over the limit go to hold list, not cancelled |
| Supplier bank details | Next payment run | Held until a second person verifies |
| Branch moved to another GSTIN | Series, returns, warehouses | Not allowed. Close the branch and open a new one |
| Data domain owner switched | Who may write | Hand-over at a period boundary (part 1, section 8) |
| User removed | Pending approvals, recurring items | Reassigned to delegate; history keeps the name |
| Statutory pack update | Documents dated from its start | Recompute list for already posted documents in the gap; a person decides |
| Merge two parties | Bills, GSTINs, portal access, TDS thresholds | Full preview; TDS thresholds recomputed; reversible for 30 days |
| Financial year rolls over | Series, opening balances, thresholds | Automatic. No closing entries; P&L opening computed |

## 6. Events

| Event | Raised by | Used by |
|---|---|---|
| `party.updated` | P2 | T1 to T9, A5 revalidation, webhooks |
| `order.confirmed`, `order.short` | T2 | S2, M2, T6, webhooks |
| `delivery.posted` | T2 | T3 invoice queue, P6 |
| `invoice.posted`, `invoice.cancelled` | T3 | A5 e-invoice, P6, A3, T9 warranty start, webhooks |
| `bill.settled`, `bill.overdue` | A3 | T2 hold or release, P6, T1 commission, webhooks |
| `receipt.unallocated` | A3 | Attention list |
| `grn.posted` | T7 | M5, T6, M2, A13 accrual |
| `bill.matched`, `bill.exception` | T7 | A4 due list, P6 |
| `inspection.decided` | M5 | S2, T7, supplier scorecard |
| `stock.below_reorder` | S4 | T6, M2, P6 |
| `workorder.completed` | M3 | M6, T2 allocation, P6 |
| `jobwork.return_due` | M4 | P6, A5 |
| `bank.line_imported`, `payment.utr_received` | A4 | Matching, supplier advice, webhooks |
| `gst.return_filed`, `gst.mismatch` | A5 | A13, P6, A3 payment hold |
| `payroll.approved` | H3 | A2, A4, P6 |
| `period.closed`, `period.reopened` | A13 | All modules, webhooks |
| `limit.exceeded` (credit, budget, approval) | A3 A7 P3 | P6, I2 |
| `tieout.failed` | I2 | Owner, accountant, platform if #1 or #20 |

## 7. Following one field everywhere

**HSN on an item line**
Item tax class → order line → invoice line snapshot → `gst_lines.hsn` → e-invoice JSON → e-way bill → printed invoice → GSTR-1 HSN summary → GSTR-9 → sales analysis by HSN. Changing it on the item affects only new lines.

**Due date**
Party credit days and MSME limit → bill reference → ageing → credit hold on the next order → reminder → interest → cash forecast → MSME return data → payment run order → payer score.

**Branch**
User scope → document → GSTIN → place of supply → tax ledger → number series → GSTR-1 → branch P&L → intercompany or branch account → warehouse.

**Lot or fine weight**
Receipt → inspection → layer cost → issue → work order → finished lot or serial → delivery → invoice line → warranty → recall trace; in parallel, the job worker's material account.

## 8. Connecting the existing factory apps

| Function | AKOIRAH | Jewelrex | FileIt |
|---|---|---|---|
| Design, CAD, SKU, hallmark, certificates | Owns | Owns what it uses | Not stored; references only |
| Job cards and karigar stages | Owns | Owns | Receives job-work charges |
| Gold and stone ledger | Owns | Owns (gold, dust, Hisab) | M7 displays; value comes as closing stock |
| Items and customers | Upserts by code | Upserts by code | Mirror for GST and billing |
| Sales invoice, credit note | Issues | Issues | Posts, taxes checked, GSTR-1, e-invoice if the app doesn't |
| Purchase and GRN | Issues | Issues | Supplier bill, match, TDS, ITC |
| Receipts and payments | Shows status | Shows status | Owns; webhook back |
| Old-metal exchange, refunds | Decides value | Decides value | Posts rows 6 and 40 |
| Gold rate | Feeds | Feeds | Rate table T4, stored on documents |
| Outstanding, credit limit | Reads | Reads | Owns |
| Consignment out or in | Owns movement | If used | Invoice only when sold |
| Profit by order or item | Reads | Reads | Computes from posted lines |

This table comes from the AKOIRAH build plan and the Jewelrex interface plan. Field-level mapping needs each app's schema and is the first task of the integration release.
