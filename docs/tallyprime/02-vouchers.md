# Vouchers

## 24 predefined types
The count is official. **The list, effects and grouping below are [BG]**. Shortcut keys are from the official table.

| Type | Key | Accounts | Stock | Use |
|---|---|---|---|---|
| Contra | F4 | yes | no | cash/bank to cash/bank only |
| Payment | F5 | yes | optional | money out |
| Receipt | F6 | yes | optional | money in |
| Journal | F7 | yes | rarely | adjustments, provisions, depreciation |
| Sales | F8 | yes | with items | invoice |
| Purchase | F9 | yes | with items | supplier bill |
| Credit Note | Alt+F6 | yes | with items | sales return or reduction |
| Debit Note | Alt+F5 | yes | with items | purchase return or increase |
| Delivery Note | Alt+F8 | no | out | goods sent |
| Receipt Note | Alt+F9 | no | in | goods received |
| Rejections In | Ctrl+F6 | no | in | customer return before invoice |
| Rejections Out | Ctrl+F5 | no | out | supplier return before bill |
| Stock Journal | Alt+F7 | no | move, consume, produce | transfers, manufacturing |
| Physical Stock | Ctrl+F7 | no | set counted qty | stock take |
| Material In, Material Out | | no | yes | job work |
| Sales Order | Ctrl+F8 | no | commitment | order |
| Purchase Order | Ctrl+F9 | no | commitment | order |
| Job Work In Order, Job Work Out Order | | no | no | job work |
| Payroll | Ctrl+F4 | yes | no | salary |
| Attendance | | no | no | attendance or production units |
| Memorandum | | no | no | provisional note |
| Reversing Journal | | no | no | scenario-only provision |

F10 lists all types. Some (notes, orders) must be activated on first use.

## Common entry mechanics
- F2 date. Ctrl+H change mode. Ctrl+I more details. F12 screen options. Ctrl+A accept.
- Alt+C new master. Ctrl+Enter alter master. Alt+2 duplicate. Alt+I insert. Ctrl+D delete line.
- Ctrl+R last narration of this type; Alt+R last narration for this party.
- Ctrl+L optional. Ctrl+T post-dated. Alt+A tax analysis. Ctrl+O related reports. Alt+S stock query.
- Dr/Cr show as To/By in As Voucher mode unless F12 "Use Cr/Dr" is on.

## Payment (F5) and Receipt (F6)
- Single entry (default): Account = cash/bank, Particulars = party, expense or income. Ctrl+H gives double entry.
- Bill-wise popup: Agst Ref settles a bill; Advance for money before the bill.
- Bank lines open **Bank Allocations**: transaction type (cheque, e-fund transfer), instrument number and date, bank, amount.
- Receipt with discount: discount ledger entered as a negative amount.

## Journal (F7)
Dr and Cr lines plus narration. Cash and bank ledgers are hidden by default ("Show More"). Use Payment, Receipt or Contra for them.

## Sales (F8): three modes (Ctrl+H)
1. **Item Invoice**: number and date, party (cash/bank for a cash sale), dispatch details, party details (GSTIN, place of supply), sales ledger, items (qty, rate; godown, batch, tracking in allocations), tax and charge ledgers, bill-wise, narration.
2. **Accounting Invoice**: service or income ledgers with amounts, no items.
3. **As Voucher**: Dr party, Cr sales, with item allocations under the sales ledger.

Useful F12 options: negative stock warning, bill list, tax on current subtotal, balances, order/dispatch/export details, voucher number as bill reference, separate buyer and consignee.

## Purchase (F9)
Same three modes. Adds **Supplier Invoice No. and Date** (drives ITC matching) and receipt details. As Voucher: Cr supplier, Dr purchase ledger with inventory allocations. F3 picks the GST registration.

## Credit and debit notes
Original invoice number and date, party, ledger, items. Bill-wise: **Agst Ref** if the invoice is unpaid, **New Ref** if already paid (a credit to adjust later).

## Bill-wise accounting
Needs F11 bill-wise entry plus "maintain balances bill-by-bill" on the ledger.

| Ref type | Meaning |
|---|---|
| New Ref | opens a bill with a due date; one invoice may split into several |
| Agst Ref | knocks off an open bill |
| Advance | money before the bill, adjusted later |
| On Account | unallocated |

- Credit period gives due dates and ageing. It does not change postings.
- Credit limit raises a warning; on a sales order you can press Enter and continue. [BG: blocking on invoices depends on ledger and security settings.]
- F12 "Use default Bill-wise details" = No to choose the reference yourself.
- Reports: Bills Receivable and Payable (Alt+F12 range), ledger and group outstandings, ageing (F6).

## Voucher states
| State | In books | Notes |
|---|---|---|
| Regular | yes | |
| Optional (Ctrl+L) | no | Ctrl+L again to regularise; no TDS deducted while optional |
| Post-dated (Ctrl+T) | from its date | Alt+F8 includes in ledger; not usable in scenarios |
| Memorandum | no | alter to a real type to convert |
| Reversing Journal | no | scenario only, up to "Applicable Upto" |
| Cancelled (Alt+X) | no | stays listed, keeps its number |
| Deleted (Alt+D) | no | permanent [BG: Edit Log still records it] |

## Numbering
Methods: Automatic; Automatic (Manual Override); Manual; Multi-User Auto (number fixed on save); None.
- Automatic, on insert or delete: **Renumber** (default) or **Retain Original Voucher No.**
- Reuse gaps with Ctrl+Alt+U. For manual or override, duplicate prevention can only be set before the type has transactions.
- Prefix, suffix, start, width, zero-fill, applicable-from, restart period. Multiple numbering series since 3.0.

## Voucher type options
A new type is based on a parent and inherits its behaviour. Options: abbreviation, effective dates, zero-valued lines, numbering, optional by default, per-ledger narration, default accounting allocations, additional purchase costs, print or WhatsApp after save, payment link/QR, print template, title, bank, jurisdiction, declaration, terms.

**Voucher classes** are presets under a type: default allocations, allowed groups, POS payment modes, godown-transfer layout, payroll autofill.

## Order-to-cash and procure-to-pay
- Sales Order > Delivery Note > Sales invoice > Receipt.
- Purchase Order > Receipt Note > Purchase invoice > Payment.
- **Order No.** links an order to later documents. **Tracking No.** links note and invoice, in either order.
- [BG] Stock moves once: on the note when a tracking number is used. The matching invoice posts accounts without moving stock again.
- A receipt note with tracking "Not Applicable" is stock only.
- Bills Pending reports: goods without bill, bill without goods, cleared.
- Partly filled orders stay open; pre-close with Alt+W and a reason.
- An optional sales order prints as a **Quotation**.
- Rejections In/Out reverse a note before invoicing; credit/debit notes reverse after.

## POS
A Sales voucher type with "Use for POS invoicing". Party may be Not Applicable; quantity defaults to 1; barcode = stock item alias; Alt+I for multiple payment modes (gift voucher, card, cheque, cash tendered and change). POS Register lists bills.
