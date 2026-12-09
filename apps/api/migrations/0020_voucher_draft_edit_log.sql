alter table edit_log drop constraint edit_log_entity_check;
alter table edit_log add constraint edit_log_entity_check check (entity in (
  'voucher','voucher_draft','ledger','group','company','membership','item','gst_registration','stock_doc','bank','proforma_invoice',
  'trade_doc','inventory_master','stock_batch','item_price','party','branch','tax_class'));
