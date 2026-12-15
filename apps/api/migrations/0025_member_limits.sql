-- Authority by amount. post_limit: the largest voucher a person may post directly; above it, it goes through approval.
-- approve_limit: the largest draft they may approve. Null is no limit. Owners are never limited.
alter table memberships add column post_limit numeric(18,2) check (post_limit >= 0);
alter table memberships add column approve_limit numeric(18,2) check (approve_limit >= 0);
