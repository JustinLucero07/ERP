-- =====================================================================================
-- Sales: customer terms, price lists, quotations & orders, deliveries, invoices, credit notes, collections (A/R).
-- =====================================================================================
create schema if not exists sales;
grant usage on schema sales to erp_app;

create table sales.price_list (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  code       text        not null,
  name       text        not null,
  currency   char(3)     not null references core.currency (code),
  is_default boolean     not null default false,
  is_active  boolean     not null default true,
  valid_from date,
  valid_to   date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    int         not null default 1,
  unique (company_id, code)
);
create unique index price_list_default_uq on sales.price_list (company_id) where is_default;
create table sales.price_list_item (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  price_list_id uuid          not null references sales.price_list (id),
  product_id    uuid          not null references inventory.product (id),
  uom_id        uuid          not null references inventory.uom (id),
  min_qty       numeric(20,6) not null default 1 check (min_qty > 0),
  price         numeric(20,6) not null check (price >= 0),
  unique (price_list_id, product_id, uom_id, min_qty)
);

create table sales.customer_profile (
  party_id           uuid primary key references core.party (id),
  company_id         uuid          not null references core.company (id),
  payment_terms_days int           not null default 0 check (payment_terms_days between 0 and 365),
  credit_limit       numeric(20,2),
  price_list_id      uuid          references sales.price_list (id),
  notes              text,
  updated_at         timestamptz   not null default now(),
  updated_by         uuid
);

-- quotations and orders share structure; a quotation converts into a new order
create table sales.sales_order (
  id                 uuid primary key default uuidv7(),
  company_id         uuid          not null references core.company (id),
  doc_kind           text          not null check (doc_kind in ('quotation', 'order')),
  number             text,
  doc_date           date          not null,
  valid_until        date,
  customer_id        uuid          not null references core.party (id),
  branch_id          uuid          not null references core.branch (id),
  warehouse_id       uuid          not null references core.warehouse (id),
  quotation_id       uuid          references sales.sales_order (id),
  price_list_id      uuid          references sales.price_list (id),
  currency           char(3)       not null references core.currency (code),
  exchange_rate      numeric(20,10) not null default 1,
  payment_terms_days int           not null default 0,
  status             text          not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'rejected', 'converted', 'confirmed', 'partially_delivered', 'delivered', 'invoiced', 'closed', 'cancelled')),
  subtotal           numeric(20,6) not null default 0,
  discount           numeric(20,6) not null default 0,
  tax_total          numeric(20,6) not null default 0,
  total              numeric(20,6) not null default 0,
  notes              text,
  custom             jsonb         not null default '{}',
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version            int           not null default 1
);
create index sales_order_customer_idx on sales.sales_order (customer_id, doc_date desc);
create table sales.sales_order_line (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  order_id      uuid          not null references sales.sales_order (id),
  sort_order    int           not null default 0,
  product_id    uuid          not null references inventory.product (id),
  description   text,
  uom_id        uuid          not null references inventory.uom (id),
  qty           numeric(20,6) not null check (qty > 0),
  unit_price    numeric(20,6) not null check (unit_price >= 0),
  discount_pct  numeric(9,4)  not null default 0 check (discount_pct between 0 and 100),
  tax_ids       uuid[]        not null default '{}',
  subtotal      numeric(20,6) not null,
  tax_amount    numeric(20,6) not null,
  total         numeric(20,6) not null,
  qty_delivered numeric(20,6) not null default 0,
  qty_invoiced  numeric(20,6) not null default 0
);

create table sales.delivery (
  id            uuid primary key default uuidv7(),
  company_id    uuid        not null references core.company (id),
  number        text,
  doc_date      date        not null,
  customer_id   uuid        not null references core.party (id),
  warehouse_id  uuid        not null references core.warehouse (id),
  order_id      uuid        references sales.sales_order (id),
  ship_to       text,
  carrier_name  text,
  carrier_id_number text,
  vehicle_plate text,
  status        text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  notes         text,
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version       int         not null default 1
);
create table sales.delivery_line (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  delivery_id   uuid          not null references sales.delivery (id),
  sort_order    int           not null default 0,
  order_line_id uuid          references sales.sales_order_line (id),
  product_id    uuid          not null references inventory.product (id),
  uom_id        uuid          not null references inventory.uom (id),
  qty           numeric(20,6) not null check (qty > 0),
  lot_code      text,
  serials       text[],
  cost_amount   numeric(20,6),
  qty_invoiced  numeric(20,6) not null default 0
);

