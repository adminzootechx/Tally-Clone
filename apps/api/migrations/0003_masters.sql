create table groups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  name text not null,
  parent_id uuid,
  nature text not null check (nature in ('asset','liability','income','expense')),
  affects_gross_profit boolean not null default false,
  behaves_as text check (behaves_as in ('bank','cash','sundry_debtor','sundry_creditor','duties_taxes')),
  is_system boolean not null default false,
  unique (org_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, parent_id) references groups(org_id, id)
);
create unique index groups_company_name on groups (company_id, lower(name));

create table ledgers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  group_id uuid not null,
  name text not null,
  alias text,
  code text,
  opening_amount numeric(18,2) not null default 0,
  billwise boolean not null default false,
  default_credit_days int,
  credit_limit numeric(18,2),
  cost_centre_applicable boolean not null default false,
  gstin char(15),
  party_state_code char(2),
  bank_account_no_last4 char(4),
  reconciled_upto date,
  active boolean not null default true,
  is_system boolean not null default false,
  unique (org_id, id),
  unique (company_id, code),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, group_id) references groups(org_id, id)
);
create unique index ledgers_company_name on ledgers (company_id, lower(name));

create table voucher_types (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  base_type text not null check (base_type in ('contra','payment','receipt','journal','sales','purchase','credit_note','debit_note')),
  name text not null,
  prefix text not null,
  numbering text not null default 'auto' check (numbering in ('auto','manual')),
  source_app_id uuid,
  gst_registration_id uuid,
  unique (org_id, id),
  foreign key (org_id, company_id) references companies(org_id, id)
);

create table edit_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  entity text not null check (entity in ('voucher','ledger','group','company','membership')),
  entity_id uuid not null,
  action text not null check (action in ('create','alter','cancel','delete')),
  before jsonb,
  after jsonb,
  actor_user_id uuid,
  actor_app_id uuid,
  ip text,
  at timestamptz not null default now(),
  foreign key (org_id, company_id) references companies(org_id, id)
);
create index edit_log_company_at on edit_log (company_id, at desc);

do $$
declare t text;
begin
  foreach t in array array['groups','ledgers','voucher_types','edit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

revoke update, delete on edit_log from bahi_app;
