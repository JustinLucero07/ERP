-- =====================================================================================
-- Inventory: catalog, lots, immutable stock ledger (kardex), balances, valuation and documents.
-- =====================================================================================
create schema if not exists inventory;
grant usage on schema inventory to erp_app;

create table inventory.uom (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  code       text        not null,
  name       text        not null,
  decimals   smallint    not null default 2 check (decimals between 0 and 6),
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    int         not null default 1,
  unique (company_id, code)
);

create table inventory.product_category (
  id             uuid primary key default uuidv7(),
  company_id     uuid        not null references core.company (id),
  code           text        not null,
  name           text        not null,
  parent_id      uuid        references inventory.product_category (id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  version        int         not null default 1
);
create unique index product_category_code_uq on inventory.product_category (company_id, code) where deleted_at is null;

create table inventory.product (
  id                 uuid primary key default uuidv7(),
  company_id         uuid          not null references core.company (id),
  code               text          not null,
  name               text          not null,
  description        text,
  type               text          not null check (type in ('stockable', 'consumable', 'service', 'kit')),
  category_id        uuid          references inventory.product_category (id),
  base_uom_id        uuid          not null references inventory.uom (id),
  tracking           text          not null default 'none' check (tracking in ('none', 'lot', 'serial')),
  track_expiry       boolean       not null default false,
  barcode            text,
  purchase_tax_id    uuid          references core.tax (id),
  sale_tax_id        uuid          references core.tax (id),
  last_purchase_cost numeric(20,6),
  sale_price         numeric(20,6),
  variant_of         uuid          references inventory.product (id),
  attributes         jsonb         not null default '{}',
  is_active          boolean       not null default true,
  custom             jsonb         not null default '{}',
  created_at         timestamptz   not null default now(),
  created_by         uuid,
  updated_at         timestamptz   not null default now(),
  updated_by         uuid,
  deleted_at         timestamptz,
  deleted_by         uuid,
  version            int           not null default 1,
  check (type = 'stockable' or tracking = 'none')
);
create unique index product_code_uq on inventory.product (company_id, code) where deleted_at is null;
create unique index product_barcode_uq on inventory.product (company_id, barcode) where barcode is not null and deleted_at is null;
create index product_name_trgm on inventory.product using gin (name gin_trgm_ops);
create index product_custom_gin on inventory.product using gin (custom jsonb_path_ops);

create table inventory.product_uom (
  id                  uuid primary key default uuidv7(),
  company_id          uuid          not null references core.company (id),
  product_id          uuid          not null references inventory.product (id),
  uom_id              uuid          not null references inventory.uom (id),
  factor              numeric(20,6) not null check (factor > 0),   -- base units per 1 of this unit
  is_purchase_default boolean       not null default false,
  unique (product_id, uom_id)
);

create table inventory.kit_component (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  kit_id       uuid          not null references inventory.product (id),
  component_id uuid          not null references inventory.product (id),
  qty          numeric(20,6) not null check (qty > 0),
  unique (kit_id, component_id),
  check (kit_id <> component_id)
);

create table inventory.product_warehouse (
  company_id   uuid          not null references core.company (id),
  product_id   uuid          not null references inventory.product (id),
  warehouse_id uuid          not null references core.warehouse (id),
  min_qty      numeric(20,6),
  max_qty      numeric(20,6),
  below_min    boolean       not null default false,
  primary key (product_id, warehouse_id)
);

create table inventory.location (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  warehouse_id uuid        not null references core.warehouse (id),
  code         text        not null,
  name         text        not null,
  is_active    boolean     not null default true,
  unique (warehouse_id, code)
);

create table inventory.lot (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  product_id      uuid        not null references inventory.product (id),
  code            text        not null,
  expiry_date     date,
  is_serial       boolean     not null default false,
  created_at      timestamptz not null default now(),
  unique (product_id, code)
);
create index lot_expiry_idx on inventory.lot (company_id, expiry_date) where expiry_date is not null;

-- ---------- ledger ----------
create table inventory.product_valuation (
  product_id     uuid primary key references inventory.product (id),
  company_id     uuid          not null references core.company (id),
  method         text          not null check (method in ('average', 'fifo')),
  qty            numeric(20,6) not null default 0,
  value          numeric(20,6) not null default 0,
  avg_cost       numeric(20,6) not null default 0,
  last_move_date date
);

create table inventory.stock_move (
  id                    uuid primary key default uuidv7(),
  company_id            uuid          not null references core.company (id),
  move_date             date          not null,
  product_id            uuid          not null references inventory.product (id),
  warehouse_id          uuid          not null references core.warehouse (id),
  location_id           uuid          references inventory.location (id),
  lot_id                uuid          references inventory.lot (id),
  qty                   numeric(20,6) not null check (qty <> 0),   -- base unit, + in / - out
  unit_cost             numeric(20,6) not null,
  total_cost            numeric(20,6) not null,                    -- signed like qty
  affects_valuation     boolean       not null default true,       -- false for internal transfers
  valuation_qty_after   numeric(20,6) not null,
  valuation_value_after numeric(20,6) not null,
  reason                text          not null,
  source_entity         text          not null,
  source_id             uuid          not null,
  source_number         text,
  source_line_id        uuid,
  reversal_of           uuid          references inventory.stock_move (id),
  created_at            timestamptz   not null default now(),
  created_by            uuid
);
create index stock_move_kardex_idx on inventory.stock_move (product_id, move_date, id);
create index stock_move_source_idx on inventory.stock_move (source_entity, source_id);
create index stock_move_warehouse_idx on inventory.stock_move (warehouse_id, product_id, move_date);

create table inventory.cost_layer (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  product_id    uuid          not null references inventory.product (id),
  move_id       uuid          not null references inventory.stock_move (id),
  layer_date    date          not null,
  qty_in        numeric(20,6) not null,
  qty_remaining numeric(20,6) not null check (qty_remaining >= 0),
  unit_cost     numeric(20,6) not null
);
create index cost_layer_open_idx on inventory.cost_layer (product_id, layer_date, id) where qty_remaining > 0;

create table inventory.stock_balance (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  product_id   uuid          not null references inventory.product (id),
  warehouse_id uuid          not null references core.warehouse (id),
  location_id  uuid          references inventory.location (id),
  lot_id       uuid          references inventory.lot (id),
  qty          numeric(20,6) not null default 0,
  reserved_qty numeric(20,6) not null default 0,
  updated_at   timestamptz   not null default now(),
  constraint stock_balance_key unique nulls not distinct (product_id, warehouse_id, location_id, lot_id)
);
create index stock_balance_wh_idx on inventory.stock_balance (warehouse_id, product_id);

-- ---------- documents ----------
create table inventory.adjustment (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  number      text,
  doc_date    date        not null,
  warehouse_id uuid       not null references core.warehouse (id),
  reason      text        not null check (reason in ('opening', 'adjustment', 'damage', 'expiry', 'count', 'other')),
  notes       text,
  status      text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  source_entity text,
  source_id   uuid,
  posted_at   timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  custom      jsonb       not null default '{}',
  created_at  timestamptz not null default now(), created_by uuid,
  updated_at  timestamptz not null default now(), updated_by uuid,
  version     int         not null default 1
);
create table inventory.adjustment_line (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  adjustment_id uuid          not null references inventory.adjustment (id),
  sort_order    int           not null default 0,
  product_id    uuid          not null references inventory.product (id),
  uom_id        uuid          not null references inventory.uom (id),
  qty           numeric(20,6) not null check (qty <> 0),
  unit_cost     numeric(20,6),
  lot_code      text,
  lot_expiry    date,
  serials       text[],
  location_id   uuid          references inventory.location (id),
  notes         text
);

create table inventory.transfer (
  id                uuid primary key default uuidv7(),
  company_id        uuid        not null references core.company (id),
  number            text,
  doc_date          date        not null,
  from_warehouse_id uuid        not null references core.warehouse (id),
  to_warehouse_id   uuid        not null references core.warehouse (id),
  notes             text,
  status            text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  version           int         not null default 1,
  check (from_warehouse_id <> to_warehouse_id)
);
create table inventory.transfer_line (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  transfer_id uuid          not null references inventory.transfer (id),
  sort_order  int           not null default 0,
  product_id  uuid          not null references inventory.product (id),
  uom_id      uuid          not null references inventory.uom (id),
  qty         numeric(20,6) not null check (qty > 0),
  lot_code    text
);

create table inventory.stock_count (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  number       text,
  doc_date     date        not null,
  warehouse_id uuid        not null references core.warehouse (id),
  notes        text,
  status       text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  adjustment_id uuid       references inventory.adjustment (id),
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  version      int         not null default 1
);
create table inventory.stock_count_line (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  count_id     uuid          not null references inventory.stock_count (id),
  product_id   uuid          not null references inventory.product (id),
  lot_id       uuid          references inventory.lot (id),
  expected_qty numeric(20,6) not null,
  counted_qty  numeric(20,6),
  unique nulls not distinct (count_id, product_id, lot_id)
);

-- ---------- security, audit, immutability ----------
do $$
declare t text;
begin
  foreach t in array array['uom', 'product_category', 'product', 'product_uom', 'kit_component', 'product_warehouse', 'location', 'lot',
    'product_valuation', 'stock_move', 'cost_layer', 'stock_balance', 'adjustment', 'adjustment_line', 'transfer', 'transfer_line',
    'stock_count', 'stock_count_line'] loop
    perform core.enable_company_rls(('inventory.' || t)::regclass);
  end loop;
  foreach t in array array['uom', 'product_category', 'product', 'product_uom', 'kit_component', 'product_warehouse', 'location',
    'adjustment', 'transfer', 'stock_count'] loop
    perform core.enable_audit(('inventory.' || t)::regclass, case when t = 'product_warehouse' then 'product_id' else 'id' end);
  end loop;
end $$;

grant select, insert, update on all tables in schema inventory to erp_app;
-- the ledger is append-only
revoke update on inventory.stock_move from erp_app;
-- draft documents replace their lines; link tables may be edited
grant delete on inventory.adjustment_line, inventory.transfer_line, inventory.stock_count_line, inventory.product_uom,
  inventory.kit_component, inventory.product_warehouse to erp_app;

select core.enable_document_protection('inventory.adjustment', 'inventory.adjustment_line', 'adjustment_id');
select core.enable_document_protection('inventory.transfer', 'inventory.transfer_line', 'transfer_id');
select core.enable_document_protection('inventory.stock_count', 'inventory.stock_count_line', 'count_id');
