-- Password recovery by e-mail: single-use links valid for 30 minutes. Only the hash of the token is stored.
create table core.password_reset (
  id           uuid primary key default uuidv7(),
  user_id      uuid        not null references core.user_account (id),
  token_hash   text        not null unique,
  expires_at   timestamptz not null,
  used_at      timestamptz,
  requested_ip text,
  created_at   timestamptz not null default now()
);
create index password_reset_user_idx on core.password_reset (user_id, created_at desc);
grant select, insert, update on core.password_reset to erp_app;
