-- Bills still unpaid when the books began. They break up a party ledger's opening balance; the rest stays on account.
create table opening_bills (
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  ledger_id uuid not null,
  line_no int not null,
  bill_name text not null,
  bill_date date not null,
  due_date date,
  amount numeric(18,2) not null check (amount <> 0), -- Dr +, Cr -
  primary key (ledger_id, line_no),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, ledger_id) references ledgers(company_id, id)
);
create unique index opening_bills_name on opening_bills (ledger_id, lower(bill_name));
create index opening_bills_party on opening_bills (company_id, ledger_id, bill_name);

alter table opening_bills enable row level security;
alter table opening_bills force row level security;
create policy tenant_isolation on opening_bills for all
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Every bill reference that counts: opening bills, and allocations of active vouchers.
-- security_invoker keeps row-level security in force for whoever reads it.
create view bill_rows with (security_invoker = true) as
  select b.company_id, b.party_ledger_id, b.kind, b.bill_name, b.bill_date, b.due_date, b.amount, v.id as voucher_id, v.date as posted_on
  from bill_allocations b
    join voucher_entries e on e.id = b.entry_id
    join vouchers v on v.id = e.voucher_id
  where v.status = 'active'
  union all
  select company_id, ledger_id, 'new_ref', bill_name, bill_date, due_date, amount, null, '-infinity'::date
  from opening_bills;
grant select on bill_rows to bahi_app;
