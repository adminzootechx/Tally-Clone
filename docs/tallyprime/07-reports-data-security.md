# Reports, data, security, editions

## Report behaviour (nearly everywhere)
- [BG chain] Drill with Enter: group > ledger > monthly > voucher > alter. Esc goes back.
- F2 period; Alt+F1 or Alt+F5 detailed; Shift+Enter expands one line.
- **Ctrl+B basis of values**; **Ctrl+H change view**; **Ctrl+J exceptions**; **Ctrl+F filter**; **F12 configure**.
- Columns: Alt+C add (period, company, scenario), Alt+N auto-repeat, Alt+A alter, Alt+D delete.
- Ctrl+R hides a line, Ctrl+U restores. Ctrl+L saves a view.

## Main reports [BG for completeness]
Balance Sheet, Profit & Loss, Trial Balance, Day Book, cash and bank books, ledger vouchers, group summary, voucher registers, outstandings and ageing, Cash Flow, Funds Flow, Ratio Analysis, stock and cost centre reports, statutory reports, exception reports, Edit Log, and a tile Dashboard. 7.1 added Schedule III (Division I) statements.

## Data operations (Alt+Y)
- **Backup/restore**: local, or TallyDrive (7.0+); manual or scheduled, even with Tally closed; optional backup password and recovery key. TallyDrive needs TSS; after a lapse new backups stop and old ones are deleted after 90 days. Restore "Replace" overwrites data.
- **Split**: verify data first; split before or after a date, or into two companies. Close bills, forex and statutory filings first.
- **Repair**: F1 > Troubleshooting, or Alt+Y; back up first. **Repair removes the company's Edit Log information.** Ctrl+Alt+R rewrites data.
- **Migration**: direct from 3.0+. From 2.1 or Tally.ERP 9 it makes a new company copy and can be paused.
- Year end: continue in the same company, split, or start a new company with imported opening balances.
- **Synchronisation** (Alt+Z): client and server rules; masters or transactions; one or two way; on demand, via Tally.NET or IP.
- **Remote access**: Tally.NET ID, security on, company connected (so the host must be running). **Reports in Browser** gives view and download of connected companies.

## Security
- Enable user access control, then **User Roles** and **Users and Passwords** under Alt+K. Default levels: Owner and Data Entry.
- Rights per facility: Full Access, Create/Alter, Alter, Display, Display/Print, by report and master. Back-dated entry limited by days or cut-off date. Extra grants: browser access, remote access, local TDL.
- Password policy: minimum length (default 8), complexity, expiry (default 90 days), history, forced change.
- **TallyVault** encrypts the company, including its name. A lost password means lost data.
- **Edit Log** (2.1+): history of creation, alteration and deletion with old and new values for vouchers and masters. Two products: *TallyPrime* (log can be switched) and *TallyPrime Edit Log* (cannot be disabled; the one Tally positions for the MCA audit-trail rule). "Mark modified vouchers" is a separate feature.

## Editions and price [3P; add 18% GST; confirm with Tally]
Silver (single PC) about Rs 22,500; Gold (unlimited LAN) about Rs 67,500; first year of TSS included, renewal about Rs 4,500 / 13,500. TallyPrime Server (concurrency service, server permissions, monitor) is quoted about Rs 2,70,000; sources disagree on its renewal. TSS gates upgrades and connected services. [BG: Educational mode limits voucher dates to a few days each month.]

## Releases
- **7.2** (12 Oct 2026): invoice templates on purchase orders, auto-save of template changes; Try Now tile; TallyIra help; FVU 1.2 support for forms 138/140/143/144; 30-day e-invoice and e-way bill login; tobacco MRP tax; GSTR-9 export. UAE e-invoicing has separate notes.
- **7.1** (20 May 2026): custom invoice templates; IMS party fetch and Books View; auto wrap; ICICI payments; potential-match summary; bill-wise in bank voucher creation; HSN validation; per-voucher e-way bill exclusion; bulk return effective date; new e-TDS/TCS forms; OAuth e-mail; discount as %, amount or both; reuse of deleted numbers; subscriptions view; backup status; Schedule III.
- **7.0** (19 Dec 2025): auto backup and TallyDrive; online payments; SmartFind across loaded companies; resumable migration; combined cancellation of e-way bill, e-invoice and voucher; single GSTR-3B export; duplicate fixing; IMS ITC reduction and remarks; JSON import/export; faster loading.

## Weak spots users report [3P; some from competitors]
Desktop first, dated look, learning curve, limited mobile and remote use, paid cloud hosting, strain at large scale. Core accounting and inventory are widely praised.
