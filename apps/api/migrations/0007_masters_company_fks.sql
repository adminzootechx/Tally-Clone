-- Same-company integrity for masters references.
alter table groups add constraint groups_company_id_id_key unique (company_id, id);

alter table groups add constraint groups_company_parent_fkey
  foreign key (company_id, parent_id) references groups(company_id, id);
alter table ledgers add constraint ledgers_company_group_fkey
  foreign key (company_id, group_id) references groups(company_id, id);
alter table voucher_number_seq add constraint voucher_number_seq_company_type_fkey
  foreign key (company_id, voucher_type_id) references voucher_types(company_id, id);
