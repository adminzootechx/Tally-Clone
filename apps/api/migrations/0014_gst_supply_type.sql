-- How a sale is treated: ordinary, to a SEZ or abroad (with IGST paid, or under bond or LUT without it), or a deemed export.
alter table invoices add column supply_type text not null default 'regular'
  check (supply_type in ('regular', 'sez_wp', 'sez_wop', 'export_wp', 'export_wop', 'deemed_export'));
alter table invoices add constraint invoices_supply_sales_only check (supply_type = 'regular' or kind in ('sales', 'credit_note'));
-- SEZ supplies and exports are always inter-state, and carry no tax at all under bond or LUT.
alter table invoices add constraint invoices_zero_rated_tax check (
  (supply_type in ('regular', 'deemed_export') or (inter_state and cgst = 0 and sgst = 0))
  and (supply_type not in ('sez_wop', 'export_wop') or (igst = 0 and cess = 0)));
-- The letter of undertaking or bond of this registration, printed on invoices made without tax.
alter table gst_registrations add column lut_ref text;
