# Inventory

## Masters
- **Stock Group** (classification by nature): name, parent, "should quantities be added" (needs a common unit).
- **Stock Category**: a parallel, optional axis (brand, size).
- **Units**: simple (symbol, formal name, up to 4 decimals) or compound (first unit, conversion, second simple unit; chainable). A compound unit cannot be altered after use; an item's alternate unit cannot be altered once set.
- **Godowns**: tree under Main Location. A parent can be set to hold no stock itself. Delete only if unused.
- **Stock Item**: group, category, unit, opening balance (godown and batch allocations), costing and valuation methods, GST/HSN, BOM, reorder, alias (barcode), standard rates.
- **Batches**: enable on company and item. Batch/lot, manufacture and expiry dates, per-batch selling rate, several batches per line.

## Costing method (stock value), per item
At Zero Cost; **Average Cost** (default, total cost / total quantity); FIFO; FIFO Perpetual; Last Purchase Cost; LIFO Annual; LIFO Perpetual; Standard Cost; Monthly Average Cost.
- Non-perpetual FIFO/LIFO restart each year from an averaged opening balance. Perpetual variants keep history across years.
- Changing the method revalues stock; transactions do not change. Compare side by side with Alt+N and Ctrl+B.

## Market valuation method (suggested selling rate)
At Zero Price; **Average Price** (default); Last Sales Price; Standard Price.

## Movement
- **Stock Journal**: source (consumption) and destination (production) lines. Transfers affect stock only. A lower destination quantity records transit loss. A voucher class gives an inter-godown layout.
- Transfer costs: cost ledger and percentage, apportioned into destination cost.
- **Physical Stock**: item, godown, batch, counted quantity; stock adjusts to the count.
- Purchase additional cost: a ledger or group "method to allocate" by quantity or value loads freight and duty into item cost.
- Actual vs billed quantity is an F11 feature. [BG: actual moves stock, billed drives value.]
- Zero-valued lines must be allowed on the voucher type.
- Negative stock is allowed, with an optional warning and an exception view (Ctrl+J).

## Manufacturing
- **BOM** on the finished item: name, unit of manufacture, components with godown and quantity. Co-product, by-product and scrap carry a cost share. Several BOMs per item; Ctrl+C copies one. For manufactured items only.
- **Manufacturing Journal** is a Stock Journal mode (Ctrl+H). Product, BOM and godown fill the components, which stay editable. Co/by-products with cost %, additional costs, effective cost and rate of the finished item.
- **Cost Estimation** report. A Stock Journal type can serve as a purchase requisition.

## Price lists
F11 multiple price levels > create levels (Retail, Wholesale) > price list by stock group or category: applicable-from date, quantity slabs, rate, discount %. Bulk revision by amount or percentage (Alt+R) keeps history. A party ledger can default to a level. The invoice picks the rate by level, item, date and quantity. Without a level, the standard selling price applies.

## Reorder
Reorder level and minimum order quantity on item, group or category, fixed or consumption-based (period, higher/lower). **Order to be placed = larger of shortfall and minimum order quantity.** Nett Available accounts for pending orders.

## Job work and job costing
- F11 Job Order Processing. Material In and Material Out voucher type settings make the company principal or job worker. A job worker's Material In can consume raw material automatically. Needs BOMs. Orders: Job Work In/Out Order.
- Job costing: F11 Job Costing and Cost Tracking; allocate purchases and consumption to cost centres.

## Reports
Stock Summary, Stock Item Monthly Summary, Stock Query, Movement Analysis, Godown Summary, Batch Summary, Stock Ageing, Reorder Status, Sales and Purchase Order Books and Outstandings, Bills Pending, Physical Stock Register, Cost Estimation.
