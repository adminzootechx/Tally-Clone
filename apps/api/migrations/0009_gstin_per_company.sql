-- A GSTIN may appear once in a company. Across customers it must not collide: one customer could otherwise block another.
alter table gst_registrations drop constraint gst_registrations_gstin_key;
alter table gst_registrations add constraint gst_registrations_company_gstin_key unique (company_id, gstin);
