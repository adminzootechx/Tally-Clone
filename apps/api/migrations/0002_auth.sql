-- The user who signed up is the org owner (orgs is update-revoked, so this lives on users).
alter table users add column is_org_owner boolean not null default false;
