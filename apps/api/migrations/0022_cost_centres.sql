-- Cost categories and cost centres (Tally's model). A category is an axis: Department, Project, Destination, Salesperson.
-- A centre sits in one category and may nest under another centre of the same category. Centres hold no balance:
-- an allocation splits a voucher line, and in each category a line uses, the split adds up to the whole line.
create table cost_categories (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id)
);
create unique index cost_categories_company_name on cost_categories (company_id, lower(name));

create table cost_centres (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  category_id uuid not null,
  parent_id uuid,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, id), unique (company_id, id), unique (company_id, category_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, category_id) references cost_categories(company_id, id),
  -- The parent is in the same category.
  foreign key (company_id, category_id, parent_id) references cost_centres(company_id, category_id, id),
  check (parent_id is distinct from id)
);
create unique index cost_centres_category_name on cost_centres (company_id, category_id, lower(name));

-- Written only by PostingService, with the entries. Same sign as the entry (Dr +, Cr -).
create table cost_allocations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  entry_id uuid not null,
  centre_id uuid not null,
  seq smallint not null,
  amount numeric(18,2) not null check (amount <> 0),
  unique (org_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, entry_id) references voucher_entries(company_id, id) on delete cascade,
  foreign key (company_id, centre_id) references cost_centres(company_id, id)
);
create unique index cost_allocations_entry on cost_allocations (entry_id, seq);
create index cost_allocations_centre on cost_allocations (centre_id);

do $$ declare t text; begin
  foreach t in array array['cost_categories','cost_centres','cost_allocations'] loop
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
  'trade_doc','inventory_master','stock_batch','item_price','party','branch','tax_class','cost_category','cost_centre'));
