-- =====================================================================================
-- Reporting: saved report definitions over the datasets declared by the modules, e-mail schedules and their delivery log.
-- =====================================================================================
create schema if not exists reporting;
grant usage on schema reporting to erp_app;

create table reporting.report (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  name        text        not null,
  description text,
  dataset     text        not null,
  definition  jsonb       not null,           -- columns, filters, groupBy, measures, sort, limit
  chart       text        not null default 'none' check (chart in ('none', 'bar', 'line')),
  shared      boolean     not null default false,
  owner_id    uuid        not null references core.user_account (id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1
);
create index on reporting.report (company_id, owner_id);

create table reporting.schedule (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  report_id    uuid        not null references reporting.report (id),
  owner_id     uuid        not null references core.user_account (id),   -- the report runs with this user's permissions
  frequency    text        not null check (frequency in ('daily', 'weekly', 'monthly')),
  time         text        not null check (time ~ '^\d{2}:\d{2}$'),
  weekday      integer     check (weekday between 1 and 7),
  month_day    integer     check (month_day between 1 and 28),
  recipients   text[]      not null check (cardinality(recipients) between 1 and 20),
  format       text        not null default 'xlsx' check (format in ('xlsx', 'pdf')),
  subject      text,
  active       boolean     not null default true,
  next_run_at  timestamptz not null,
  last_run_at  timestamptz,
  last_status  text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index on reporting.schedule (next_run_at) where active;

create table reporting.delivery (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  schedule_id uuid        references reporting.schedule (id),
  report_id   uuid        not null references reporting.report (id),
  sent_at     timestamptz not null default now(),
  status      text        not null check (status in ('sent', 'failed')),
  recipients  text[]      not null,
  rows        integer,
  error       text,
  manual      boolean     not null default false
);
create index on reporting.delivery (company_id, sent_at desc);

do $$
declare t text;
begin
  foreach t in array array['report', 'schedule', 'delivery'] loop
    perform core.enable_company_rls(('reporting.' || t)::regclass);
  end loop;
  perform core.enable_audit('reporting.report'::regclass, 'id', 'company_id', '');
  perform core.enable_audit('reporting.schedule'::regclass, 'id', 'company_id', '');
end $$;
grant select, insert, update on all tables in schema reporting to erp_app;
grant delete on reporting.report, reporting.schedule to erp_app;
