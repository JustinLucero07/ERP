-- =====================================================================================
-- Distribution and retail vertical: sellers, point of sale (terminals, cash sessions, sales), sales routes with visits and
-- van sales, commission plans and settlements. Invoices and payments go through SalesPort; commissions post through accounting events.
-- =====================================================================================
create schema if not exists distribution;
grant usage on schema distribution to erp_app;

create table distribution.commission_plan (
  id           uuid primary key default uuidv7(),
  company_id   uuid         not null references core.company (id),
  code         text         not null,
  name         text         not null,
  basis        text         not null default 'invoiced' check (basis in ('invoiced', 'collected')),
  default_rate numeric(8,4) not null default 0 check (default_rate between 0 and 100),
  rules        jsonb        not null default '[]',      -- [{categoryId?, productId?, rate}]
  is_active    boolean      not null default true,
  unique (company_id, code)
);

create table distribution.seller (
  id                 uuid primary key default uuidv7(),
  company_id         uuid    not null references core.company (id),
  party_id           uuid    not null references core.party (id),
  user_id            uuid    references core.user_account (id),
  code               text    not null,
  commission_plan_id uuid    references distribution.commission_plan (id),
  warehouse_id       uuid,                                 -- van / truck stock for van sales
  cash_account_id    uuid,                                 -- cash box where the seller's collections go
  is_active          boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique (company_id, code), unique (company_id, party_id)
);

create table distribution.pos_terminal (
  id                  uuid primary key default uuidv7(),
  company_id          uuid    not null references core.company (id),
  code                text    not null,
  name                text    not null,
  branch_id           uuid    not null references core.branch (id),
  warehouse_id        uuid    not null,
  cash_account_id     uuid    not null,                  -- banking cash box of the drawer
  card_account_id     uuid,                              -- bank account where card payments settle
  transfer_account_id uuid,
  default_customer_id uuid    not null references core.party (id),   -- e.g. the final consumer
  is_active           boolean not null default true,
  unique (company_id, code)
);

create table distribution.pos_session (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  terminal_id    uuid          not null references distribution.pos_terminal (id),
  user_id        uuid          not null,
  opened_at      timestamptz   not null default now(),
  opening_amount numeric(20,6) not null default 0,
  closed_at      timestamptz,
  counted_amount numeric(20,6),
  expected_cash  numeric(20,6),
  difference     numeric(20,6),
  totals         jsonb         not null default '{}',     -- {sales, total, byMethod: {cash, card, …}}
  status         text          not null default 'open' check (status in ('open', 'closed')),
  notes          text
);
create unique index pos_session_one_open on distribution.pos_session (terminal_id) where status = 'open';

create table distribution.pos_sale (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  session_id     uuid          not null references distribution.pos_session (id),
  invoice_id     uuid          not null,
  invoice_number text,
  customer_id    uuid          not null references core.party (id),
  seller_id      uuid          references distribution.seller (id),
  total          numeric(20,6) not null,
  payments       jsonb         not null,                   -- [{method, amount, reference}]
  change_amount  numeric(20,6) not null default 0,
  created_at     timestamptz   not null default now(),
  created_by     uuid
);

create table distribution.route (
  id           uuid primary key default uuidv7(),
  company_id   uuid      not null references core.company (id),
  code         text      not null,
  name         text      not null,
  seller_id    uuid      not null references distribution.seller (id),
  weekdays     integer[] not null default '{}',            -- ISO weekdays (1 = Monday)
  warehouse_id uuid,
  is_active    boolean   not null default true,
  unique (company_id, code)
);
create table distribution.route_customer (
  company_id  uuid    not null references core.company (id),
  route_id    uuid    not null references distribution.route (id),
  customer_id uuid    not null references core.party (id),
  seq         integer not null,
  notes       text,
  primary key (route_id, customer_id)
);

create table distribution.route_visit (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  route_id       uuid          not null references distribution.route (id),
  seller_id      uuid          not null references distribution.seller (id),
  customer_id    uuid          not null references core.party (id),
  visit_date     date          not null,
  status         text          not null check (status in ('sold', 'no_sale', 'collected', 'closed')),
  no_sale_reason text,
  invoice_id     uuid,
  invoice_number text,
  amount         numeric(20,6),
  collected      numeric(20,6),
  latitude       numeric(9,6),
  longitude      numeric(9,6),
  notes          text,
  created_at     timestamptz   not null default now(),
  created_by     uuid,
  unique (route_id, customer_id, visit_date)
);

create table distribution.sale_attribution (
  invoice_id uuid primary key,
  company_id uuid        not null references core.company (id),
  seller_id  uuid        not null references distribution.seller (id),
  source     text        not null check (source in ('pos', 'route', 'manual')),
  created_at timestamptz not null default now()
);

create table distribution.commission_run (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  period_from date          not null,
  period_to   date          not null check (period_to >= period_from),
  status      text          not null default 'draft' check (status in ('draft', 'approved', 'voided')),
  total       numeric(20,6) not null default 0,
  approved_at timestamptz,
  approved_by uuid,
  void_reason text,
  created_at  timestamptz   not null default now(),
  created_by  uuid
);
create table distribution.commission_line (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  run_id      uuid          not null references distribution.commission_run (id),
  seller_id   uuid          not null references distribution.seller (id),
  basis       text          not null,
  base_amount numeric(20,6) not null,
  commission  numeric(20,6) not null,
  detail      jsonb         not null default '[]'
);

do $$
declare t text;
begin
  foreach t in array array['commission_plan', 'seller', 'pos_terminal', 'pos_session', 'pos_sale', 'route', 'route_customer', 'route_visit', 'sale_attribution', 'commission_run', 'commission_line'] loop
    perform core.enable_company_rls(('distribution.' || t)::regclass);
  end loop;
  foreach t in array array['commission_plan', 'seller', 'pos_terminal', 'pos_session', 'pos_sale', 'route', 'route_visit', 'sale_attribution', 'commission_run'] loop
    perform core.enable_audit(('distribution.' || t)::regclass, case when t = 'sale_attribution' then 'invoice_id' else 'id' end, 'company_id', '');
  end loop;
end $$;
grant select, insert, update on all tables in schema distribution to erp_app;
grant delete on distribution.route_customer, distribution.commission_line to erp_app;