create table sales.invoice (
  id                 uuid primary key default uuidv7(),
  company_id         uuid          not null references core.company (id),
  number             text,
  branch_id          uuid          not null references core.branch (id),
  warehouse_id       uuid          references core.warehouse (id),
  doc_date           date          not null,
  due_date           date          not null,
  customer_id        uuid          not null references core.party (id),
  order_id           uuid          references sales.sales_order (id),
  currency           char(3)       not null references core.currency (code),
  exchange_rate      numeric(20,10) not null default 1,
  payment_terms_days int           not null default 0,
  payment_method     text          not null default 'cash' check (payment_method in ('cash', 'transfer', 'check', 'card', 'credit', 'other')),
  subtotal           numeric(20,6) not null default 0,
  discount           numeric(20,6) not null default 0,
  tax_total          numeric(20,6) not null default 0,
  total              numeric(20,6) not null default 0,
  credited_amount    numeric(20,6) not null default 0,
  paid_amount        numeric(20,6) not null default 0,
  balance            numeric(20,6) not null default 0,
  payment_status     text          not null default 'open' check (payment_status in ('open', 'partial', 'paid')),
  cost_total         numeric(20,6),
  status             text          not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  notes              text,
  custom             jsonb         not null default '{}',
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version            int           not null default 1,
  check (due_date >= doc_date)
);
create unique index sales_invoice_number_uq on sales.invoice (company_id, number) where number is not null;
create index sales_invoice_open_idx on sales.invoice (company_id, customer_id, due_date) where status = 'posted' and balance > 0;
create table sales.invoice_line (
  id               uuid primary key default uuidv7(),
  company_id       uuid          not null references core.company (id),
  invoice_id       uuid          not null references sales.invoice (id),
  sort_order       int           not null default 0,
  product_id       uuid          references inventory.product (id),
  code             text,
  description      text          not null,
  uom_id           uuid          references inventory.uom (id),
  qty              numeric(20,6) not null check (qty > 0),
  unit_price       numeric(20,6) not null check (unit_price >= 0),
  discount_pct     numeric(9,4)  not null default 0 check (discount_pct between 0 and 100),
  discount         numeric(20,6) not null default 0,
  tax_ids          uuid[]        not null default '{}',
  subtotal         numeric(20,6) not null,
  tax_amount       numeric(20,6) not null,
  total            numeric(20,6) not null,
  order_line_id    uuid          references sales.sales_order_line (id),
  delivery_line_id uuid          references sales.delivery_line (id),
  cost_amount      numeric(20,6),
  qty_credited     numeric(20,6) not null default 0
);
create table sales.invoice_tax (
  id         uuid primary key default uuidv7(),
  company_id uuid          not null references core.company (id),
  invoice_id uuid          not null references sales.invoice (id),
  line_id    uuid          references sales.invoice_line (id),   -- null = document total by tax
  tax_id     uuid          not null references core.tax (id),
  code       text          not null,
  rate       numeric(9,6)  not null,
  base       numeric(20,6) not null,
  amount     numeric(20,6) not null
);

