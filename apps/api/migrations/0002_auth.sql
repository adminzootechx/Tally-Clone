-- The user who signed up is the org owner (orgs is update-revoked, so this lives on users).
alter table users add column is_org_owner boolean not null default false;

-- Sessions of non-active users stop working immediately (create or replace keeps owner and grants).
create or replace function auth_find_session(p_token_hash bytea)
returns table(id uuid, org_id uuid, user_id uuid, expires_at timestamptz)
language sql security definer set search_path = public, pg_temp as
$$ select s.id, s.org_id, s.user_id, s.expires_at from sessions s
   join users u on u.id = s.user_id and u.org_id = s.org_id
   where s.token_hash = p_token_hash and s.expires_at > now() and u.status = 'active' $$;
