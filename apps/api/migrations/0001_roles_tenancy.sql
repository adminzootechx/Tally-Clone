do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'bahi_app') then
    create role bahi_app login password 'bahi_app_dev' nobypassrls;
  end if;
end $$;

grant usage on schema public to bahi_app;
alter default privileges in schema public grant select, insert, update, delete on tables to bahi_app;
create extension if not exists pg_trgm;
