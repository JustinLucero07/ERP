-- =====================================================================================
-- Accounting: chart of accounts, cost centers, fiscal periods, posting matrix (roles, mappings, rules) and journal.
-- =====================================================================================
create schema if not exists accounting;
grant usage on schema accounting to erp_app;

create table accounting.account (
  id                   uuid primary key default uuidv7(),
  company_id           uuid        not null references core.company (id),
  code                 text        not null,
  name                 text        not null,
  parent_id            uuid        references accounting.account (id),
  level                smallint    not null default 1,
  -- asset | liability | equity | income | expense ; nature = normal balance side
  type                 text        not null check (type in ('asset', 'liability', 'equity', 'income', 'expense')),
  nature               text        not null check (nature in ('debit', 'credit')),
  is_postable          boolean     not null default true,
  requires_cost_center boolean     not null default false,
  requires_party       boolean     not null default false,
  is_cash              boolean     not null default false,
  cash_flow_category   text        check (cash_flow_category in ('operating', 'investing', 'financing')),
  is_active            boolean     not null default true,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1,
  unique (company_id, code)
);
create index account_parent_idx on accounting.account (parent_id);

create table accounting.cost_center (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  code       text    not null,
  name       text    not null,
  parent_id  uuid    references accounting.cost_center (id),
  branch_id  uuid    references core.branch (id),       -- default cost center of a branch
  is_active  boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique (company_id, code)
);
create unique index cost_center_branch_uq on accounting.cost_center (company_id, branch_id) where branch_id is not null;

create table accounting.fiscal_year (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  year       integer not null,
  start_date date    not null,
  end_date   date    not null,
  status     text    not null default 'open' check (status in ('open', 'closed')),
  closing_entry_id uuid,
  closed_at  timestamptz, closed_by uuid,
  unique (company_id, year)
);

create table accounting.period (
  id             uuid primary key default uuidv7(),
  company_id     uuid    not null references core.company (id),
  fiscal_year_id uuid    not null references accounting.fiscal_year (id),
  number         smallint not null,
  start_date     date    not null,
  end_date       date    not null,
  status         text    not null default 'open' check (status in ('open', 'closed')),
  closed_at      timestamptz, closed_by uuid,
  unique (company_id, start_date)
);
create index period_dates_idx on accounting.period (company_id, start_date, end_date);

-- Account roles used by posting rules (catalog per company so users can add their own).
create table accounting.account_role (
  company_id  uuid not null references core.company (id),
  code        text not null,
  name        text not null,
  description text,
  is_system   boolean not null default false,
  primary key (company_id, code)
);

-- role -> account, most specific scope wins (product > product_category > tax > party > bank_account > payment_method > warehouse > branch > default)
create table accounting.account_mapping (
  id          uuid primary key default uuidv7(),
  company_id  uuid not null references core.company (id),
  role        text not null,
  scope_type  text not null check (scope_type in ('default', 'product', 'product_category', 'tax', 'party', 'bank_account', 'payment_method', 'warehouse', 'branch')),
  scope_id    text not null default '',
  account_id  uuid not null references accounting.account (id),
  updated_at  timestamptz not null default now(), updated_by uuid,
  unique (company_id, role, scope_type, scope_id)
);

create table accounting.posting_rule (
  id          uuid primary key default uuidv7(),
  company_id  uuid    not null references core.company (id),
  event_type  text    not null,
  code        text    not null,
  name        text    not null,
  description text,
  definition  jsonb   not null,         -- { condition?, description?, lines: [...] }
  is_active   boolean not null default true,
  is_custom   boolean not null default false,
  sort_order  integer not null default 0,
  updated_at  timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, code)
);
create index posting_rule_event_idx on accounting.posting_rule (company_id, event_type) where is_active;

