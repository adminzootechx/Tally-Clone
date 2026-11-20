-- Same-company integrity: children also reference parents by (company_id, id).
alter table ledgers add constraint ledgers_company_id_id_key unique (company_id, id);

create table vouchers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  voucher_type_id uuid not null,
  number text not null,
  fy text not null,
  date date not null,
  narration text,
  party_ledger_id uuid,
  gst_registration_id uuid,
  place_of_supply char(2),
  mode text not null default 'accounting' check (mode in ('accounting','invoice')),
  status text not null default 'active' check (status in ('active','cancelled')),
  source text not null default 'ui' check (source in ('ui','api')),
  source_app_id uuid, -- no FK yet: api_apps arrives in a later plan
  external_ref text,
  idempotency_key uuid,
  created_by_user_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1,
  unique (org_id, id),
  unique (company_id, id),
  unique (company_id, voucher_type_id, fy, number),
  unique (company_id, idempotency_key),
  unique (company_id, source_app_id, external_ref),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, voucher_type_id) references voucher_types(org_id, id),
  foreign key (org_id, party_ledger_id) references ledgers(org_id, id),
  foreign key (org_id, created_by_user_id) references users(org_id, id)
);
create index vouchers_company_date on vouchers (company_id, date);
create index vouchers_company_created on vouchers (company_id, created_at desc);

create table voucher_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  voucher_id uuid not null,
  line_no int not null,
  ledger_id uuid not null,
  amount numeric(18,2) not null check (amount <> 0), -- Dr +, Cr -
  line_narration text,
  bank_date date,
  instrument_no text,
  instrument_date date,
  unique (org_id, id),
  foreign key (org_id, voucher_id) references vouchers(org_id, id) on delete cascade,
  foreign key (company_id, voucher_id) references vouchers(company_id, id) on delete cascade,
  foreign key (company_id, ledger_id) references ledgers(company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, ledger_id) references ledgers(org_id, id)
);
create index voucher_entries_company_ledger on voucher_entries (company_id, ledger_id);
create index voucher_entries_voucher on voucher_entries (voucher_id);

create table bill_allocations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  entry_id uuid not null,
  party_ledger_id uuid not null,
  kind text not null check (kind in ('new_ref','agst_ref','advance','on_account')),
  bill_name text not null,
  bill_date date not null,
  due_date date,
  amount numeric(18,2) not null,
  foreign key (org_id, entry_id) references voucher_entries(org_id, id) on delete cascade,
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, party_ledger_id) references ledgers(org_id, id),
  foreign key (company_id, party_ledger_id) references ledgers(company_id, id)
);
create index bill_allocations_party_bill on bill_allocations (company_id, party_ledger_id, bill_name);

create table voucher_number_seq (
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  voucher_type_id uuid not null,
  fy text not null,
  next_no int not null default 1,
  primary key (company_id, voucher_type_id, fy),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, voucher_type_id) references voucher_types(org_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['vouchers','voucher_entries','bill_allocations','voucher_number_seq'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

-- Checked at commit (deferred): a voucher must have >= 2 entries summing to zero.
create function check_voucher_balanced() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
declare ids uuid[]; vid uuid; total numeric; cnt int;
begin
  -- Without org context RLS would hide the voucher and silently skip the check.
  if nullif(current_setting('app.org_id', true), '') is null then
    raise exception 'NO_ORG_CONTEXT' using errcode = 'P0001';
  end if;
  if tg_table_name = 'vouchers' then ids := array[new.id, old.id];
  else ids := array[new.voucher_id, old.voucher_id]; end if;
  for vid in select distinct x from unnest(ids) as x where x is not null loop
    continue when not exists (select 1 from vouchers where id = vid);
    select coalesce(sum(amount), 0), count(*) into total, cnt from voucher_entries where voucher_id = vid;
    if cnt < 2 then raise exception 'TOO_FEW_LINES' using errcode = 'P0001'; end if;
    if total <> 0 then
      raise exception 'UNBALANCED:%', to_char(abs(total), 'FM9999999999999999999990.00') using errcode = 'P0001';
    end if;
  end loop;
  return null;
end $$;

create function forbid_entry_reparent() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if new.voucher_id is distinct from old.voucher_id or new.company_id is distinct from old.company_id
     or new.org_id is distinct from old.org_id then
    raise exception 'ENTRY_VOUCHER_IMMUTABLE' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger voucher_entry_immutable before update on voucher_entries
  for each row execute function forbid_entry_reparent();

create constraint trigger voucher_balanced after insert or update or delete on voucher_entries
  deferrable initially deferred for each row execute function check_voucher_balanced();
create constraint trigger voucher_has_entries after insert or update on vouchers
  deferrable initially deferred for each row execute function check_voucher_balanced();