create table sales.credit_note (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  number       text,
  branch_id    uuid          not null references core.branch (id),
  invoice_id   uuid          not null references sales.invoice (id),
  customer_id  uuid          not null references core.party (id),
  doc_date     date          not null,
  reason       text          not null,
  return_stock boolean       not null default false,
  warehouse_id uuid          references core.warehouse (id),
  currency     char(3)       not null references core.currency (code),
  subtotal     numeric(20,6) not null default 0,
  tax_total    numeric(20,6) not null default 0,
  total        numeric(20,6) not null default 0,
  applied      numeric(20,6) not null default 0,   -- reduced the invoice balance
  unapplied    numeric(20,6) not null default 0,   -- customer credit (invoice was already paid)
  status       text          not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version      int           not null default 1
);
create unique index sales_credit_note_number_uq on sales.credit_note (company_id, number) where number is not null;
create table sales.credit_note_line (
  id              uuid primary key default uuidv7(),
  company_id      uuid          not null references core.company (id),
  credit_note_id  uuid          not null references sales.credit_note (id),
  sort_order      int           not null default 0,
  invoice_line_id uuid          references sales.invoice_line (id),
  product_id      uuid          references inventory.product (id),
  code            text,
  description     text          not null,
  uom_id          uuid          references inventory.uom (id),
  qty             numeric(20,6) not null check (qty > 0),
  unit_price      numeric(20,6) not null,
  discount_pct    numeric(9,4)  not null default 0,
  discount        numeric(20,6) not null default 0,
  tax_ids         uuid[]        not null default '{}',
  subtotal        numeric(20,6) not null,
  tax_amount      numeric(20,6) not null,
  total           numeric(20,6) not null
);
create table sales.credit_note_tax (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  credit_note_id uuid          not null references sales.credit_note (id),
  line_id        uuid          references sales.credit_note_line (id),
  tax_id         uuid          not null references core.tax (id),
  code           text          not null,
  rate           numeric(9,6)  not null,
  base           numeric(20,6) not null,
  amount         numeric(20,6) not null
);

create table sales.collection (
  id          uuid primary key default uuidv7(),
  company_id  uuid          not null references core.company (id),
  number      text          not null,
  customer_id uuid          not null references core.party (id),
  doc_date    date          not null,
  method      text          not null check (method in ('cash', 'transfer', 'check', 'card', 'withholding', 'other')),
  reference   text,
  currency    char(3)       not null references core.currency (code),
  amount      numeric(20,6) not null check (amount > 0),
  allocated   numeric(20,6) not null default 0,
  unallocated numeric(20,6) not null default 0,
  status      text          not null default 'posted' check (status in ('posted', 'voided')),
  notes       text,
  posted_at timestamptz not null default now(), posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version     int           not null default 1
);
create table sales.collection_allocation (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  collection_id uuid          not null references sales.collection (id),
  invoice_id    uuid          not null references sales.invoice (id),
  amount        numeric(20,6) not null check (amount > 0),
  allocated_at  date          not null,
  voided_at     timestamptz,
  created_at    timestamptz   not null default now(),
  created_by    uuid
);
create index collection_allocation_invoice_idx on sales.collection_allocation (invoice_id) where voided_at is null;

do $$
declare t text;
begin
  foreach t in array array['price_list', 'price_list_item', 'customer_profile', 'sales_order', 'sales_order_line', 'delivery', 'delivery_line',
    'invoice', 'invoice_line', 'invoice_tax', 'credit_note', 'credit_note_line', 'credit_note_tax', 'collection', 'collection_allocation'] loop
    perform core.enable_company_rls(('sales.' || t)::regclass);
  end loop;
  foreach t in array array['price_list', 'price_list_item', 'sales_order', 'delivery', 'invoice', 'credit_note', 'collection', 'collection_allocation'] loop
    perform core.enable_audit(('sales.' || t)::regclass);
  end loop;
end $$;
select core.enable_audit('sales.customer_profile', 'party_id');

grant select, insert, update on all tables in schema sales to erp_app;
grant delete on sales.price_list_item, sales.sales_order_line, sales.delivery_line, sales.invoice_line, sales.invoice_tax,
  sales.credit_note_line, sales.credit_note_tax to erp_app;

select core.enable_document_protection('sales.delivery', 'sales.delivery_line', 'delivery_id', '', 'qty_invoiced');
select core.enable_document_protection('sales.invoice', 'sales.invoice_line', 'invoice_id', 'credited_amount,paid_amount,balance,payment_status', 'qty_credited');
select core.enable_document_protection('sales.credit_note', 'sales.credit_note_line', 'credit_note_id');
select core.enable_document_protection('sales.collection', null, null, 'allocated,unallocated', '');
create trigger protect_posted_taxes before insert or update or delete on sales.invoice_tax
  for each row execute function core.protect_posted_lines('sales.invoice', 'invoice_id', '');
create trigger protect_posted_taxes before insert or update or delete on sales.credit_note_tax
  for each row execute function core.protect_posted_lines('sales.credit_note', 'credit_note_id', '');
