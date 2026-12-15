# FileIt against TallyPrime: what is missing

Checked 27 Nov 2026, branch `feat/invoicing-gaps` (4 commits, not pushed or merged). TallyPrime release used for comparison: 7.2.

## How far to trust this

- **FileIt side:** from the code (API, shared package, screens), the table list, a comparison of server routes with screen calls, and one live request-size test. Tests, older migrations and the design canvas were not all read. Tests last ran on 26 Nov: 61 shared and 177 API, all passed.
- **Tally side:** from `docs/tallyprime/`, which comes from documentation. TallyPrime was never run. Items tagged [BG] or [3P] there, and anything about exact screens, field order, defaults, validations or rounding, are unverified.
- **"Missing"** means no support found in tables, API or screens.

Status: **Yes** usable on screen. **Part** some of it works. **API** server only, no screen. **No** missing.

## 0. Decide what "exact clone" means

| Level | Meaning | Effect |
|---|---|---|
| A. Same capability | Every accounting, stock, statutory and payroll function, same accounting results, FileIt's own look | Matches `PRODUCT.md` and `DESIGN.md` |
| B. Same working feel | A, plus Tally's menus, screen flow, F11/F12 switches and keyboard behaviour | Changes the product brief. Needs TallyPrime running beside the build |
| C. Same product | B, plus Windows desktop, offline, local company files, LAN, TDL add-ons, Tally data files | A different application. The current web, multi-tenant, PostgreSQL design would not carry over for the desktop and offline parts |

Points that bear on this:

- **The project documents say otherwise today.** `PRODUCT.md`: web-based, works on mobile, "easy on the eye, unlike Tally", approachable for non-accountants. Design part 1: no Tally import, no offline posting, no on-premise edition. Design part 4: data split "not needed"; TDL replaced by custom fields, report builder and API.
- **The design also goes beyond Tally:** a separate parties master, approvals, MRP, shop floor, quality, portals, CRM. None of that is clone work.
- **A browser tab can't copy Tally's keyboard fully.** Browsers keep some keys for themselves (for example Ctrl+W, Ctrl+N, Ctrl+T, which Tally uses for entry language, calculator and post-dated). Matching them needs a desktop wrapper or different keys.
- **File formats and TDL:** Tally's data format is proprietary, and running existing TDL add-ons would mean rebuilding Tally's own language. Not realistic to promise.
- **Legal:** copying Tally's name, logo, artwork, help text or code is a different matter from building the same accounting functions. Get legal advice before copying how screens look.

## 1. Defects and limits found in what exists

**Update, 27 Nov:** items 1 to 6 are fixed on branch `fix/core-gaps`. Items 7 to 9 are open. The list below records what was found.

| # | Problem | Evidence | Effect |
|---|---|---|---|
| 1 | Requests over about 100 KB are rejected | Live test: 50 KB reaches the handler, 150 KB gets HTTP 413. No limit is set in `main.ts` | Bank import advertises 5,000 lines (about 760 KB with typical text); it fails somewhere around 650. Very large invoices or vouchers are at risk too |
| 2 | Voucher and invoice lists stop at 200 | `invoices.service.ts` `.limit(200)`; `screens/vouchers.tsx` asks for 200 and ignores the next-page cursor | Older entries can't be reached from these lists (Day Book and ledger statements still show vouchers) |
| 3 | No way to edit a saved voucher on screen | `PUT vouchers/:id` exists; no screen calls it | A wrong payment or receipt must be cancelled and re-typed |
| 4 | No opening bills | A ledger takes one opening balance; bills need a voucher entry | Outstanding and ageing are wrong for any business moving in with unpaid bills |
| 5 | A voucher line settles only one bill on screen | `screens/vouchers.tsx`, one bill picker per line | One receipt against three invoices needs three party lines |
| 6 | No cheque number or date on screen | API accepts `instrumentNo` and `instrumentDate`; entry screen has no fields | Bank matching by reference has little to work with for typed vouchers |
| 7 | Item GST rate is not dated | `items.gst_rate` is one value | A rate change can't be scheduled by date |
| 8 | GSTR-1 and 3B cover a narrow set | Exports, SEZ and 3.1(b) added on 27 Nov; still no amendments or advances | Wrong or incomplete returns for such businesses. The file format also still needs checking in the GST offline tool |
| 9 | Not ready to host | No Dockerfile or CI; no login rate limit, MFA, password change or reset; open signup; sign-in token kept in browser storage | Must be fixed before real users |

## 2. Server features with no screen

Create, rename, move or delete groups. Delete or deactivate ledgers, and edit non-party ledgers. Edit or deactivate items. Landed cost on a purchase. List and cancel stock journals. Group summary (Balance Sheet drill-down). Remove a company member.

## 3. Feature by feature

