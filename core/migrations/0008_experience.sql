-- Phase 10a: per-user preferences (theme, home layout, saved table views, dismissed checklist) and the backup log.

-- Preferences belong to a user; company_id is set for keys that depend on the company (home layout, table views).
-- Accessed only by the API on behalf of the signed-in user (filtered by user id in code, like password_reset).
create table core.user_preference (
  id          uuid primary key default uuidv7(),
  user_id     uuid        not null references core.user_account (id),
  company_id  uuid        references core.company (id),
  key         text        not null check (key ~ '^[a-z0-9_.:-]{1,80}$'),
  value       jsonb       not null,
  updated_at  timestamptz not null default now()
);
create unique index user_preference_uq on core.user_preference (user_id, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), key);
grant select, insert, update, delete on core.user_preference to erp_app;

-- One row per backup taken by the maintenance container (automatic) or requested from the system screen (manual).
create table core.backup_run (
  id            uuid primary key default uuidv7(),
  requested_by  uuid        references core.user_account (id),
  requested_at  timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  status        text        not null default 'pending' check (status in ('pending', 'running', 'ok', 'error')),
  name          text,
  db_bytes      bigint,
  files_bytes   bigint,
  message       text
);
create index backup_run_recent_idx on core.backup_run (requested_at desc);
grant select, insert on core.backup_run to erp_app;
