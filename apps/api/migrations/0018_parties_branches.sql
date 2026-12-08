-- Plan 2: parties, branches, tax classes and the GST rate pack.

-- ---------- GST rate pack (shipped data, shared by every customer) ----------
-- Never edited: a change of rate is a new row with a new valid_from, and the old row gets its valid_to.
create table pack_gst_rates (
  code text not null,
  rate numeric(9,6) not null check (rate between 0 and 100),
  cess_rate numeric(9,6) not null default 0 check (cess_rate between 0 and 100),
  valid_from date not null,
  valid_to date,
  source text not null,
  reviewed_by text,
  primary key (code, valid_from),
  check (valid_to is null or valid_to >= valid_from)
);
grant select on pack_gst_rates to bahi_app;
revoke insert, update, delete on pack_gst_rates from bahi_app;

insert into pack_gst_rates (code, rate, valid_from, valid_to, source) values
  ('GST0',    0,     '2017-07-01', null,         'Notification 2/2017-Central Tax (Rate), nil-rated goods'),
  ('GST0_25', 0.25,  '2017-07-01', null,         'Notification 1/2017-Central Tax (Rate), Schedule VI'),
  ('GST3',    3,     '2017-07-01', null,         'Notification 1/2017-Central Tax (Rate), Schedule V'),
  ('GST5',    5,     '2017-07-01', null,         'Notification 1/2017-Central Tax (Rate), Schedule I; kept by 9/2025-CT(Rate)'),
  ('GST12',   12,    '2017-07-01', '2025-09-21', 'Notification 1/2017-Central Tax (Rate), Schedule II; removed by 9/2025-CT(Rate)'),
  ('GST18',   18,    '2017-07-01', null,         'Notification 1/2017-Central Tax (Rate), Schedule III; kept by 9/2025-CT(Rate)'),
  ('GST28',   28,    '2017-07-01', '2025-09-21', 'Notification 1/2017-Central Tax (Rate), Schedule IV; removed by 9/2025-CT(Rate)'),
  ('GST40',   40,    '2025-09-22', null,         'Notification 9/2025-Central Tax (Rate)');

-- ---------- tax classes ----------
create table tax_classes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  name text not null,
  kind text not null default 'goods' check (kind in ('goods','service')),
  hsn_sac text check (hsn_sac ~ '^[0-9]{4,8}$'),
  default_treatment text not null default 'taxable' check (default_treatment in ('taxable','exempt','nil_rated','non_gst')),
  pack_code text,
  -- A company may override the pack; the override is logged and shown beside the pack rate.
  override_rate numeric(9,6) check (override_rate between 0 and 100),
  active boolean not null default true,
  version int not null default 1,
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  check (default_treatment = 'taxable' or (pack_code is null and override_rate is null))
);
create unique index tax_classes_company_name on tax_classes (company_id, lower(name));

alter table items add column tax_class_id uuid;
alter table items add foreign key (company_id, tax_class_id) references tax_classes(company_id, id);

-- ---------- branches ----------
create table branches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  -- Null for an unregistered company. A branch belongs to one GSTIN for life.
  gst_registration_id uuid references gst_registrations(id),
  name text not null,
  address text,
  state_code char(2) not null check (state_code ~ '^[0-9]{2}$'),
  is_default boolean not null default false,
  active boolean not null default true,
  version int not null default 1,
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id)
);
create unique index branches_company_name on branches (company_id, lower(name));
create unique index branches_one_default on branches (company_id) where is_default;

-- ---------- parties ----------
create table parties (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  name text not null,
  kinds text[] not null default '{}'
    check (kinds <@ array['customer','supplier','job_worker','transporter','agent','lender','employee']::text[]),
  pan char(10) check (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  phone text,
  email text,
  msme_status text check (msme_status in ('micro','small','medium')),
  msme_no text check (msme_no ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$'),
  msme_registered_on date,
  credit_days int check (credit_days between 0 and 3650),
  credit_limit numeric(18,2) check (credit_limit >= 0),
  blocked boolean not null default false,
  active boolean not null default true,
  version int not null default 1,
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  check (msme_no is null or msme_status is not null)
);
create unique index parties_company_name on parties (company_id, lower(name));
create index parties_company_pan on parties (company_id, pan) where pan is not null;
create index parties_name_trgm on parties using gin (name gin_trgm_ops);

create table party_registrations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  party_id uuid not null,
  gstin char(15) not null,
  state_code char(2) not null check (state_code ~ '^[0-9]{2}$'),
  reg_type text not null default 'regular' check (reg_type in ('regular','composition','sez','uin','non_resident','tds','tcs')),
  valid_from date,
  valid_to date,
  unique (company_id, gstin),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, party_id) references parties(company_id, id) on delete cascade,
  check (state_code = substr(gstin, 1, 2)),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);

