-- =====================================================================================
-- Manufacturing vertical: formulas (BOM), quality specs, production orders with real cost per lot, product registrations.
-- Products, lots and stock belong to inventory (accessed only through InventoryPort).
-- =====================================================================================
create schema if not exists manufacturing;
grant usage on schema manufacturing to erp_app;

create table manufacturing.bom (
  id                 uuid primary key default uuidv7(),
  company_id         uuid          not null references core.company (id),
  product_id         uuid          not null,              -- inventory.product (finished good)
  code               text          not null,
  name               text          not null,
  version            integer       not null default 1,
  base_qty           numeric(20,6) not null check (base_qty > 0),   -- in the product's base unit
  expected_yield_pct numeric(7,3)  not null default 100,
  labor_cost         numeric(20,6) not null default 0,             -- per batch of base_qty
  overhead_pct       numeric(9,4)  not null default 0,             -- of materials cost
  overhead_per_unit  numeric(20,6) not null default 0,
  shelf_life_days    integer,
  instructions       text,
  is_default         boolean       not null default true,
  is_active          boolean       not null default true,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version_lock integer not null default 1,
  unique (company_id, code)
);
create unique index bom_default_uq on manufacturing.bom (company_id, product_id) where is_default and is_active;

create table manufacturing.bom_line (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  bom_id       uuid          not null references manufacturing.bom (id),
  sort_order   integer       not null default 0,
  component_id uuid          not null,                  -- inventory.product
  kind         text          not null default 'material' check (kind in ('material', 'packaging')),
  mode         text          not null default 'qty' check (mode in ('qty', 'pct')),
  qty          numeric(20,6) not null check (qty > 0),   -- per base_qty (mode qty) or % of output (mode pct), component base unit
  scrap_pct    numeric(9,4)  not null default 0,
  notes        text
);

create table manufacturing.quality_spec (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  product_id uuid    not null,
  parameter  text    not null,
  unit       text,
  min_value  numeric(20,6),
  max_value  numeric(20,6),
  target     numeric(20,6),
  method     text,
  required   boolean not null default true,
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  unique (company_id, product_id, parameter)
);

create table manufacturing.production_order (
  id                  uuid primary key default uuidv7(),
  company_id          uuid          not null references core.company (id),
  number              text          not null,
  product_id          uuid          not null,
  bom_id              uuid          not null references manufacturing.bom (id),
  planned_qty         numeric(20,6) not null check (planned_qty > 0),
  source_warehouse_id uuid          not null references core.warehouse (id),
  output_warehouse_id uuid          not null references core.warehouse (id),
  planned_date        date          not null,
  status              text          not null default 'draft' check (status in ('draft', 'released', 'posted', 'cancelled', 'voided')),
  lot_code            text,
  lot_expiry          date,
  actual_qty          numeric(20,6),
  materials_cost      numeric(20,6),
  labor_cost          numeric(20,6),
  overhead_cost       numeric(20,6),
  total_cost          numeric(20,6),
  unit_cost           numeric(20,6),
  yield_pct           numeric(9,3),
  qc_status           text          not null default 'pending' check (qc_status in ('pending', 'passed', 'failed', 'waived')),
  qc_waiver_reason    text,
  completed_date      date,
  notes               text,
  released_at timestamptz, released_by uuid, posted_at timestamptz, posted_by uuid,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, number)
);
create index production_order_lot_idx on manufacturing.production_order (company_id, product_id, lot_code);

create table manufacturing.production_order_line (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  order_id      uuid          not null references manufacturing.production_order (id),
  sort_order    integer       not null default 0,
  component_id  uuid          not null,
  kind          text          not null,
  theoretical_qty numeric(20,6) not null,
  planned_qty   numeric(20,6) not null,
  actual_qty    numeric(20,6),
  cost          numeric(20,6),
  lots          jsonb         not null default '[]'      -- [{lotCode, qty, cost}] consumed (filled on posting)
);

create table manufacturing.quality_result (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  order_id    uuid          not null references manufacturing.production_order (id),
  spec_id     uuid          not null references manufacturing.quality_spec (id),
  parameter   text          not null,
  value       numeric(20,6) not null,
  passed      boolean       not null,
  measured_at timestamptz   not null default now(),
  measured_by uuid,
  unique (order_id, spec_id)
);

create table manufacturing.product_registration (
  id          uuid primary key default uuidv7(),
  company_id  uuid not null references core.company (id),
  product_id  uuid not null,
  number      text not null,
  authority   text not null,
  issued_date date,
  expiry_date date not null,
  notes       text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (company_id, product_id, number)
);

do $$
declare t text;
begin
  foreach t in array array['bom', 'bom_line', 'quality_spec', 'production_order', 'production_order_line', 'quality_result', 'product_registration'] loop
    perform core.enable_company_rls(('manufacturing.' || t)::regclass);
  end loop;
  foreach t in array array['bom', 'quality_spec', 'production_order', 'quality_result', 'product_registration'] loop
    perform core.enable_audit(('manufacturing.' || t)::regclass);
  end loop;
end $$;
grant select, insert, update on all tables in schema manufacturing to erp_app;
grant delete on manufacturing.bom_line, manufacturing.production_order_line, manufacturing.quality_result to erp_app;

select core.enable_document_protection('manufacturing.production_order', 'manufacturing.production_order_line', 'order_id', '', '');
