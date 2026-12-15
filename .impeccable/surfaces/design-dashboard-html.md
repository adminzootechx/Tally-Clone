---
version: 1
slug: "design-dashboard-html"
primary_target: "design/dashboard.html"
related_targets: []
---

Scope: FileIt web app shell + Home dashboard (Operate mode). Audience: accountants (daily entry) and owners (position at a glance), desktop and full mobile entry.

## Direction contract

THESIS: The dashboard is a set of auditor's schedules: every figure is a total you can open, and reconciled ones are marked with the green tick. It rejects the KPI-tile wall with a chart grid.

OWN-WORLD:
- Ground: white working paper on a cool blue-grey wash (#F4F7F9), with hairline blue-grey rules (#DDE5EA).
- Shell: a soft ink-navy top bar (#22303F). Navigation is always on top (user requirement).
- Ink: #1C2733.
- Each colour has one meaning:
  - audit green #2F7D5B = verified, reconciled, received;
  - brick #B0513B = owed, overdue or error;
  - amber #8A6110 = needs attention;
  - ink-blue #2F5A8A = action and selection.
- Type: Anek Latin with tabular figures. The width axis condenses dense tables.

STORY: The owner reads the position in five seconds (cash, receivables, payables, GST per GSTIN). The accountant clears audit notes and opens vouchers in one keystroke (F4–F9).

FIRST VIEWPORT:
- Top bar: brand, primary nav, company and GSTIN switchers, FY, search (Ctrl K).
- Below it: a title row ("Position as at…") with a New voucher action on the right.
- Four schedules in a row: Liquidity, Receivables ageing, Payables, GST by GSTIN.
- Under the schedules: P&L trend beside the audit notes, then recent vouchers.
- Signature: totals are double-ruled the way accountants underline them, and reconciled figures carry a drawn green tick.

FORM: Auditor's Green Ink, my pick, ranked #1 of 7. seed:4d9a55e2c0cc6092

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
