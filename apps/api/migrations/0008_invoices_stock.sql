-- Items, GST invoices and the stock ledger.
alter table groups drop constraint groups_behaves_as_check;
alter table groups add constraint groups_behaves_as_check
  check (behaves_as in ('bank','cash','sundry_debtor','sundry_creditor','duties_taxes','stock'));
update groups set behaves_as = 'stock' where is_system and name = 'Stock-in-Hand';

-- Ledgers the engine posts to by itself; found by role, so they may be renamed.
alter table ledgers add column role text check (role in ('round_off','tds_payable'));
create unique index ledgers_company_role on ledgers (company_id, role) where role is not null;
update ledgers set role = 'round_off' where name = 'Round Off';
insert into ledgers (org_id, company_id, group_id, name, role)
  select g.org_id, g.company_id, g.id, 'TDS Payable', 'tds_payable' from groups g
  where g.is_system and g.behaves_as = 'duties_taxes'
    and not exists (select 1 from ledgers l where l.company_id = g.company_id and lower(l.name) = 'tds payable');

alter table gst_registrations add constraint gst_registrations_company_id_id_key unique (company_id, id);

create table gst_tax_ledgers (
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  gst_registration_id uuid not null,
  kind text not null check (kind in ('output','input','rcm')),
  head text not null check (head in ('igst','cgst','sgst','cess')),
  ledger_id uuid not null,
  primary key (gst_registration_id, kind, head),
  unique (ledger_id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, gst_registration_id) references gst_registrations(company_id, id),
  foreign key (company_id, ledger_id) references ledgers(company_id, id)
);

create table items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  code text,
  name text not null,
  kind text not null default 'goods' check (kind in ('goods','service')),
  unit text not null,
  hsn text,
  gst_rate numeric(9,6) not null default 0 check (gst_rate between 0 and 100),
  cess_rate numeric(9,6) not null default 0 check (cess_rate between 0 and 100),
  valuation text not null default 'average' check (valuation in ('average','fifo')),
  opening_qty numeric(18,6) not null default 0 check (opening_qty >= 0),
  opening_value numeric(18,2) not null default 0 check (opening_value >= 0),
  active boolean not null default true,
  check (kind = 'goods' or (opening_qty = 0 and opening_value = 0)),
  check (opening_qty > 0 or opening_value = 0),
  unique (company_id, id),
  unique (company_id, code),
  foreign key (org_id, company_id) references companies(org_id, id)
);
create unique index items_company_name on items (company_id, lower(name));

create table invoices (
  voucher_id uuid primary key,
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  kind text not null check (kind in ('sales','purchase','credit_note','debit_note')),
  gst_registration_id uuid,
  supplier_state char(2),
  place_of_supply char(2),
  inter_state boolean not null,
  reverse_charge boolean not null,
  party_gstin char(15),
  supplier_invoice_no text,
  supplier_invoice_date date,
  bill_name text not null,
  against_voucher_id uuid,
  taxable numeric(18,2) not null,
  cgst numeric(18,2) not null,
  sgst numeric(18,2) not null,
  igst numeric(18,2) not null,
  cess numeric(18,2) not null,
  round_off numeric(18,2) not null,
  total numeric(18,2) not null,
  tds_rate numeric(9,6),
  tds_amount numeric(18,2) not null default 0,
  check (cgst = sgst),
  check (igst = 0 or cgst = 0),
  -- The printed total always equals its parts.
  check (total = taxable + round_off + case when reverse_charge then 0 else cgst + sgst + igst + cess end),
  unique (company_id, voucher_id),
  foreign key (company_id, voucher_id) references vouchers(company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, gst_registration_id) references gst_registrations(company_id, id),
  foreign key (company_id, against_voucher_id) references vouchers(company_id, id)
);

create table invoice_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  voucher_id uuid not null,
  line_no int not null,
  item_id uuid,
  ledger_id uuid not null,
  description text,
  hsn text,
  qty numeric(18,6),
  unit text,
  rate numeric(18,6),
  gross numeric(18,2) not null,
  discount numeric(18,2) not null,
  taxable numeric(18,2) not null,
  gst_rate numeric(9,6) not null,
  cess_rate numeric(9,6) not null,
  cgst numeric(18,2) not null,
  sgst numeric(18,2) not null,
  igst numeric(18,2) not null,
  cess numeric(18,2) not null,
  itc_eligible boolean not null default true,
  check (cgst = sgst),
  check (igst = 0 or cgst = 0),
  unique (voucher_id, line_no),
  foreign key (company_id, voucher_id) references invoices(company_id, voucher_id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, item_id) references items(company_id, id),
  foreign key (company_id, ledger_id) references ledgers(company_id, id)
);

create table stock_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  kind text not null check (kind in ('journal','landed_cost')),
  number text not null,
  fy text not null,
  date date not null,
  narration text,
  add_cost numeric(18,2) not null default 0 check (add_cost >= 0),
  against_voucher_id uuid,
  status text not null default 'active' check (status in ('active','cancelled')),
  idempotency_key uuid,
  created_by_user_id uuid,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, kind, fy, number),
  unique (company_id, idempotency_key),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, against_voucher_id) references vouchers(company_id, id),
  foreign key (org_id, created_by_user_id) references users(org_id, id)
);

-- Append-only: a cancelled document stays, and valuation skips it.
create table stock_moves (
  seq bigint generated always as identity primary key,
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  voucher_id uuid,
  stock_doc_id uuid,
  date date not null,
  item_id uuid not null,
  kind text not null check (kind in ('in','out','return','cost','consume','produce')),
  qty numeric(18,6) not null check (qty > 0),
  value numeric(18,2) check (value >= 0),
  share numeric(18,6),
  of_voucher_id uuid,
  check ((voucher_id is null) <> (stock_doc_id is null)),
  check ((kind in ('in','cost')) = (value is not null)),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, voucher_id) references vouchers(company_id, id),
  foreign key (company_id, stock_doc_id) references stock_docs(company_id, id),
  foreign key (company_id, item_id) references items(company_id, id)
);
create index stock_moves_company_date on stock_moves (company_id, date, seq);

do $$
declare t text;
begin
  foreach t in array array['gst_tax_ledgers','items','invoices','invoice_lines','stock_docs','stock_moves'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

revoke update, delete on invoices, invoice_lines, stock_moves from bahi_app;

alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check
  check (entity in ('voucher','ledger','group','company','membership','item','gst_registration','stock_doc'));
