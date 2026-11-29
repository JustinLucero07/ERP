-- =====================================================================================
-- Purchasing: requests, purchase orders, goods receipts, supplier invoices, payments (accounts payable).
-- =====================================================================================
create schema if not exists purchasing;
grant usage on schema purchasing to erp_app;

create table purchasing.supplier_profile (
  party_id           uuid primary key references core.party (id),
  company_id         uuid        not null references core.company (id),
  payment_terms_days int         not null default 0 check (payment_terms_days between 0 and 365),
  currency           char(3)     references core.currency (code),
  notes              text,
  updated_at         timestamptz not null default now(),
  updated_by         uuid
);

-- common columns of commercial documents
create table purchasing.purchase_request (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  number       text,
  doc_date     date        not null,
  branch_id    uuid        not null references core.branch (id),
  requested_by uuid,
  needed_by    date,
  status       text        not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'ordered', 'cancelled')),
  notes        text,
  decided_by   uuid, decided_at timestamptz, decision_comment text,
  custom       jsonb       not null default '{}',
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version      int         not null default 1
);
create table purchasing.purchase_request_line (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  request_id   uuid          not null references purchasing.purchase_request (id),
  sort_order   int           not null default 0,
  product_id   uuid          not null references inventory.product (id),
  uom_id       uuid          not null references inventory.uom (id),
  qty          numeric(20,6) not null check (qty > 0),
  notes        text
);

create table purchasing.purchase_order (
  id                 uuid primary key default uuidv7(),
  company_id         uuid          not null references core.company (id),
  number             text,
  doc_date           date          not null,
  supplier_id        uuid          not null references core.party (id),
  branch_id          uuid          not null references core.branch (id),
  warehouse_id       uuid          not null references core.warehouse (id),
  request_id         uuid          references purchasing.purchase_request (id),
  expected_date      date,
  currency           char(3)       not null references core.currency (code),
  exchange_rate      numeric(20,10) not null default 1,
  payment_terms_days int           not null default 0,
  status             text          not null default 'draft' check (status in ('draft', 'approved', 'partially_received', 'received', 'closed', 'cancelled')),
  subtotal           numeric(20,6) not null default 0,
  discount           numeric(20,6) not null default 0,
  tax_total          numeric(20,6) not null default 0,
  total              numeric(20,6) not null default 0,
  notes              text,
  approved_at timestamptz, approved_by uuid, cancelled_at timestamptz, cancelled_by uuid, cancel_reason text,
  custom             jsonb         not null default '{}',
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version            int           not null default 1
);
create index purchase_order_supplier_idx on purchasing.purchase_order (supplier_id, doc_date desc);
create table purchasing.purchase_order_line (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  order_id     uuid          not null references purchasing.purchase_order (id),
  sort_order   int           not null default 0,
  product_id   uuid          not null references inventory.product (id),
  description  text,
  uom_id       uuid          not null references inventory.uom (id),
  qty          numeric(20,6) not null check (qty > 0),
  unit_price   numeric(20,6) not null check (unit_price >= 0),
  discount_pct numeric(9,4)  not null default 0 check (discount_pct between 0 and 100),
  tax_id       uuid          references core.tax (id),
  subtotal     numeric(20,6) not null,
  tax_amount   numeric(20,6) not null,
  total        numeric(20,6) not null,
  qty_received numeric(20,6) not null default 0,
  qty_invoiced numeric(20,6) not null default 0
);

create table purchasing.goods_receipt (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  number       text,
  doc_date     date        not null,
  supplier_id  uuid        not null references core.party (id),
  warehouse_id uuid        not null references core.warehouse (id),
  order_id     uuid        references purchasing.purchase_order (id),
  supplier_doc text,
  status       text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  notes        text,
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version      int         not null default 1
);
create table purchasing.goods_receipt_line (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  receipt_id    uuid          not null references purchasing.goods_receipt (id),
  sort_order    int           not null default 0,
  order_line_id uuid          references purchasing.purchase_order_line (id),
  product_id    uuid          not null references inventory.product (id),
  uom_id        uuid          not null references inventory.uom (id),
  qty           numeric(20,6) not null check (qty > 0),
  unit_cost     numeric(20,6) not null check (unit_cost >= 0),   -- in base currency, per line unit
  lot_code      text,
  lot_expiry    date,
  serials       text[],
  qty_invoiced  numeric(20,6) not null default 0
);