create table party_addresses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  party_id uuid not null,
  kind text not null default 'billing' check (kind in ('billing','shipping')),
  label text,
  address text not null,
  state_code char(2) check (state_code ~ '^[0-9]{2}$'),
  pincode char(6) check (pincode ~ '^[1-9][0-9]{5}$'),
  is_default boolean not null default false,
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, party_id) references parties(company_id, id) on delete cascade
);
create unique index party_addresses_one_default on party_addresses (party_id, kind) where is_default;

alter table ledgers add column party_id uuid;
alter table ledgers add foreign key (company_id, party_id) references parties(company_id, id);
create index ledgers_party on ledgers (party_id) where party_id is not null;

do $$ declare t text; begin
  foreach t in array array['tax_classes','branches','parties','party_registrations','party_addresses'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check check (entity in (
  'voucher','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice',
  'trade_doc','inventory_master','stock_batch','item_price','party','branch','tax_class'));

-- ---------- backfill for companies that already exist ----------
-- Runs as the migrator, which RLS does not restrict.

-- One default branch per company: on its first GSTIN when it has one.
insert into branches (org_id, company_id, gst_registration_id, name, address, state_code, is_default)
select c.org_id, c.id, r.id, 'Head office', r.address, coalesce(r.state_code, c.state_code), true
from companies c
left join lateral (select id, address, state_code from gst_registrations g
                   where g.company_id = c.id and g.active order by g.id limit 1) r on true;

-- The standard tax classes.
insert into tax_classes (org_id, company_id, name, kind, default_treatment, pack_code)
select c.org_id, c.id, t.name, t.kind, t.treatment, t.pack
from companies c cross join (values
  ('GST 0%',    'goods', 'taxable',   'GST0'),
  ('GST 0.25%', 'goods', 'taxable',   'GST0_25'),
  ('GST 3%',    'goods', 'taxable',   'GST3'),
  ('GST 5%',    'goods', 'taxable',   'GST5'),
  ('GST 18%',   'goods', 'taxable',   'GST18'),
  ('GST 40%',   'goods', 'taxable',   'GST40'),
  ('Exempt',    'goods', 'exempt',    null),
  ('Nil rated', 'goods', 'nil_rated', null),
  ('Non-GST',   'goods', 'non_gst',   null)
) as t(name, kind, treatment, pack);

-- A party for each debtor and creditor ledger, carrying its GSTIN, credit terms and address.
with pl as (
  select l.* from ledgers l join groups g on g.id = l.group_id
  where g.behaves_as in ('sundry_debtor','sundry_creditor')
), ins as (
  insert into parties (org_id, company_id, name, kinds, pan, credit_days, credit_limit, active)
  select pl.org_id, pl.company_id, pl.name,
         case g.behaves_as when 'sundry_debtor' then array['customer'] else array['supplier'] end,
         case when pl.gstin is not null and substr(pl.gstin, 3, 10) ~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then substr(pl.gstin, 3, 10) end,
         pl.default_credit_days, pl.credit_limit, pl.active
  from pl join groups g on g.id = pl.group_id
  returning id, company_id, name
)
update ledgers l set party_id = ins.id from ins where ins.company_id = l.company_id and ins.name = l.name;

insert into party_registrations (org_id, company_id, party_id, gstin, state_code)
select distinct on (l.company_id, l.gstin) l.org_id, l.company_id, l.party_id, l.gstin, substr(l.gstin, 1, 2)
from ledgers l where l.party_id is not null and l.gstin is not null
order by l.company_id, l.gstin, l.name;

insert into party_addresses (org_id, company_id, party_id, kind, address, state_code, is_default)
select l.org_id, l.company_id, l.party_id, 'billing', l.address, l.party_state_code, true
from ledgers l where l.party_id is not null and l.address is not null and l.address <> '';
