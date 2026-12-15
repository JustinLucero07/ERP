-- Phase 10c: purchases registered from the supplier's electronic invoice. The supplier's own product code is kept on
-- the line, and once the invoice is posted the pairing "supplier code → our product" is remembered for next time.
alter table purchasing.supplier_invoice_line add column supplier_code text;

create table purchasing.supplier_item_map (
  id             uuid primary key default uuidv7(),
  company_id     uuid        not null references core.company (id),
  supplier_id    uuid        not null references core.party (id),
  supplier_code  text        not null,
  product_id     uuid        not null references inventory.product (id),
  updated_at     timestamptz not null default now()
);
create unique index supplier_item_map_uq on purchasing.supplier_item_map (company_id, supplier_id, supplier_code);
select core.enable_company_rls('purchasing.supplier_item_map');
grant select, insert, update on purchasing.supplier_item_map to erp_app;
