-- Fixed asset register. Buying an asset is an ordinary voucher to its asset ledger; the register holds what the books
-- don't: tag, location, custodian, life and method. Depreciation runs post one journal and record each asset's share.
create table fixed_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  name text not null check (length(name) between 1 and 200),
  tag text,
  asset_ledger_id uuid not null,
  depreciation_ledger_id uuid not null,
  purchase_date date not null,
  cost numeric(18,2) not null check (cost > 0),
  salvage numeric(18,2) not null default 0 check (salvage >= 0 and salvage <= cost),
  method text not null check (method in ('slm', 'wdv')),
  life_months int check (life_months between 1 and 1200),
  rate_pct numeric(5,2) check (rate_pct > 0 and rate_pct <= 100),
  check ((method = 'slm' and life_months is not null) or (method = 'wdv' and rate_pct is not null)),
  location text, custodian text,
  status text not null default 'active' check (status in ('active', 'disposed')),
  disposed_on date check (disposed_on is null or disposed_on >= purchase_date),
  check ((status = 'disposed') = (disposed_on is not null)),
  depreciated_to date,
  created_at timestamptz not null default now(),
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, asset_ledger_id) references ledgers(company_id, id),
  foreign key (company_id, depreciation_ledger_id) references ledgers(company_id, id)
);
create unique index fixed_assets_tag on fixed_assets (company_id, lower(tag)) where tag is not null;

create table depreciation_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  up_to date not null,
  voucher_id uuid not null,
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, voucher_id) references vouchers(company_id, id)
);
create unique index depreciation_runs_voucher on depreciation_runs (voucher_id);

create table depreciation_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  run_id uuid not null,
  asset_id uuid not null,
  from_date date not null,
  to_date date not null check (to_date >= from_date),
  amount numeric(18,2) not null check (amount > 0),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, run_id) references depreciation_runs(company_id, id),
  foreign key (company_id, asset_id) references fixed_assets(company_id, id)
);
create index depreciation_lines_asset on depreciation_lines (asset_id, to_date);

do $$ declare t text; begin
  foreach t in array array['fixed_assets','depreciation_runs','depreciation_lines'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check check (entity in (
  'voucher','voucher_draft','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice',
  'trade_doc','inventory_master','stock_batch','item_price','party','branch','tax_class','cost_category','cost_centre','attachment',
  'recurring_voucher','fixed_asset'));
