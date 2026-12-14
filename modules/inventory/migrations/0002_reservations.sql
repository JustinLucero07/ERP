-- Stock reserved by other documents (confirmed sales orders). Each source declares its whole reservation at once
-- (InventoryPort.setReservations), so a reservation is never left behind when the order is delivered or cancelled.
create table inventory.reservation (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  product_id     uuid          not null references inventory.product (id),
  warehouse_id   uuid          not null references core.warehouse (id),
  qty            numeric(20,6) not null check (qty > 0),     -- base unit
  source_entity  text          not null,
  source_id      uuid          not null,
  source_line_id uuid,
  created_at     timestamptz   not null default now()
);
create index reservation_product_idx on inventory.reservation (company_id, product_id, warehouse_id);
create index reservation_source_idx on inventory.reservation (company_id, source_entity, source_id);
select core.enable_company_rls('inventory.reservation');
grant select, insert, delete on inventory.reservation to erp_app;
