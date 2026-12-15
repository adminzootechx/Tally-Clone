-- Foreign currency. The books stay in rupees. A ledger may be kept in another currency; its entries also carry the
-- original amount, the rate applied, and the rate's date and source. Those never change after posting.
alter table ledgers add column currency char(3) check (currency ~ '^[A-Z]{3}$' and currency <> 'INR');

alter table ledgers drop constraint ledgers_role_check;
alter table ledgers add constraint ledgers_role_check check (role in ('round_off', 'tds_payable', 'exchange', 'unrealised_exchange'));

-- fx_amount has the entry's sign (Dr +, Cr -). A settlement's rupees are the bill's carried value, so
-- amount is not always fx_amount x fx_rate: the rest of the voucher holds the realised difference.
alter table voucher_entries
  add column fx_currency char(3), add column fx_amount numeric(18,2), add column fx_rate numeric(18,6),
  add column fx_rate_date date, add column fx_rate_source text,
  add constraint voucher_entries_fx_whole check (num_nulls(fx_currency, fx_amount, fx_rate, fx_rate_date, fx_rate_source) in (0, 5)),
  add constraint voucher_entries_fx_valid check (fx_amount is null or (fx_rate > 0 and fx_amount <> 0 and sign(fx_amount) = sign(amount)));
alter table bill_allocations add column fx_amount numeric(18,2);

create function forbid_fx_change() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if (new.fx_currency, new.fx_amount, new.fx_rate, new.fx_rate_date, new.fx_rate_source)
     is distinct from (old.fx_currency, old.fx_amount, old.fx_rate, old.fx_rate_date, old.fx_rate_source) then
    raise exception 'FX_IMMUTABLE' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger voucher_entry_fx_immutable before update on voucher_entries
  for each row execute function forbid_fx_change();

create or replace view bill_rows with (security_invoker = true) as
  select b.company_id, b.party_ledger_id, b.kind, b.bill_name, b.bill_date, b.due_date, b.amount, v.id as voucher_id, v.date as posted_on, b.fx_amount
  from bill_allocations b
    join voucher_entries e on e.id = b.entry_id
    join vouchers v on v.id = e.voucher_id
  where v.status = 'active'
  union all
  select company_id, ledger_id, 'new_ref', bill_name, bill_date, due_date, amount, null, '-infinity'::date, null::numeric(18,2)
  from opening_bills;

-- Rates are only ever added. A correction is a newer row for the same date, and the newest wins.
create table exchange_rates (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  currency char(3) not null check (currency ~ '^[A-Z]{3}$' and currency <> 'INR'),
  rate_date date not null,
  rate numeric(18,6) not null check (rate > 0),
  source text not null,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, created_by_user_id) references users(org_id, id)
);
create index exchange_rates_latest on exchange_rates (company_id, currency, rate_date desc, seq desc);
revoke update, delete on exchange_rates from bahi_app;

-- A revaluation and the reversal posted with it for the next day.
create table fx_revaluations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  date date not null,
  rates jsonb not null,
  voucher_id uuid not null,
  reversal_id uuid not null,
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, voucher_id) references vouchers(company_id, id),
  foreign key (company_id, reversal_id) references vouchers(company_id, id)
);
create index fx_revaluations_date on fx_revaluations (company_id, date);

do $$ declare t text; begin
  foreach t in array array['exchange_rates','fx_revaluations'] loop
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
  'recurring_voucher','fixed_asset','exchange_rate'));
