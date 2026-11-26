-- Details a printed invoice needs, and a copy of them kept on each invoice.
alter table companies
  add column address text,
  add column phone text,
  add column email text,
  add column bank_details text,
  add column invoice_terms text;
alter table gst_registrations add column address text;
alter table ledgers add column address text;
-- Written once with the invoice (bahi_app cannot update this table), so later changes to a master leave old invoices alone.
-- Invoices made before this migration have none.
alter table invoices add column print_details jsonb;
