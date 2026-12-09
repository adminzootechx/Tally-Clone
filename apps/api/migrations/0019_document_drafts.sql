create table document_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  company_id uuid not null,
  doc_type text not null check (doc_type = 'voucher'),
  status text not null default 'draft' check (status in ('draft', 'pending', 'posted', 'discarded')),
  body jsonb not null,
  idempotency_key uuid not null,
  created_by_user_id uuid not null,
  approved_by_user_id uuid,
  return_reason text,
  voucher_id uuid,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, idempotency_key),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (org_id, created_by_user_id) references users(org_id, id),
  foreign key (org_id, approved_by_user_id) references users(org_id, id),
  foreign key (company_id, voucher_id) references vouchers(company_id, id),
  check ((status = 'posted') = (voucher_id is not null))
);
create index document_drafts_company_status on document_drafts(company_id, status, updated_at desc);
alter table document_drafts enable row level security;
alter table document_drafts force row level security;
create policy tenant_isolation on document_drafts for all
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
