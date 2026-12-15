-- A posted voucher is corrected by a dated reversal: a new voucher of the same type with every entry flipped.
-- The original never changes; the link lives on the reversal. Cancelling a reversal (open period only) frees the original.
alter table vouchers add column reversal_of_id uuid;
alter table vouchers add constraint vouchers_company_reversal_of_fkey
  foreign key (company_id, reversal_of_id) references vouchers(company_id, id);
alter table vouchers add constraint vouchers_reversal_not_self check (reversal_of_id is distinct from id);
create unique index vouchers_one_live_reversal on vouchers (company_id, reversal_of_id)
  where reversal_of_id is not null and status = 'active';

-- 'alter' is Tally's way: alter or cancel inside an open period. 'reverse_only' makes posted entries immutable.
alter table companies add column voucher_correction text not null default 'alter'
  check (voucher_correction in ('alter', 'reverse_only'));
