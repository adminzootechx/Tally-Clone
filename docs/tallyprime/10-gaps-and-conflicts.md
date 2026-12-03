# Gaps and conflicts

## Not verified from official pages
- The list of 24 voucher types and their book and stock effects; Contra rules.
- Ledger screen fields, including credit limit and credit period.
- Pay-head calculation types and salary processing steps.
- ITC set-off screens (the order given is statutory background).
- e-Invoice and e-way bill generation, cancel and offline screens; the GSTR-1 section list; GSTR-9 steps; composition, SEZ and export flows.
- Detailed e-payment, cheque and connected-banking sub-pages; TCS payment and returns.
- Actual vs billed quantity; cost centre classes; XML response bodies and tags; TDL in depth.
- Anything visible only by using the product: Gateway layout, cursor order, popups, validations, rounding.

## Conflicts
- The XML/ODBC enable menu path differs between two official pages.
- "145+ banks" (statement import) vs "250+ banks" (auto voucher creation).
- Connected Banking bank lists differ between pages.
- A search summary said 28 voucher types; the fetched page says 24 (28 is the group count).
- Keys are context dependent: Ctrl+L is Optional in vouchers, Save View in reports, Save in templates.

## Closing the gaps
Install TallyPrime (free Educational mode), create a test company, walk each flow, and capture screens and XML exports. That is the only way to confirm field order, defaults, validations and rounding.
