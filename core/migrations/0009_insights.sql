-- Phase 10b: smart alerts are computed on demand from the data; only the user's "dismiss" is stored.
create table core.insight_dismissal (
  id            uuid primary key default uuidv7(),
  company_id    uuid        not null references core.company (id),
  user_id       uuid        not null references core.user_account (id),
  rule_code     text        not null,
  finding_key   text        not null,
  dismissed_at  timestamptz not null default now()
);
create unique index insight_dismissal_uq on core.insight_dismissal (company_id, user_id, rule_code, finding_key);
select core.enable_company_rls('core.insight_dismissal');
grant select, insert, delete on core.insight_dismissal to erp_app;
