-- =====================================================================================
-- Phase 7: history of Excel imports (who imported what, with the per-row errors).
-- =====================================================================================
create table core.import_job (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  importer    text        not null,
  filename    text,
  params      jsonb       not null default '{}',
  status      text        not null check (status in ('imported', 'failed')),
  total_rows  integer     not null,
  units       integer     not null,
  imported    integer     not null,
  errors      jsonb       not null default '[]',   -- [{line, column, message, values}]
  created_at  timestamptz not null default now(),
  created_by  uuid
);
create index on core.import_job (company_id, created_at desc);
select core.enable_company_rls('core.import_job');
grant select, insert on core.import_job to erp_app;
