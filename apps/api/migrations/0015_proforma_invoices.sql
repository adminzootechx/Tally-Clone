-- Non-posting proforma invoices (quotes / payment requests) and their link to converted sales invoices.
create table proforma_number_seq (
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  fy text not null,
  next_no int not null default 1,
  primary key (company_id, fy),
  foreign key (org_id, company_id) references companies(org_id, id)
);

create table proforma_invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  number text not null,
  fy text not null,
  date date not null,
  valid_until date,
  due_date date,
  status text not null default 'open' check (status in ('open','converted','cancelled')),
  party_ledger_id uuid not null,
  gst_registration_id uuid,
  supplier_state char(2),
  place_of_supply char(2),
  inter_state boolean not null,
  reverse_charge boolean not null,
  supply_type text not null default 'regular'
    check (supply_type in ('regular', 'sez_wp', 'sez_wop', 'export_wp', 'export_wop', 'deemed_export')),
  party_gstin char(15),
  round_to_rupee boolean not null default true,
  narration text,
  taxable numeric(18,2) not null,
  cgst numeric(18,2) not null,
  sgst numeric(18,2) not null,
  igst numeric(18,2) not null,
  cess numeric(18,2) not null,
  round_off numeric(18,2) not null,
  total numeric(18,2) not null,
  print_details jsonb,
  entered jsonb,
  converted_voucher_id uuid,
  converted_at timestamptz,
  idempotency_key uuid,
  created_by_user_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1,
  check (cgst = sgst),
  check (igst = 0 or cgst = 0),
  check (total = taxable + round_off + case when reverse_charge then 0 else cgst + sgst + igst + cess end),
  check (
    (supply_type in ('regular', 'deemed_export') or (inter_state and cgst = 0 and sgst = 0))
    and (supply_type not in ('sez_wop', 'export_wop') or (igst = 0 and cess = 0))
  ),
  check ((status = 'converted') = (converted_voucher_id is not null)),
  unique (company_id, id),
  unique (company_id, fy, number),
  unique (company_id, idempotency_key),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, party_ledger_id) references ledgers(company_id, id),
  foreign key (company_id, gst_registration_id) references gst_registrations(company_id, id),
  foreign key (company_id, converted_voucher_id) references vouchers(company_id, id),
  foreign key (org_id, created_by_user_id) references users(org_id, id)
);
create index proforma_invoices_company_date on proforma_invoices (company_id, date desc, created_at desc);
create index proforma_invoices_converted on proforma_invoices (company_id, converted_voucher_id) where converted_voucher_id is not null;

create table proforma_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  proforma_id uuid not null,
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
  check (cgst = sgst),
  check (igst = 0 or cgst = 0),
  unique (proforma_id, line_no),
  foreign key (company_id, proforma_id) references proforma_invoices(company_id, id) on delete cascade,
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, item_id) references items(company_id, id),
  foreign key (company_id, ledger_id) references ledgers(company_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['proforma_number_seq','proforma_invoices','proforma_invoice_lines'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check
  check (entity in ('voucher','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice'));