create table purchasing.supplier_invoice (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  number         text,
  supplier_id    uuid          not null references core.party (id),
  branch_id      uuid          not null references core.branch (id),
  supplier_number text         not null,
  auth_number    text,          -- SRI authorization (49 digits) or equivalent
  doc_date       date          not null,
  due_date       date          not null,
  currency       char(3)       not null references core.currency (code),
  exchange_rate  numeric(20,10) not null default 1,
  order_id       uuid          references purchasing.purchase_order (id),
  subtotal       numeric(20,6) not null default 0,
  discount       numeric(20,6) not null default 0,
  tax_total      numeric(20,6) not null default 0,
  total          numeric(20,6) not null default 0,
  paid_amount    numeric(20,6) not null default 0,
  balance        numeric(20,6) not null default 0,
  payment_status text          not null default 'open' check (payment_status in ('open', 'partial', 'paid')),
  status         text          not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  notes          text,
  custom         jsonb         not null default '{}',
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version        int           not null default 1,
  check (due_date >= doc_date)
);
create unique index supplier_invoice_number_uq on purchasing.supplier_invoice (company_id, supplier_id, supplier_number) where status <> 'voided';
create index supplier_invoice_open_idx on purchasing.supplier_invoice (company_id, supplier_id, due_date) where status = 'posted' and balance > 0;
create table purchasing.supplier_invoice_line (
  id              uuid primary key default uuidv7(),
  company_id      uuid          not null references core.company (id),
  invoice_id      uuid          not null references purchasing.supplier_invoice (id),
  sort_order      int           not null default 0,
  product_id      uuid          references inventory.product (id),
  description     text          not null,
  uom_id          uuid          references inventory.uom (id),
  qty             numeric(20,6) not null check (qty > 0),
  unit_price      numeric(20,6) not null check (unit_price >= 0),
  discount_pct    numeric(9,4)  not null default 0 check (discount_pct between 0 and 100),
  tax_id          uuid          references core.tax (id),
  subtotal        numeric(20,6) not null,
  tax_amount      numeric(20,6) not null,
  total           numeric(20,6) not null,
  receipt_line_id uuid          references purchasing.goods_receipt_line (id),
  order_line_id   uuid          references purchasing.purchase_order_line (id)
);
create table purchasing.supplier_invoice_tax (
  id         uuid primary key default uuidv7(),
  company_id uuid          not null references core.company (id),
  invoice_id uuid          not null references purchasing.supplier_invoice (id),
  tax_id     uuid          not null references core.tax (id),
  code       text          not null,
  rate       numeric(9,6)  not null,
  base       numeric(20,6) not null,
  amount     numeric(20,6) not null
);

create table purchasing.supplier_payment (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  number         text          not null,
  supplier_id    uuid          not null references core.party (id),
  doc_date       date          not null,
  method         text          not null check (method in ('cash', 'transfer', 'check', 'card', 'other')),
  reference      text,
  currency       char(3)       not null references core.currency (code),
  amount         numeric(20,6) not null check (amount > 0),
  allocated      numeric(20,6) not null default 0,
  unallocated    numeric(20,6) not null default 0,
  status         text          not null default 'posted' check (status in ('posted', 'voided')),
  notes          text,
  posted_at timestamptz not null default now(), posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version        int           not null default 1
);
create table purchasing.payment_allocation (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  payment_id   uuid          not null references purchasing.supplier_payment (id),
  invoice_id   uuid          not null references purchasing.supplier_invoice (id),
  amount       numeric(20,6) not null check (amount > 0),
  allocated_at date          not null,
  voided_at    timestamptz,
  created_at   timestamptz   not null default now(),
  created_by   uuid
);
create index payment_allocation_invoice_idx on purchasing.payment_allocation (invoice_id) where voided_at is null;

do $$
declare t text;
begin
  foreach t in array array['supplier_profile', 'purchase_request', 'purchase_request_line', 'purchase_order', 'purchase_order_line',
    'goods_receipt', 'goods_receipt_line', 'supplier_invoice', 'supplier_invoice_line', 'supplier_invoice_tax', 'supplier_payment', 'payment_allocation'] loop
    perform core.enable_company_rls(('purchasing.' || t)::regclass);
  end loop;
  foreach t in array array['purchase_request', 'purchase_order', 'goods_receipt', 'supplier_invoice', 'supplier_payment', 'payment_allocation'] loop
    perform core.enable_audit(('purchasing.' || t)::regclass);
  end loop;
end $$;
select core.enable_audit('purchasing.supplier_profile', 'party_id');

grant select, insert, update on all tables in schema purchasing to erp_app;
grant delete on purchasing.purchase_request_line, purchasing.purchase_order_line, purchasing.goods_receipt_line,
  purchasing.supplier_invoice_line, purchasing.supplier_invoice_tax to erp_app;

-- posted receipts, invoices and payments are immutable (only balances/qty invoiced keep changing)
select core.enable_document_protection('purchasing.goods_receipt', 'purchasing.goods_receipt_line', 'receipt_id', '', 'qty_invoiced');
select core.enable_document_protection('purchasing.supplier_invoice', 'purchasing.supplier_invoice_line', 'invoice_id', 'paid_amount,balance,payment_status', '');
select core.enable_document_protection('purchasing.supplier_payment', null, null, 'allocated,unallocated', '');
create trigger protect_posted_taxes before insert or update or delete on purchasing.supplier_invoice_tax
  for each row execute function core.protect_posted_lines('purchasing.supplier_invoice', 'invoice_id', '');
