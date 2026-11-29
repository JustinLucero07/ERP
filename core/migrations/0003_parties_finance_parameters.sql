-- =====================================================================================
-- Parties (customers, suppliers, employees, ...), exchange rates, generic taxes, effective-dated parameters.
-- =====================================================================================

create table core.party (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  kind       text        not null check (kind in ('person', 'organization')),
  id_type    text        not null check (id_type in ('tax_id', 'national_id', 'passport', 'foreign_id', 'final_consumer')),
  id_number  text        not null,
  legal_name text        not null,
  trade_name text,
  email      text,
  phone      text,
  website    text,
  tags       text[]      not null default '{}',
  notes      text,
  custom     jsonb       not null default '{}',
  status     text        not null default 'active' check (status in ('active', 'inactive', 'blocked')),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  version    int         not null default 1
);
create unique index party_identification_uq on core.party (company_id, id_type, id_number) where deleted_at is null;
create index party_name_trgm on core.party using gin (legal_name gin_trgm_ops);
create index party_custom_gin on core.party using gin (custom jsonb_path_ops);
select core.enable_company_rls('core.party');
select core.enable_audit('core.party');
grant select, insert, update on core.party to erp_app;

create table core.party_role (
  party_id   uuid not null references core.party (id),
  company_id uuid not null references core.company (id),
  role_code  text not null,
  since      date not null default current_date,
  primary key (party_id, role_code)
);
create index party_role_code_idx on core.party_role (company_id, role_code);
select core.enable_company_rls('core.party_role');
select core.enable_audit('core.party_role', 'party_id');
grant select, insert, delete on core.party_role to erp_app;

create table core.party_address (
  id           uuid primary key default uuidv7(),
  party_id     uuid        not null references core.party (id),
  company_id   uuid        not null references core.company (id),
  kind         text        not null default 'main' check (kind in ('main', 'billing', 'shipping', 'other')),
  line1        text        not null,
  line2        text,
  city         text,
  region       text,
  country_code char(2),
  postal_code  text,
  is_default   boolean     not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index party_address_party_idx on core.party_address (party_id);
select core.enable_company_rls('core.party_address');
select core.enable_audit('core.party_address');
grant select, insert, update on core.party_address to erp_app;

create table core.party_contact (
  id         uuid primary key default uuidv7(),
  party_id   uuid        not null references core.party (id),
  company_id uuid        not null references core.company (id),
  name       text        not null,
  position   text,
  email      text,
  phone      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index party_contact_party_idx on core.party_contact (party_id);
select core.enable_company_rls('core.party_contact');
select core.enable_audit('core.party_contact');
grant select, insert, update on core.party_contact to erp_app;

-- ---------- Exchange rates ----------
create table core.exchange_rate (
  id         uuid primary key default uuidv7(),
  company_id uuid          not null references core.company (id),
  from_code  char(3)       not null references core.currency (code),
  to_code    char(3)       not null references core.currency (code),
  rate_date  date          not null,
  rate       numeric(20,10) not null check (rate > 0),
  created_at timestamptz   not null default now(),
  created_by uuid,
  check (from_code <> to_code),
  unique (company_id, from_code, to_code, rate_date)
);
select core.enable_company_rls('core.exchange_rate');
select core.enable_audit('core.exchange_rate');
grant select, insert, update on core.exchange_rate to erp_app;

-- ---------- Generic taxes (localizations seed and enrich them via loc_data) ----------
create table core.tax (
  id                    uuid primary key default uuidv7(),
  company_id            uuid         not null references core.company (id),
  code                  text         not null,
  name                  text         not null,
  kind                  text         not null check (kind in ('vat', 'excise', 'withholding_income', 'withholding_vat', 'other')),
  rate                  numeric(9,6) not null check (rate >= 0),
  calc_base             text         not null default 'subtotal' check (calc_base in ('subtotal', 'subtotal_plus_excise', 'tax_amount', 'fixed_per_unit')),
  is_included_in_price  boolean      not null default false,
  valid_from            date         not null default '2000-01-01',
  valid_to              date,
  loc_data              jsonb        not null default '{}',
  is_active             boolean      not null default true,
  created_at            timestamptz  not null default now(),
  created_by            uuid,
  updated_at            timestamptz  not null default now(),
  updated_by            uuid,
  deleted_at            timestamptz,
  deleted_by            uuid,
  version               int          not null default 1,
  check (valid_to is null or valid_to >= valid_from)
);
create unique index tax_code_uq on core.tax (company_id, code) where deleted_at is null;
select core.enable_company_rls('core.tax');
select core.enable_audit('core.tax');
grant select, insert, update on core.tax to erp_app;

create table core.tax_group (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  code       text        not null,
  name       text        not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  version    int         not null default 1
);
create unique index tax_group_code_uq on core.tax_group (company_id, code) where deleted_at is null;
select core.enable_company_rls('core.tax_group');
select core.enable_audit('core.tax_group');
grant select, insert, update on core.tax_group to erp_app;

create table core.tax_group_item (
  tax_group_id uuid not null references core.tax_group (id),
  tax_id       uuid not null references core.tax (id),
  company_id   uuid not null references core.company (id),
  sort_order   int  not null default 0,
  primary key (tax_group_id, tax_id)
);
select core.enable_company_rls('core.tax_group_item');
select core.enable_audit('core.tax_group_item', 'tax_group_id');
grant select, insert, delete on core.tax_group_item to erp_app;

-- ---------- Effective-dated parameters ----------
-- company_id NULL = global value provided by a localization; a company row overrides it for its validity range.
create table core.parameter (
  id         uuid primary key default uuidv7(),
  company_id uuid        references core.company (id),
  namespace  text        not null,
  key        text        not null,
  value      jsonb       not null,
  valid_from date        not null,
  valid_to   date,
  source     text        not null default 'user' check (source in ('localization', 'user')),
  created_at timestamptz not null default now(),
  created_by uuid,
  check (valid_to is null or valid_to >= valid_from),
  exclude using gist (
    (coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    namespace with =, key with =,
    daterange(valid_from, valid_to, '[]') with &&
  )
);
create index parameter_lookup_idx on core.parameter (namespace, key, valid_from desc);
alter table core.parameter enable row level security;
create policy parameter_read on core.parameter for select
  using (company_id is null or company_id = any(core.current_company_ids()) or core.is_system());
create policy parameter_write on core.parameter for all
  using (company_id = any(core.current_company_ids()) or core.is_system())
  with check (company_id = any(core.current_company_ids()) or core.is_system());
select core.enable_audit('core.parameter');
grant select, insert, update on core.parameter to erp_app;
