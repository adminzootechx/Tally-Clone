# Core model

## How it works [BG]
- Windows desktop program. Each **company** is a folder of proprietary data files in a data path. LAN multi-user needs Gold.
- Everything is **masters** (groups, ledgers, stock items, voucher types) plus **vouchers** (dated transactions). Reports are computed live from these. There is no "post to ledger" step and no month-end posting run.
- Every ledger sits under a group. The group's nature (Asset, Liability, Income, Expense) decides Balance Sheet or P&L placement.
- An accounting voucher must balance (total Dr = total Cr) before it saves.
- Books are continuous across years. No closing entries are needed. Splitting data is optional housekeeping.
- Opening balances that do not tally show as "Difference in opening balances".
- With **Integrate Accounts with Inventory** = Yes, closing stock in the statements comes from stock records. With No, Stock-in-Hand balances are typed manually (this point is official).
- Keyboard first: type-ahead lists, Enter to advance, create masters mid-entry (Alt+C), Enter to drill down, Esc to go back.

## Company creation (Alt+K > Create; Ctrl+A saves)
Name; data path; mailing name; address; state, country; phone, fax, email, website; **Financial year beginning from**; **Books beginning from**; base currency (F12 for suffix, decimals, amount in words).
F12 options: user access control with administrator login; TallyVault password; Edit Log; TallyAudit; disallow Educational Mode. F11 opens after creation.

## Company features (F11), defaults in brackets
- Accounting: Maintain Accounts (Yes), Bill-wise entry (Yes), Cost Centres (No), Interest Calculation (No).
- Inventory: Maintain Inventory (Yes). All No: Integrate Accounts with Inventory, multiple Price Levels, Batches, Expiry Dates, Job Order Processing, Cost Tracking, Discount column, separate Actual and Billed Quantity.
- Tax: GST, TDS, TCS, VAT, Excise, Service Tax (No).
- Online: Browser Access for Reports (Yes), Tally.NET remote access and sync (No).
- Payroll: Maintain Payroll, Payroll Statutory (No).
- Others: multiple addresses, mark modified vouchers, local-language mailing details.

**F11** switches capabilities for the company. **F12** configures the current screen. Much "missing" behaviour in Tally is a switch that is off.

## Navigation
- **Gateway of Tally**: home menu. [BG layout: Masters (Create, Alter, Chart of Accounts), Transactions (Vouchers, Day Book), Utilities, Reports, Dashboard.]
- **Go To (Alt+G)**: open a report or create a master/voucher mid-task, then return.
- **Switch To (Ctrl+G)**: same search but leaves the current screen.
- Top menu: Alt+K Company, Alt+Y Data, Alt+Z Exchange, Alt+O Import, Alt+E Export, Alt+M Share, Alt+P Print, F1 Help.
- Companies: F3 switch, Alt+F3 select, Ctrl+F3 shut. F2 date, Alt+F2 period. Several companies can be loaded at once.
- Right-hand button bar changes with the screen. Ctrl+N calculator.

## Groups: 28 predefined = 15 primary + 13 subgroups
- Balance Sheet primaries (9): Branch/Divisions, Capital Account, Current Assets, Current Liabilities, Fixed Assets, Investments, Loans (Liability), Misc. Expenses (Asset), Suspense A/c.
- P&L primaries (6): Sales Accounts, Purchase Accounts, Direct Incomes, Direct Expenses, Indirect Incomes, Indirect Expenses. Direct groups affect Gross Profit, indirect do not. [BG: Sales and Purchase also affect Gross Profit.]
- Under Current Assets: Bank Accounts, Cash-in-Hand, Deposits (Asset), Loans & Advances (Asset), Stock-in-Hand, Sundry Debtors.
- Under Current Liabilities: Duties & Taxes, Provisions, Sundry Creditors.
- Under Capital Account: Reserves & Surplus.
- Under Loans (Liability): Bank OD A/c, Secured Loans, Unsecured Loans.

Parent pairs were rebuilt from a flattened table. Predefined ledgers: **Cash** and **Profit & Loss A/c**.

### Group screen
Name (aliases via F12); Under (Primary asks for nature and "affects Gross Profit"); behaves like a sub-ledger; nett Dr/Cr balances for reporting; used for calculation (taxes, discounts); allocation method in purchase invoices (none / by qty / by value).
Delete (Alt+D) only user groups with no subgroups or ledgers. Bulk create and alter from Chart of Accounts.

## Ledgers
- Create: Alt+G > Create Master > Ledger, or Alt+C from a ledger field. Fields after Name and Under depend on the group.
- [BG] Typical fields: opening balance; party address, state, PAN, GSTIN, registration type; bill-by-bill, default credit period, check credit days; credit limit; cost centres applicable; inventory values affected; interest; bank account, IFSC, cheque setup; GST/TDS/TCS applicability; duty type and rounding.
- Delete is refused for predefined ledgers, ledgers with transactions, or ledgers used by another master.

## Cost centres and categories
- A cost centre is an extra dimension on a voucher line (department, project, salesperson). It creates no ledger balance.
- A cost category is a parallel axis: one amount can be fully allocated in each category. Revenue and non-revenue allocation are separate options.
- Nesting needs F12 "Use grouping for Cost Centres". Cost centre classes auto-allocate [BG: by percentage].
- Reports: Cost Centre Breakup, Cost Centre Summary, Cost Category Summary.

## Budgets
Name, parent, period, set on ledgers, groups or cost centres. Type "On Nett Transactions" or "On Closing Balance". Planning only. Variance: Trial Balance > F10 (columns Budget, Actuals, Variance).

## Interest calculation
Per ledger: basis voucher date or bank date; rate; style (30-day month, calendar month, 365-day year, calendar year); all, debit or credit balances. Party ledgers: bill-by-bill (per-transaction override, grace period) or on total balance. Advanced mode allows several dated rates, e.g. past due.

## Multi-currency
Currency master: ISO code, symbol, name, decimals. Dated exchange rates. Forex gain/loss is computed and booked by journal. Foreign-currency opening balances allowed.

## Scenarios
A what-if layer: actuals plus chosen provisional voucher types (optional, memorandum, reversing journal), shown as a report column with variance. Never changes the books.
