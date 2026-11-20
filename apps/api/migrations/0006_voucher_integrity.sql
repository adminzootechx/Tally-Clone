-- Same-company integrity for voucher references.
alter table voucher_types add constraint voucher_types_company_id_id_key unique (company_id, id);
alter table voucher_entries add constraint voucher_entries_company_id_id_key unique (company_id, id);

alter table vouchers add constraint vouchers_company_voucher_type_fkey
  foreign key (company_id, voucher_type_id) references voucher_types(company_id, id);
alter table vouchers add constraint vouchers_company_party_ledger_fkey
  foreign key (company_id, party_ledger_id) references ledgers(company_id, id);
alter table bill_allocations add constraint bill_allocations_company_entry_fkey
  foreign key (company_id, entry_id) references voucher_entries(company_id, id) on delete cascade;
