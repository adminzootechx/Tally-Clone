-- Bank statements by email. Each bank account gets a private address (the mailbox's address plus a token); customers
-- forward their bank's emails to it and a daily job imports what it can read. Nothing is ever posted from an email.
create table bank_feeds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  ledger_id uuid not null unique,
  token text not null unique check (token ~ '^[a-z0-9]{24}$'),
  senders text[] not null check (cardinality(senders) between 1 and 20), -- addresses, or domains like hdfcbank.net
  file_password text, -- encrypted by the API (AES-256-GCM); never returned
  created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, ledger_id) references ledgers(company_id, id)
);

create table bank_mails (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id),
  company_id uuid not null,
  feed_id uuid not null,
  message_id text not null,
  sender text not null,
  subject text not null,
  received_at timestamptz not null,
  outcome text not null check (outcome in ('imported', 'attention')),
  detail text not null,
  added int not null default 0,
  dismissed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (feed_id, message_id),
  foreign key (org_id, company_id) references companies(org_id, id),
  foreign key (company_id, feed_id) references bank_feeds(company_id, id) on delete cascade
);
create index bank_mails_feed on bank_mails (feed_id, received_at desc);

do $$ declare t text; begin
  foreach t in array array['bank_feeds','bank_mails'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant_isolation on %I for all
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;

-- The job knows only the address an email came to. This finds whose it is, and nothing else.
create function bank_feed_owner(p_token text) returns table(feed_id uuid, org_id uuid, company_id uuid)
language sql stable security definer set search_path = public, pg_temp as
$$ select f.id, f.org_id, f.company_id from bank_feeds f where f.token = p_token $$;
revoke all on function bank_feed_owner(text) from public;
grant execute on function bank_feed_owner(text) to bahi_app;
grant select on bank_feeds to bahi_owner;
alter function bank_feed_owner(text) owner to bahi_owner;
