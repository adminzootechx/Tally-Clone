-- As entered by the user. No list is enforced: sections and payment codes are dated tax data.
alter table invoices add column tds_section text;
alter table invoices add column tds_code text;
-- What was typed, so a correction starts from exactly that. Invoices made before this have none.
alter table invoices add column entered jsonb;
-- The cancelled invoice this one corrects.
alter table invoices add column replaces_voucher_id uuid;
alter table invoices add constraint invoices_replaces_fk
  foreign key (company_id, replaces_voucher_id) references vouchers(company_id, id);
