-- Sales debit notes (nota de débito, SRI 05): charges added to an issued invoice after the fact (late-payment interest,
-- collection costs, price differences). They raise the invoice balance, so collections and aging work unchanged.
alter table sales.invoice add column debited_amount numeric(20,6) not null default 0;

create table sales.debit_note (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  number       text,
  branch_id    uuid          not null references core.branch (id),
  invoice_id   uuid          not null references sales.invoice (id),
  customer_id  uuid          not null references core.party (id),
  doc_date     date          not null,
  reason       text          not null,
  currency     char(3)       not null references core.currency (code),
  subtotal     numeric(20,6) not null default 0,
  tax_total    numeric(20,6) not null default 0,
  total        numeric(20,6) not null default 0,
  status       text          not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version      int           not null default 1
);
create unique index sales_debit_note_number_uq on sales.debit_note (company_id, number) where number is not null;
create index sales_debit_note_invoice_idx on sales.debit_note (invoice_id);
create table sales.debit_note_line (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  debit_note_id uuid          not null references sales.debit_note (id),
  sort_order    int           not null default 0,
  description   text          not null,
  amount        numeric(20,6) not null check (amount > 0),
  tax_ids       uuid[]        not null default '{}',
  subtotal      numeric(20,6) not null,
  tax_amount    numeric(20,6) not null,
  total         numeric(20,6) not null
);
create table sales.debit_note_tax (
  id            uuid primary key default uuidv7(),
  company_id    uuid          not null references core.company (id),
  debit_note_id uuid          not null references sales.debit_note (id),
  line_id       uuid          references sales.debit_note_line (id),
  tax_id        uuid          not null references core.tax (id),
  code          text          not null,
  rate          numeric(9,6)  not null,
  base          numeric(20,6) not null,
  amount        numeric(20,6) not null
);

do $$
declare t text;
begin
  foreach t in array array['debit_note', 'debit_note_line', 'debit_note_tax'] loop
    perform core.enable_company_rls(('sales.' || t)::regclass);
  end loop;
end $$;
select core.enable_audit('sales.debit_note');
grant select, insert, update on sales.debit_note, sales.debit_note_line, sales.debit_note_tax to erp_app;
grant delete on sales.debit_note_line, sales.debit_note_tax to erp_app;

select core.enable_document_protection('sales.debit_note', 'sales.debit_note_line', 'debit_note_id');
create trigger protect_posted_taxes before insert or update or delete on sales.debit_note_tax
  for each row execute function core.protect_posted_lines('sales.debit_note', 'debit_note_id', '');
-- the invoice balance now also moves with debit notes
select core.enable_document_protection('sales.invoice', 'sales.invoice_line', 'invoice_id', 'credited_amount,debited_amount,paid_amount,balance,payment_status', 'qty_credited');