create table accounting.journal_entry (
  id               uuid primary key default uuidv7(),
  company_id       uuid        not null references core.company (id),
  number           text,
  entry_date       date        not null,
  period_id        uuid        references accounting.period (id),
  kind             text        not null default 'auto' check (kind in ('auto', 'manual', 'reversal', 'closing', 'opening')),
  status           text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  description      text        not null,
  reference        text,
  currency         char(3)     not null references core.currency (code),
  exchange_rate    numeric(20,10) not null default 1,
  total_debit      numeric(20,6) not null default 0,
  total_credit     numeric(20,6) not null default 0,
  branch_id        uuid        references core.branch (id),
  party_id         uuid        references core.party (id),
  source_entity    text,
  source_id        uuid,
  source_number    text,
  source_event_id  uuid,
  source_event_type text,
  posting_rule_id  uuid        references accounting.posting_rule (id),
  reversal_of      uuid        references accounting.journal_entry (id),
  reversed_by      uuid        references accounting.journal_entry (id),
  posted_at timestamptz, posted_by uuid,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version integer not null default 1
);
create unique index journal_entry_number_uq on accounting.journal_entry (company_id, number) where number is not null;
create unique index journal_entry_event_rule_uq on accounting.journal_entry (company_id, source_event_id, posting_rule_id) where source_event_id is not null and kind = 'auto';
create index journal_entry_source_idx on accounting.journal_entry (company_id, source_entity, source_id);
create index journal_entry_date_idx on accounting.journal_entry (company_id, entry_date);

create table accounting.journal_line (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  entry_id        uuid        not null references accounting.journal_entry (id),
  line_no         integer     not null,
  account_id      uuid        not null references accounting.account (id),
  description     text,
  debit           numeric(20,6) not null default 0 check (debit >= 0),
  credit          numeric(20,6) not null default 0 check (credit >= 0),
  amount_currency numeric(20,6),                 -- signed amount in the document currency when it differs from base
  currency        char(3),
  party_id        uuid references core.party (id),
  cost_center_id  uuid references accounting.cost_center (id),
  role            text,
  entry_date      date        not null,          -- denormalized for ledger queries
  posted          boolean     not null default false,
  check (debit = 0 or credit = 0)
);
create index journal_line_account_idx on accounting.journal_line (company_id, account_id, entry_date) where posted;
create index journal_line_entry_idx on accounting.journal_line (entry_id);
create index journal_line_party_idx on accounting.journal_line (company_id, party_id) where party_id is not null and posted;

-- Posting checks at database level: balanced, at least two lines, open period (except the year-closing entry). Lines are flagged `posted` for ledger queries.
create or replace function accounting.before_post_entry() returns trigger
  language plpgsql as $$
  declare d numeric; c numeric; n integer; closed boolean;
  begin
    if new.status = 'posted' and (tg_op = 'INSERT' or old.status = 'draft') then
      select coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*) into d, c, n from accounting.journal_line where entry_id = new.id;
      if n < 2 then raise exception 'El asiento necesita al menos dos líneas' using errcode = '23514'; end if;
      if d <> c then raise exception 'Asiento descuadrado: debe % / haber %', d, c using errcode = '23514'; end if;
      if d = 0 then raise exception 'Asiento sin valores' using errcode = '23514'; end if;
      select exists (select 1 from accounting.period p where p.company_id = new.company_id and new.entry_date between p.start_date and p.end_date and p.status = 'closed')
        into closed;
      if closed and new.kind <> 'closing' then raise exception 'El período contable de % está cerrado', new.entry_date using errcode = '55P04'; end if;
      new.total_debit := d; new.total_credit := c;
      update accounting.journal_line set posted = true, entry_date = new.entry_date where entry_id = new.id;
    end if;
    return new;
  end $$;
create trigger before_post_entry before insert or update on accounting.journal_entry for each row execute function accounting.before_post_entry();

do $$
declare t text;
begin
  foreach t in array array['account', 'cost_center', 'fiscal_year', 'period', 'account_role', 'account_mapping', 'posting_rule', 'journal_entry', 'journal_line'] loop
    perform core.enable_company_rls(('accounting.' || t)::regclass);
  end loop;
  foreach t in array array['account', 'cost_center', 'fiscal_year', 'period', 'account_mapping', 'posting_rule', 'journal_entry'] loop
    perform core.enable_audit(('accounting.' || t)::regclass);
  end loop;
end $$;

grant select, insert, update on all tables in schema accounting to erp_app;
grant delete on accounting.journal_line, accounting.account_mapping to erp_app;

-- posted entries are immutable (only reversed); posted lines too (except the `posted` flag set by the trigger above)
select core.enable_document_protection('accounting.journal_entry', 'accounting.journal_line', 'entry_id', 'reversed_by,total_debit,total_credit,number,period_id,posted_at,posted_by', 'posted,entry_date');