### Company and setup
| TallyPrime | FileIt | Gap |
|---|---|---|
| Create company, financial year, books start | Yes | |
| Company address and contacts | Part | No country, website, mailing name; name edit has no screen |
| Multiple GSTINs | Yes | Regular type only |
| F11 company features | No | No feature switches |
| F12 screen configuration | No | |
| Multiple companies | Part | Switch only; no group or side-by-side view |
| Base currency settings | No | Rupee fixed |

### Masters
| TallyPrime | FileIt | Gap |
|---|---|---|
| 28 predefined groups | Yes | Seeded |
| User groups | API | Group options (sub-ledger behaviour, net balances, allocation method) missing |
| Ledgers | Part | Missing: PAN, registration type, multiple addresses, interest, bank account and IFSC, cheque setup, per-ledger GST and TDS settings, multi-create |
| Chart of Accounts view | No | A ledger list only |
| Custom voucher types and numbering | No | Eight fixed types, PREFIX/0001; extra series only when a GSTIN is added |
| Voucher classes | No | |
| Cost categories and centres | No | One unused column |
| Budgets, scenarios | No | |
| Multi-currency | No | |
| Interest calculation | No | |

### Vouchers and entry
| TallyPrime (24 types) | FileIt | Gap |
|---|---|---|
| Contra, Payment, Receipt, Journal | Yes | Double entry only; no single-entry mode |
| Sales, Purchase, Credit and Debit Note | Part | Item and ledger lines; no "as voucher" mode; extra charge ledgers go through lines |
| Memorandum, Reversing Journal | No | |
| Optional and post-dated vouchers | No | |
| Sales and Purchase Orders | No | |
| Delivery Note, Receipt Note, Rejections In and Out | No | |
| Stock Journal | Part | Consume and produce; no godowns or voucher classes |
| Physical Stock | No | |
| Material In and Out, job work orders | No | |
| Payroll, Attendance | No | |
| Bill-wise (new, against, advance, on account) | Part | Opening bills and several bills per line now work; no credit-period controls on the voucher screen |
| Alter | Yes | Contra, payment, receipt and journal. Invoices use cancel-and-replace |
| Duplicate, insert, delete | No | Cancel only |
| Create ledger or item while entering | Yes | |
| Narration recall, calculator in amount fields | No | |
| Tracking and order links, partial fulfilment | No | |
| POS | No | |

### Invoicing and pricing
| TallyPrime | FileIt | Gap |
|---|---|---|
| Printed tax invoice | Part | One layout. No logo, ship-to, dispatch details, copy labels, QR, templates |
| Bill of supply, export invoice, quotation | No | |
| Line discount | Yes | |
| Price levels and price lists | No | |
| Actual and billed quantity, zero-value lines | No | |
| Additional cost in purchase | API | Landed cost, no screen |
| Credit limit | Part | Sales invoices only |
| E-mail, WhatsApp, payment link | No | |

### Inventory
| TallyPrime | FileIt | Gap |
|---|---|---|
| Stock items | Part | One unit, HSN, GST rate; no edit screen |
| Stock groups, categories | No | |
| Unit masters, compound and alternate units | No | Free-text unit |
| Godowns | No | |
| Batches and expiry | No | |
| Costing methods (9) | Part | Average and FIFO only |
| Market valuation methods | No | |
| Negative stock allowed with warning | No | FileIt always blocks it, which differs from Tally |
| Bill of materials, manufacturing journal | No | |
| Reorder levels | No | |
| Job costing | No | |
| Stock reports | Part | One summary as at a date. No item register, movement, godown, batch, ageing or order reports |

### GST
| TallyPrime | FileIt | Gap |
|---|---|---|
| CGST, SGST, IGST, cess, place of supply | Yes | |
| Reverse charge | Part | On invoices; no self-invoice or adjustment journals |
| Blocked credit | Yes | |
| Rate and HSN from group, ledger, item, company with priority order | No | Typed per line, default from item |
| Composition, SEZ, export, deemed export, e-commerce | Part | SEZ, export and deemed export sales (branch `feat/gst-supply-types`). No composition, e-commerce, imports, purchases from a SEZ or shipping bill details |
| Advances (tax and adjustment) | No | |
| GSTR-1 | Part | JSON and summary; see defect 8; no HSN or GSTIN validation workflow, filing status or amendments |
| GSTR-3B | Part | JSON and summary; see defect 8 |
| GSTR-2B reconciliation, IMS | No | |
| GSTR-9, 9C, CMP-08, GSTR-4, ITC-04 | No | |
| Exceptions view (uncertain transactions) | No | A few warnings only |
| Credit set-off | Yes | |
| Challan payment and reconciliation | No | Plain payment voucher only |
| Portal connection (upload, download, file) | No | |
| E-invoice, e-way bill | No | Needs a GSP or portal API access |

