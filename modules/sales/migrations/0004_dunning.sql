-- Phase 10b: automatic collection reminders by e-mail. One policy per company (steps relative to the due date) and
-- the log of every reminder sent, which also guarantees each step is sent once per invoice.
create table sales.dunning_policy (
  company_id     uuid primary key references core.company (id),
  enabled        boolean     not null default false,
  steps          jsonb       not null,
  excluded_party_ids uuid[]  not null default '{}',
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  version        integer     not null default 1
);
select core.enable_company_rls('sales.dunning_policy');
grant select, insert, update on sales.dunning_policy to erp_app;

create table sales.dunning_log (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  invoice_id  uuid        not null references sales.invoice (id),
  step_days   integer     not null,
  sent_at     timestamptz not null default now(),
  email       text,
  status      text        not null check (status in ('sent', 'skipped', 'failed')),
  message     text
);
create unique index dunning_log_uq on sales.dunning_log (invoice_id, step_days);
create index dunning_log_recent_idx on sales.dunning_log (company_id, sent_at desc);
select core.enable_company_rls('sales.dunning_log');
grant select, insert, update on sales.dunning_log to erp_app;
