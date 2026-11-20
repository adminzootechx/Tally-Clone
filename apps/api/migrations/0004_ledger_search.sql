create index ledgers_name_trgm on ledgers using gin (name gin_trgm_ops);
create index ledgers_alias_trgm on ledgers using gin (alias gin_trgm_ops);
