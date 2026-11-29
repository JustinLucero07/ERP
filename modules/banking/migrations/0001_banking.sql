-- =====================================================================================
-- Banking: bank accounts and cash boxes, movements (own, transfers, payments/collections), statements and reconciliation.
-- The ledger account of each bank account lives in the accounting matrix (role `cash`, scope bank_account).
-- =====================================================================================
create schema if not exists banking;
grant usage on schema banking to erp_app;

create table banking.bank_account (
  id             uuid primary key default uuidv7(),
  company_id     uuid    not null references core.company (id),
  kind           text    not null check (kind in ('bank', 'cash')),
  code           text    not null,
  name           text    not null,
  bank_name      text,
  account_number text,
  account_type   text    check (account_type in ('checking', 'savings')),
  currency       char(3) not null references core.currency (code),
  branch_id      uuid    references core.branch (id),
  next_check_number integer,
  is_active      boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, code)
);

create table banking.bank_movement (
  id                     uuid primary key default uuidv7(),
  company_id             uuid          not null references core.company (id),
  bank_account_id        uuid          not null references banking.bank_account (id),
  number                 text          not null,
  movement_date          date          not null,
  kind                   text          not null check (kind in ('opening', 'deposit', 'withdrawal', 'charge', 'interest', 'check', 'transfer_in', 'transfer_out', 'collection', 'payment', 'other')),
  amount                 numeric(20,6) not null check (amount <> 0),   -- + money in, − money out
  description            text          not null,
  reference              text,
  check_number           text,
  party_id               uuid          references core.party (id),
  counterpart_account_id uuid,                                         -- ledger account (accounting) for own movements
  transfer_id            uuid,
  source_entity          text,
  source_id              uuid,
  status                 text          not null default 'posted' check (status in ('posted', 'voided')),
  statement_line_id      uuid,
  reconciled_at          timestamptz,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, number)
);
create index bank_movement_account_idx on banking.bank_movement (bank_account_id, movement_date) where status = 'posted';
create index bank_movement_source_idx on banking.bank_movement (company_id, source_entity, source_id);
create index bank_movement_transfer_idx on banking.bank_movement (transfer_id) where transfer_id is not null;

create table banking.bank_statement (
  id              uuid primary key default uuidv7(),
  company_id      uuid          not null references core.company (id),
  bank_account_id uuid          not null references banking.bank_account (id),
  period_from     date          not null,
  period_to       date          not null,
  opening_balance numeric(20,6) not null,
  closing_balance numeric(20,6) not null,
  status          text          not null default 'open' check (status in ('open', 'reconciled')),
  reconciled_at   timestamptz, reconciled_by uuid,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), version integer not null default 1
);

create table banking.bank_statement_line (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  statement_id uuid          not null references banking.bank_statement (id),
  line_no      integer       not null,
  line_date    date          not null,
  description  text          not null,
  reference    text,
  amount       numeric(20,6) not null,
  movement_id  uuid          references banking.bank_movement (id)
);
create unique index statement_line_movement_uq on banking.bank_statement_line (movement_id) where movement_id is not null;

do $$
declare t text;
begin
  foreach t in array array['bank_account', 'bank_movement', 'bank_statement', 'bank_statement_line'] loop
    perform core.enable_company_rls(('banking.' || t)::regclass);
  end loop;
  foreach t in array array['bank_account', 'bank_movement', 'bank_statement'] loop
    perform core.enable_audit(('banking.' || t)::regclass);
  end loop;
end $$;
grant select, insert, update on all tables in schema banking to erp_app;

-- posted movements are immutable except for reconciliation links and voiding
select core.enable_document_protection('banking.bank_movement', null, null, 'statement_line_id,reconciled_at', '');
