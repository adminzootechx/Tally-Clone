-- Files kept with a document: supplier bills, payment proof, quotations, receipts. Content is stored once per company
-- by its SHA-256; the attachment row says which document it belongs to. Removal hides the row and is in the edit log.
create table attachment_blobs (
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  sha256 char(64) not null,
  data bytea not null,
  primary key (company_id, sha256),
  foreign key (org_id, company_id) references companies(org_id, id)
);

create table attachments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  entity text not null check (entity in ('voucher', 'voucher_draft')),
  entity_id uuid not null,
  name text not null check (length(name) between 1 and 200),
  content_type text not null,
  size int not null check (size > 0),
  sha256 char(64) not null,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (org_id, id), unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, sha256) references attachment_blobs(company_id, sha256),
  foreign key (org_id, created_by_user_id) references users(org_id, id)
);
create index attachments_entity on attachments (company_id, entity, entity_id) where removed_at is null;

do $$ declare t text; begin
  foreach t in array array['attachment_blobs','attachments'] loop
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
  'trade_doc','inventory_master','stock_batch','item_price','party','branch','tax_class','cost_category','cost_centre','attachment'));
