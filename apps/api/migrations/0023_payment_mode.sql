-- How money moved on a cash or bank line. The reference (cheque number, UTR, UPI or gateway id) stays in instrument_no.
alter table voucher_entries add column payment_mode text
  check (payment_mode in ('cash','cheque','dd','upi','neft','rtgs','imps','bank_transfer','card','gateway'));
