create table trade_docs (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id), company_id uuid not null,
 kind text not null check (kind in ('sales_order','purchase_order','delivery_note','receipt_note')),
 number text not null, fy text not null, date date not null, expected_date date,
 status text not null default 'open' check (status in ('open','closed','cancelled')),
 party_ledger_id uuid not null, entered jsonb not null, total numeric(18,2) not null,
 stock_doc_id uuid, idempotency_key uuid not null, created_by_user_id uuid not null,
 created_at timestamptz not null default now(), version int not null default 1,
 unique(company_id,id), unique(company_id,kind,fy,number), unique(company_id,idempotency_key),
 foreign key(org_id,company_id) references companies(org_id,id),
 foreign key(company_id,party_ledger_id) references ledgers(company_id,id),
 foreign key(company_id,stock_doc_id) references stock_docs(company_id,id),
 foreign key(org_id,created_by_user_id) references users(org_id,id)
);
create table trade_lines (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id), company_id uuid not null,
 doc_id uuid not null, line_no int not null, item_id uuid not null, qty numeric(18,6) not null check(qty > 0),
 source_line_id uuid, entered jsonb not null,
 unique(company_id,id), unique(doc_id,line_no),
 foreign key(org_id,company_id) references companies(org_id,id),
 foreign key(company_id,doc_id) references trade_docs(company_id,id),
 foreign key(company_id,item_id) references items(company_id,id),
 foreign key(company_id,source_line_id) references trade_lines(company_id,id)
);
create table trade_invoice_links (
 org_id uuid not null references orgs(id), company_id uuid not null, voucher_id uuid not null,
 line_no int not null, trade_line_id uuid not null, qty numeric(18,6) not null check(qty > 0),
 primary key(voucher_id,line_no),
 foreign key(org_id,company_id) references companies(org_id,id),
 foreign key(company_id,voucher_id) references vouchers(company_id,id),
 foreign key(company_id,trade_line_id) references trade_lines(company_id,id)
);
create index trade_lines_source on trade_lines(company_id,source_line_id);
create index trade_invoice_source on trade_invoice_links(company_id,trade_line_id);
alter table stock_docs drop constraint stock_docs_kind_check;
alter table stock_docs add constraint stock_docs_kind_check check(kind in ('journal','landed_cost','delivery_note','receipt_note'));
do $$ declare t text; begin
 foreach t in array array['trade_docs','trade_lines','trade_invoice_links'] loop
 execute format('alter table %I enable row level security',t);
 execute format('alter table %I force row level security',t);
 execute format($p$create policy tenant_isolation on %I for all using (org_id = nullif(current_setting('app.org_id',true),'')::uuid) with check (org_id = nullif(current_setting('app.org_id',true),'')::uuid)$p$,t);
 end loop;
end $$;
revoke update, delete on trade_lines, trade_invoice_links from bahi_app;
alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check check(entity in ('voucher','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice','trade_doc'));
