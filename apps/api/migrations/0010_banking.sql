-- Bank statements and their matches to book entries. A matched entry's bank_date is the statement line's date.
create table bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  ledger_id uuid not null,
  txn_date date not null,
  description text,
  ref text,
  amount numeric(18,2) not null check (amount <> 0), -- money into the account +, out -
  balance numeric(18,2),
  line_key bytea not null,
  imported_by uuid,
  imported_at timestamptz not null default now(),
  unique (ledger_id, line_key),
  unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, ledger_id) references ledgers(company_id, id),
  foreign key (org_id, imported_by) references users(org_id, id)
);
create index bank_statement_lines_ledger_date on bank_statement_lines (ledger_id, txn_date, seq);

create table bank_matches (
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  line_id uuid not null,
  entry_id uuid not null unique,
  primary key (line_id, entry_id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, line_id) references bank_statement_lines(company_id, id) on delete cascade,
  -- No cascade: a reconciled voucher can't be changed until the match is undone.
  foreign key (company_id, entry_id) references voucher_entries(company_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['bank_statement_lines','bank_matches'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
revoke update on bank_statement_lines from bahi_app;

alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check
  check (entity in ('voucher','ledger','group','company','membership','item','gst_registration','stock_doc','bank'));