### TDS, TCS, payroll
| TallyPrime | FileIt | Gap |
|---|---|---|
| TDS | Part | Typed rate on purchase bills, with section and payment code. No nature-of-payment master, thresholds, PAN logic, deduction on payments, journals or advances, certificates, challans, returns (138, 140, 143, 144) |
| TCS | No | |
| Payroll: employees, pay heads, structures, attendance, pay run, payslips, PF, ESI, PT, NPS, Form 16 | No | None of it |

### Banking
| TallyPrime | FileIt | Gap |
|---|---|---|
| Statement import | Part | CSV only; see defect 1. No Excel or PDF |
| Auto and manual reconciliation, BRS | Part | Exact-amount suggestions and manual match; no tolerance-based potential matches or per-bank import formats |
| Create voucher from statement line | Yes | One at a time; no bulk |
| Opening BRS | No | |
| Cheque printing, cheque register, deposit slips | No | |
| Post-dated cheques | No | |
| Payment advice, e-payments, connected banking | No | |

### Reports
| TallyPrime | FileIt | Gap |
|---|---|---|
| Balance Sheet, P&L, Trial Balance, Day Book, ledger statement | Yes | One fixed layout each |
| Bills receivable and payable, ageing | Part | Fixed age bands |
| Cash book, bank book, registers (sales, purchase, journal), group summary, monthly summaries | No | Group summary is API only |
| Cash Flow, Funds Flow, Ratio Analysis, Schedule III | No | |
| Cost centre, budget variance, interest, statistics | No | |
| Drill-down from any figure | Part | Ledger to voucher; not group, month or most reports |
| Add comparison columns, periods, companies | No | |
| Filter, sort, change view, valuation basis, save view | No | |
| Excel, PDF, XML, JSON export | No | Browser print, plus GST return JSON |
| Dashboard | Yes | Fixed |

### Navigation and keyboard
| TallyPrime | FileIt | Gap |
|---|---|---|
| Gateway of Tally | No | Top navigation and dashboard |
| Go To (Alt+G), Switch To (Ctrl+G) | Part | Ctrl+K finds pages, ledgers and reports, not vouchers or actions |
| F4 to F9 | Yes | |
| Other voucher keys, F2 date, F10, F11, F12, Ctrl+A accept, Esc back, Alt+D, Alt+X, Ctrl+H, Alt+2 and the rest (`09-shortcuts.md`) | No | FileIt has Alt+C, Enter to advance, Ctrl+S or Ctrl+Enter to save |

### Data, security, integration
| TallyPrime | FileIt | Gap |
|---|---|---|
| Users and roles | Part | Six fixed roles; no custom rights per report or voucher, back-date limits or password policy. Add and change role on screen |
| Edit Log | Part | Records changes; the screen lists the latest 30 with time, record and action, but not who, no before and after view, and no per-voucher history |
| Period lock | Yes | |
| TallyVault encryption | No | |
| Backup and restore | No | Nothing in the project |
| Split, repair, migration | No | |
| Import from Excel, XML, JSON | No | Only bank CSV |
| XML, JSON, ODBC integration | No | The web API is for FileIt's own screens; no API keys for outside apps |
| TDL customisation | No | |
| Remote access | Part | Web by design, but not hosted |
| Display and print languages | No | |

**Count of the 104 rows above:** 15 Yes, 24 Part, 2 API only, 63 No. Rows differ greatly in size (payroll is one row), so this is not a percentage of the work left.

## 4. What is already sound

Double entry enforced by the database; exact decimal money; gap-free numbering; organisation isolation; Edit Log; period lock; invoices posting books, bills, GST and stock in one transaction; average and FIFO valuation; tie-out checks.

## 5. Suggested order for a clone

1. Section 1, items 1 to 6: done. Merge the open branches.
2. **Observe real TallyPrime** (free Educational mode on Windows). For each area, record screens, keys, defaults, validations and XML exports before building it. Without this, "exact" can't be checked.
3. **Accounting core:** screens for section 2, opening bills, multi-bill allocation, alter, custom voucher types and numbering, cost centres, optional, post-dated and memo vouchers, F11/F12-style switches, keyboard and Go To.
4. **Report engine:** drill-down everywhere, period and comparison columns, registers and books, cash and funds flow, ratios, export. Build it once, then reuse it.
5. **Inventory:** unit, group and godown masters, batches, orders and notes with tracking, price lists, remaining costing methods, BOM and manufacturing.
6. **GST completion:** dated rate masters, advances, exports and SEZ, composition, 2B and IMS, GSTR-9, challans, then e-invoice and e-way bill.
7. **TDS and TCS.** **Banking:** cheques, post-dated, deposit slips, e-payments.
8. **Payroll, multi-currency, interest, budgets, scenarios, job work, POS.**
9. **Data and integration:** backup, import and export, API keys.

This differs from design part 4, which builds a separate parties master first. Tally keeps party details on the ledger, so if cloning is the goal, review that plan and the beyond-Tally modules before building them.
