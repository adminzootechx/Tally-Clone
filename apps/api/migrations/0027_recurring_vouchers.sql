-- Recurring entries (rent, salaries, software, fees): a voucher template and a schedule. Nothing posts by itself:
-- what is due shows as a reminder, and a person posts it through the usual path (limits, locks and checks apply).
create table recurring_vouchers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  name text not null check (length(name) between 1 and 200),
  frequency text not null check (frequency in ('weekly', 'monthly', 'quarterly', 'yearly')),
  day smallint not null check (day between 1 and 31),
  start_date date not null,
  end_date date check (end_date is null or end_date >= start_date),
  next_date date,
  body jsonb not null,
  active boolean not null default true,
  last_voucher_id uuid,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  version int not null default 1,
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, last_voucher_id) references vouchers(company_id, id),
  foreign key (org_id, created_by_user_id) references users(org_id, id)
);
create unique index recurring_vouchers_name on recurring_vouchers (company_id, lower(name));
create index recurring_vouchers_due on recurring_vouchers (company_id, next_date) where active;

alter table recurring_vouchers enable row level security;
alter table recurring_vouchers force row level security;
create policy tenant_isolation on recurring_vouchers for all
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check check (entity in (
  'voucher','voucher_draft','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice',
  'trade_doc','inventory_master','stock_batch','item_price','party','branch','tax_class','cost_category','cost_centre','attachment',
  'recurring_voucher'));
