# FileIt design system: Auditor's Green Ink

Chosen by the owner on 20 Nov 2026. Source boards: `design/canvas/project/`. Light, soft and easy on the eye by request, so it deliberately differs from the darker house style.

## Colour
| Token | Value | Use |
|---|---|---|
| shell | `#22303F` | Top bar only; text `#C7D2DE` |
| wash | `#F4F7F9` | Page ground |
| paper | `#FFFFFF` | Panels, tables |
| rule, rule-soft | `#DDE5EA`, `#EAF0F3` | Borders, row lines |
| ink, ink-2, ink-3 | `#1C2733`, `#4C5967`, `#66727F` | Text, secondary, captions |
| action | `#2F5A8A` (tint `#E8EFF7`, ink `#264B74`) | Buttons, links, selection |
| verified | `#2F7D5B` (tint `#E5F2EB`, ink `#23634A`) | Reconciled, received, balanced |
| owed | `#B0513B` (tint `#F8E9E4`, ink `#93412F`) | Overdue, errors, void |
| attention | `#85600F` (tint `#FBF1D9`) | Due soon, limits |

One colour, one meaning. Never colour alone: pair with a word or icon. Debit and credit are never red and green.

## Type
Anek Latin, tabular figures. Page title 28/600, big figure 28/600, section 20/600, panel title 15/600, body 15/400, label 13/600, caption 13/400. Inputs on phones are at least 16px.

## Space and shape
4px base. Page gutter 28 (16 on phones), panel padding 18, panel gap 16. Radius 6 in tables, 8 controls, 12 panels. Borders, not shadows; one soft shadow for floating menus. Controls 40px, 44px on touch.

## Components
- **Top navigation, always.** Never a sidebar. On phones: brand, company, menu.
- **Schedules, not tiles.** Summaries are rows of named figures ending in a double-ruled total that opens the report.
- **Tables** carry the work: right-aligned money, two decimals, sticky header, scroll inside their own box.
- **Voucher grid:** Enter moves on; the difference line is live; Save stays off until debit equals credit.
- Green tick for reconciled. Void is struck through and stamped.
- Lucide icons only.

## Voice
Plain words first ("Money to collect"), the accounting term second. Errors say what happened and what to do.

## Never
Side navigation, decorative gradients, glass effects, pastel pill badges, eyebrow labels, emoji as icons, walls of number tiles, more than one primary button per view.
