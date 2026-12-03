# GST

## Setup
- F11 > Enable GST. Per registration: state, GSTIN, type (Regular, Composition, Regular-SEZ), other territory, GSTR-1 periodicity, registration name.
- **Multiple GSTINs in one company** (3.0+): "Create another GST Registration". Reports consolidate; F3 picks a registration.
- Connected GST: GST username, filing by DSC or EVC, API access enabled on the portal. Sessions last 6 hours, or up to 30 days (GST 7.1; e-invoice and e-way bill 7.2).
- LUT/Bond details. Reconciliation tolerances (ignore zeros or special characters in document numbers, taxable-value differences; dated). Auto-accept reconciled invoices in IMS (6.1+).

## Where rate and HSN come from
Set on company, accounting group, ledger, stock group, stock item, GST classification, or in the voucher. Each master chooses: as per parent, specify here, use classification, or specify in voucher. Enter the IGST rate; CGST and SGST are split from it. Slab rates are supported.
Resolution order (configurable):
1. Default: Ledger > Accounting Group > Stock Item > Stock Group > Company.
2. Alternative: Stock Item > Stock Group > Ledger > Accounting Group > Company.

HSN summary needs at least 4 digits (turnover up to Rs 5 crore) or 6; separate B2B and B2C summaries from 1 May 2025.

## Ledgers
Tax ledgers sit under **Duties & Taxes**: type GST; tax type Central, State or Integrated; rounding. Party ledgers carry registration type, GSTIN and state. A party can be created or validated from its GSTIN.
Place of supply = own state: CGST + SGST. Otherwise: IGST. Add cess if applicable.

## Transactions
- Alt+A tax analysis, Alt+F5 breakup, Ctrl+I GST status and IMS status.
- **RCM**: mark the ledger or item reverse-charge. Raise liability by journal with stat adjustment (Alt+J) "Increase in Tax Liability & ITC". The payment-side adjustment is "Decrease in Tax Liability". Unregistered-dealer RCM appears in GSTR-1 Document Summary 13.
- **Advances**: enable "Show GST Advances for adjustments", from after the last filed period. Auto-adjust matches rate and place of supply, FIFO; or adjust manually.
- Also supported (pages not read): SEZ, export, deemed export, composite and mixed supply, e-commerce, high seas, works contract, MRP-inclusive and tobacco (7.2), amendments.

## Monthly workflow
1. Record vouchers.
2. Clear **Uncertain Transactions**: HSN, tax ledger, rate, taxability, place of supply, document number, duplicate (fixing added in 7.0), master/voucher conflicts.
3. **GSTR-1**: validate party GSTINs (F6; Alt+L fetch) and HSN (F7). Upload via Alt+Z > All GST Options > Upload GST Returns. States: ready, uploaded, mismatched, rejected, in progress. File via All GST Options > File GSTR-1 with EVC or DSC; an ARN comes back. Offline export also works.
4. **IMS** (inward invoices): download; Accept, Reject, Pending or No Action (auto-accepted when GSTR-2B generates); upload; ITC summary (available, future, rejected). 7.0 added remarks and ITC reduction. Views: default, reconciliation, action, books.
5. **GSTR-2B** (static for a period): download or import. Buckets: reconciled, unreconciled, mismatched, only in books, only on portal, return-period mismatch, excluded, uncertain, rejected in IMS. Potential matches differ by section, GSTIN or document number. Alt+S set status; Alt+L set effective period. Recompute after IMS or book changes.
6. **GSTR-3B**: compare books with portal (Ctrl+B), then upload or export JSON/Excel. Payment and filing finish on the portal: draft kept 15 days, filing needs the liability paid, **a filed 3B cannot be revised**.
7. **Tax payment**: Payment voucher > Ctrl+F > GST, payment type (tax, interest, late fee, penalty), period. Record CPIN (14 digits, valid 15 days), CIN (17), UTR. GST Challan Reconciliation (Alt+S) adds details later.

F10 marks returns filed; Alt+F10 undoes. 7.2 exports the HSN summary or all Annual Computation sections to a **GSTR-9** file.

## ITC set-off order [BG: statute, not a Tally page]
Use up IGST credit first (against IGST, then CGST and SGST in any split). Then CGST credit against CGST, then IGST. Then SGST credit against SGST, then IGST. **CGST and SGST never offset each other.** RCM liability is paid in cash.

## e-Invoice
Register on the IRP, create an API user with GSP "Tally (India) Private Ltd", enable e-invoicing in GST details with an applicable-from date. Generation can be online, bulk or offline. [BG: IRN and QR are stored on the voucher.] 7.0 cancels e-invoice, e-way bill and voucher together. Exporters need ISO currency codes.

## e-Way Bill
Similar API user on the e-way bill portal; inter- and intra-state thresholds; per registration. Can be sent with the e-invoice. 7.1: exclude a voucher; Kerala gold supplies without Part B.

## Rate change "GST 2.0" [3P and Tally marketing pages]
From **22 Sep 2025** the main slabs are 5% and 18%, plus 40% for luxury and sin goods. Most 12% goods moved to 5%. Cess changed too. Check CBIC notifications for HSN-level rates. [BG: in Tally, rates are revised on masters with an applicable-from date, so older invoices keep older rates.]
