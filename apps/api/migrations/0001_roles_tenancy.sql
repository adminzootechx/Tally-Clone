do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'bahi_app') then
    -- Passwordless here: migrate() sets the password from BAHI_APP_PASSWORD.
    create role bahi_app login nobypassrls;
  end if;
  -- Owner of the auth security-definer functions. FORCE RLS binds table owners too, so the owner must
  -- explicitly BYPASSRLS (not rely on the migrator being superuser, e.g. on Neon/RDS).
  if not exists (select 1 from pg_roles where rolname = 'bahi_owner') then
    create role bahi_owner nologin bypassrls;
  end if;
end $$;

grant usage on schema public to bahi_app;
alter default privileges in schema public grant select, insert, update, delete on tables to bahi_app;
alter default privileges in schema public revoke execute on functions from public;
grant usage on schema public to bahi_owner;
create extension if not exists pg_trgm;

create extension if not exists citext;

create table orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'active',
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  name text not null,
  email citext not null unique,
  password_hash text not null,
  status text not null default 'active',
  preferences jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  user_id uuid not null,
  token_hash bytea not null unique,
  expires_at timestamptz not null
  ,foreign key (org_id, user_id) references users(org_id, id)
);

create table companies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  name text not null,
  pan text,
  tan text,
  fy_start_month smallint not null default 4,
  books_from date,
  locked_until date,
  credit_limit_mode text not null default 'warn' check (credit_limit_mode in ('warn','block')),
  state_code char(2),
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  user_id uuid not null,
  company_id uuid not null,
  role text not null check (role in ('owner','admin','accountant','data_entry','viewer','auditor')),
  gst_registration_ids uuid[],
  voucher_type_ids uuid[],
  unique (user_id, company_id),
  foreign key (org_id, user_id) references users(org_id, id),
  foreign key (org_id, company_id) references companies(org_id, id)
);

create table gst_registrations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  gstin char(15) not null unique,
  state_code char(2) not null,
  state_name text not null,
  reg_type text not null,
  label text,
  active boolean not null default true,
  foreign key (org_id, company_id) references companies(org_id, id)
);

alter table orgs enable row level security;
alter table orgs force row level security;
create policy tenant_isolation on orgs for all
  using (id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.org_id', true), '')::uuid);

do $$
declare t text;
begin
  foreach t in array array['users','sessions','companies','memberships','gst_registrations'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

-- Pre-auth lookups: the org is unknown, so these bypass RLS as bahi_owner (BYPASSRLS).
create function auth_find_user(p_email citext)
returns table(id uuid, org_id uuid, password_hash text, status text)
language sql security definer set search_path = public, pg_temp as
$$ select u.id, u.org_id, u.password_hash, u.status from users u where u.email = p_email $$;

create function auth_find_session(p_token_hash bytea)
returns table(id uuid, org_id uuid, user_id uuid, expires_at timestamptz)
language sql security definer set search_path = public, pg_temp as
$$ select s.id, s.org_id, s.user_id, s.expires_at from sessions s
   where s.token_hash = p_token_hash and s.expires_at > now() $$;

create function auth_create_org(p_name text) returns uuid
language sql security definer set search_path = public, pg_temp as
$$ insert into orgs(name) values (p_name) returning id $$;

revoke all on function auth_find_user(citext), auth_find_session(bytea), auth_create_org(text) from public;
grant execute on function auth_find_user(citext), auth_find_session(bytea), auth_create_org(text) to bahi_app;

alter function auth_find_user(citext) owner to bahi_owner;
alter function auth_find_session(bytea) owner to bahi_owner;
alter function auth_create_org(text) owner to bahi_owner;
grant select on orgs, users, sessions to bahi_owner;
grant insert on orgs to bahi_owner;
revoke update, delete on orgs from bahi_app;
