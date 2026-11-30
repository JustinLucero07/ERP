-- =====================================================================================
-- Real estate vertical: properties, leases (deposit, yearly increase, late fees), sales on installments (amortization),
-- installments and recurring billing through SalesPort, maintenance requests. Tenants, buyers, owners and suppliers are core parties.
-- =====================================================================================
create schema if not exists real_estate;
grant usage on schema real_estate to erp_app;

create table real_estate.property (
  id             uuid primary key default uuidv7(),
  company_id     uuid          not null references core.company (id),
  code           text          not null,
  name           text          not null,
  kind           text          not null check (kind in ('building', 'project', 'house', 'apartment', 'office', 'store', 'land', 'warehouse', 'parking')),
  parent_id      uuid          references real_estate.property (id),
  address        text,
  area           numeric(14,2),
  bedrooms       integer,
  bathrooms      numeric(4,1),
  parking_spots  integer,
  cadastral_code text,
  owner_party_id uuid          references core.party (id),           -- for properties managed on behalf of third parties
  status         text          not null default 'available' check (status in ('available', 'reserved', 'rented', 'sold', 'inactive')),
  list_price     numeric(20,6),
  rent_price     numeric(20,6),
  notes          text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, code)
);

create table real_estate.lease (
  id                     uuid primary key default uuidv7(),
  company_id             uuid          not null references core.company (id),
  number                 text          not null,
  property_id            uuid          not null references real_estate.property (id),
  tenant_id              uuid          not null references core.party (id),
  start_date             date          not null,
  end_date               date          not null check (end_date >= start_date),
  rent                   numeric(20,6) not null check (rent > 0),
  billing_product_id     uuid          not null,          -- service product; its taxes decide the VAT of the rent
  payment_terms_days     integer       not null default 5,
  deposit_amount         numeric(20,6) not null default 0,
  deposit_collection_id  uuid,
  deposit_collected_at   date,
  increase_pct           numeric(8,4)  not null default 0,
  increase_every_months  integer       not null default 12 check (increase_every_months between 1 and 120),
  late_fee_pct           numeric(8,4)  not null default 0,
  late_grace_days        integer       not null default 0,
  late_fee_product_id    uuid,
  status                 text          not null default 'draft' check (status in ('draft', 'active', 'ended', 'terminated')),
  terminated_at          date,
  termination_reason     text,
  notes                  text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, number)
);

create table real_estate.sale_contract (
  id                   uuid primary key default uuidv7(),
  company_id           uuid          not null references core.company (id),
  number               text          not null,
  property_id          uuid          not null references real_estate.property (id),
  buyer_id             uuid          not null references core.party (id),
  contract_date        date          not null,
  price                numeric(20,6) not null check (price > 0),
  down_payment         numeric(20,6) not null default 0,
  installments         integer       not null default 0 check (installments between 0 and 600),
  annual_rate          numeric(8,4)  not null default 0,
  first_due_date       date,
  every_months         integer       not null default 1 check (every_months between 1 and 12),
  billing_product_id   uuid          not null,
  interest_product_id  uuid,
  payment_terms_days   integer       not null default 5,
  late_fee_pct         numeric(8,4)  not null default 0,
  late_grace_days      integer       not null default 0,
  late_fee_product_id  uuid,
  status               text          not null default 'draft' check (status in ('draft', 'active', 'paid', 'cancelled')),
  cancel_reason        text,
  notes                text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, number)
);

create table real_estate.installment (
  id                  uuid primary key default uuidv7(),
  company_id          uuid          not null references core.company (id),
  contract_kind       text          not null check (contract_kind in ('lease', 'sale')),
  contract_id         uuid          not null,
  seq                 integer       not null,
  due_date            date          not null,
  period_start        date,
  period_end          date,
  amount              numeric(20,6) not null,
  principal           numeric(20,6) not null,
  interest            numeric(20,6) not null default 0,
  status              text          not null default 'pending' check (status in ('pending', 'invoiced', 'cancelled')),
  invoice_id          uuid,
  invoice_number      text,
  late_fee_invoice_id uuid,
  late_fee_amount     numeric(20,6),
  unique (contract_kind, contract_id, seq)
);
create index on real_estate.installment (company_id, status, due_date);

create table real_estate.maintenance_request (
  id                uuid primary key default uuidv7(),
  company_id        uuid          not null references core.company (id),
  number            text          not null,
  property_id       uuid          not null references real_estate.property (id),
  lease_id          uuid          references real_estate.lease (id),
  title             text          not null,
  description       text,
  priority          text          not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status            text          not null default 'open' check (status in ('open', 'in_progress', 'done', 'cancelled')),
  supplier_party_id uuid          references core.party (id),
  reported_date     date          not null,
  completed_date    date,
  cost              numeric(20,6),
  charge_to         text          not null default 'company' check (charge_to in ('tenant', 'owner', 'company')),
  invoice_id        uuid,
  invoice_number    text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, number)
);

do $$
declare t text;
begin
  foreach t in array array['property', 'lease', 'sale_contract', 'installment', 'maintenance_request'] loop
    perform core.enable_company_rls(('real_estate.' || t)::regclass);
    perform core.enable_audit(('real_estate.' || t)::regclass, 'id', 'company_id', '');
  end loop;
end $$;
grant select, insert, update on all tables in schema real_estate to erp_app;
