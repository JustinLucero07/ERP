-- =====================================================================================
-- Field services vertical: technicians and crews, service contracts, scheduling, work orders (checklist, supplies, signature),
-- recurring billing. Customers are core parties; supplies are inventory products; invoices are issued through SalesPort.
-- =====================================================================================
create schema if not exists field_services;
grant usage on schema field_services to erp_app;

create table field_services.technician (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  party_id    uuid          not null references core.party (id),
  code        text          not null,
  user_id     uuid          references core.user_account (id),   -- login used by the mobile app
  hourly_cost numeric(20,6) not null default 0,
  skills      text[]        not null default '{}',
  is_active   boolean       not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique (company_id, code), unique (company_id, party_id)
);

create table field_services.crew (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  code       text    not null,
  name       text    not null,
  is_active  boolean not null default true,
  unique (company_id, code)
);
create table field_services.crew_member (
  company_id    uuid not null references core.company (id),
  crew_id       uuid not null references field_services.crew (id),
  technician_id uuid not null references field_services.technician (id),
  primary key (crew_id, technician_id)
);

create table field_services.checklist_template (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  code       text    not null,
  name       text    not null,
  items      jsonb   not null default '[]',      -- [{key, label, required}]
  is_active  boolean not null default true,
  unique (company_id, code)
);

create table field_services.contract (
  id                     uuid primary key default uuidv7(),
  company_id             uuid          not null references core.company (id),
  number                 text          not null,
  customer_id            uuid          not null references core.party (id),
  site_name              text          not null,
  site_address           text,
  service_product_id     uuid          not null,             -- inventory product (type service) used to invoice
  description            text,
  frequency_unit         text          not null check (frequency_unit in ('day', 'week', 'month')),
  frequency_every        integer       not null default 1 check (frequency_every between 1 and 365),
  visit_minutes          integer       not null default 60 check (visit_minutes between 15 and 1440),
  preferred_time         text          not null default '08:00' check (preferred_time ~ '^\d{2}:\d{2}$'),
  start_date             date          not null,
  end_date               date,
  amount                 numeric(20,6) not null check (amount >= 0),     -- per billing period, before taxes
  billing_every_months   integer       not null default 1 check (billing_every_months between 1 and 12),
  next_billing_date      date          not null,
  scheduled_until        date,
  default_crew_id        uuid          references field_services.crew (id),
  checklist_template_id  uuid          references field_services.checklist_template (id),
  warehouse_id           uuid          references core.warehouse (id),   -- where supplies are taken from
  status                 text          not null default 'draft' check (status in ('draft', 'active', 'suspended', 'ended')),
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, number)
);

create table field_services.contract_area (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  contract_id uuid          not null references field_services.contract (id),
  name        text          not null,
  size        numeric(20,4),
  unit        text,
  notes       text
);

create table field_services.work_order (
  id               uuid primary key default uuidv7(),
  company_id       uuid          not null references core.company (id),
  number           text          not null,
  contract_id      uuid          references field_services.contract (id),
  customer_id      uuid          not null references core.party (id),
  site_address     text,
  description      text          not null,
  scheduled_start  timestamptz   not null,
  scheduled_end    timestamptz   not null,
  status           text          not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  checklist        jsonb         not null default '[]',    -- [{key, label, required, done, notes}]
  observations     text,
  started_at       timestamptz,
  completed_at     timestamptz,
  labor_hours      numeric(10,2),
  signed_by_name   text,
  signed_by_id     text,
  signature        text,                                   -- PNG data URL of the customer's signature
  signed_at        timestamptz,
  warehouse_id     uuid          references core.warehouse (id),
  supplies_cost    numeric(20,6) not null default 0,
  labor_cost       numeric(20,6) not null default 0,
  billable_amount  numeric(20,6),                          -- extra work billed apart from the contract
  invoice_id       uuid,
  cancel_reason    text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, number),
  check (scheduled_end > scheduled_start)
);
create index work_order_schedule_idx on field_services.work_order (company_id, scheduled_start);
create unique index work_order_contract_day_uq on field_services.work_order (contract_id, ((scheduled_start at time zone 'UTC')::date))
  where contract_id is not null and status <> 'cancelled';

create table field_services.work_order_technician (
  company_id    uuid not null references core.company (id),
  work_order_id uuid not null references field_services.work_order (id),
  technician_id uuid not null references field_services.technician (id),
  primary key (work_order_id, technician_id)
);

create table field_services.work_order_supply (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  work_order_id uuid          not null references field_services.work_order (id),
  product_id    uuid          not null,
  qty           numeric(20,6) not null check (qty > 0),
  cost          numeric(20,6)
);

create table field_services.contract_billing (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  contract_id    uuid          not null references field_services.contract (id),
  period_start   date          not null,
  period_end     date          not null,
  amount         numeric(20,6) not null,
  invoice_id     uuid          not null,
  invoice_number text,
  created_at     timestamptz   not null default now(),
  unique (contract_id, period_start)
);

do $$
declare t text;
begin
  foreach t in array array['technician', 'crew', 'crew_member', 'checklist_template', 'contract', 'contract_area', 'work_order', 'work_order_technician', 'work_order_supply', 'contract_billing'] loop
    perform core.enable_company_rls(('field_services.' || t)::regclass);
  end loop;
  foreach t in array array['technician', 'crew', 'checklist_template', 'contract', 'work_order', 'contract_billing'] loop
    perform core.enable_audit(('field_services.' || t)::regclass, 'id', 'company_id', case when t = 'work_order' then 'signature' else '' end);
  end loop;
end $$;
grant select, insert, update on all tables in schema field_services to erp_app;
grant delete on field_services.crew_member, field_services.contract_area, field_services.work_order_technician, field_services.work_order_supply to erp_app;
