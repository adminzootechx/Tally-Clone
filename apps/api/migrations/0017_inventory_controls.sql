create table inventory_masters (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id), company_id uuid not null,
 kind text not null check(kind in ('warehouse','group','unit','price_list')), name text not null,
 active boolean not null default true, unique(company_id,id), unique(company_id,kind,name),
 foreign key(org_id,company_id) references companies(org_id,id)
);
create table stock_batches (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id), company_id uuid not null,
 item_id uuid not null, name text not null, manufactured_on date, expires_on date,
 unique(company_id,id), unique(company_id,item_id,id), unique(company_id,item_id,name),
 check(expires_on is null or manufactured_on is null or expires_on>=manufactured_on),
 foreign key(org_id,company_id) references companies(org_id,id),
 foreign key(company_id,item_id) references items(company_id,id)
);
create table item_inventory_settings (
 org_id uuid not null references orgs(id), company_id uuid not null, item_id uuid not null,
 group_id uuid, unit_id uuid, alternate_unit_id uuid, alternate_factor numeric(18,6) not null default 1 check(alternate_factor>0),
 reorder_qty numeric(18,6) not null default 0 check(reorder_qty>=0),
 primary key(company_id,item_id),
 foreign key(org_id,company_id) references companies(org_id,id),
 foreign key(company_id,item_id) references items(company_id,id),
 foreign key(company_id,group_id) references inventory_masters(company_id,id),
 foreign key(company_id,unit_id) references inventory_masters(company_id,id),
 foreign key(company_id,alternate_unit_id) references inventory_masters(company_id,id)
);
create table item_prices (
 id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id), company_id uuid not null,
 price_list_id uuid not null, item_id uuid not null, valid_from date not null, valid_until date,
 min_qty numeric(18,6) not null default 0 check(min_qty>=0), rate numeric(18,6) not null check(rate>=0),
 unique(company_id,id), unique(company_id,price_list_id,item_id,valid_from,min_qty),
 check(valid_until is null or valid_until>=valid_from),
 foreign key(org_id,company_id) references companies(org_id,id),
 foreign key(company_id,item_id) references items(company_id,id),
 foreign key(company_id,price_list_id) references inventory_masters(company_id,id)
);
alter table stock_moves add column warehouse_id uuid;
alter table stock_moves add column batch_id uuid;
alter table stock_moves add foreign key(company_id,warehouse_id) references inventory_masters(company_id,id);
alter table stock_moves add foreign key(company_id,item_id,batch_id) references stock_batches(company_id,item_id,id);
alter table stock_docs drop constraint stock_docs_kind_check;
alter table stock_docs add constraint stock_docs_kind_check check(kind in ('journal','landed_cost','delivery_note','receipt_note','transfer','physical_stock'));
do $$ declare t text; begin
 foreach t in array array['inventory_masters','stock_batches','item_inventory_settings','item_prices'] loop
 execute format('alter table %I enable row level security',t);
 execute format('alter table %I force row level security',t);
 execute format($p$create policy tenant_isolation on %I for all using (org_id = nullif(current_setting('app.org_id',true),'')::uuid) with check (org_id = nullif(current_setting('app.org_id',true),'')::uuid)$p$,t);
 end loop;
end $$;
alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check check(entity in ('voucher','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice','trade_doc','inventory_master','stock_batch','item_price'));
