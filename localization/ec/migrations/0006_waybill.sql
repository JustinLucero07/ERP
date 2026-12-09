-- Guía de remisión (SRI 06): goods in transit with their carrier, recipients and supporting invoices.
create table loc_ec.waybill (
  id                uuid primary key default uuidv7(),
  company_id        uuid        not null references core.company (id),
  number            text,
  branch_id         uuid        not null references core.branch (id),
  status            text        not null default 'draft' check (status in ('draft', 'posted', 'voided')),
  issue_date        date        not null,
  start_date        date        not null,
  end_date          date        not null,
  departure_address text        not null,
  carrier_party_id  uuid        references core.party (id),
  carrier_id_type   text        not null check (carrier_id_type in ('tax_id', 'national_id', 'passport', 'foreign_id')),
  carrier_id_number text        not null,
  carrier_name      text        not null,
  plate             text        not null,
  source_kind       text        not null default 'manual' check (source_kind in ('manual', 'delivery', 'invoice')),
  source_id         uuid,
  notes             text,
  posted_at timestamptz, posted_by uuid, voided_at timestamptz, voided_by uuid, void_reason text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid,
  version           int         not null default 1,
  check (end_date >= start_date)
);
create unique index waybill_number_uq on loc_ec.waybill (company_id, number) where number is not null;
create index waybill_source_idx on loc_ec.waybill (company_id, source_kind, source_id) where source_id is not null;

create table loc_ec.waybill_recipient (
  id                    uuid primary key default uuidv7(),
  company_id            uuid not null references core.company (id),
  waybill_id            uuid not null references loc_ec.waybill (id),
  sort_order            int  not null default 0,
  party_id              uuid references core.party (id),
  id_number             text not null,
  name                  text not null,
  address               text not null,
  reason                text not null,
  route                 text,
  dest_establishment    char(3),
  support_number        text,
  support_date          date,
  support_authorization text
);
create table loc_ec.waybill_line (
  id           uuid primary key default uuidv7(),
  company_id   uuid          not null references core.company (id),
  waybill_id   uuid          not null references loc_ec.waybill (id),
  recipient_id uuid          not null references loc_ec.waybill_recipient (id),
  sort_order   int           not null default 0,
  product_id   uuid,
  code         text,
  aux_code     text,
  description  text          not null,
  qty          numeric(20,6) not null check (qty > 0)
);

do $$
declare t text;
begin
  foreach t in array array['waybill', 'waybill_recipient', 'waybill_line'] loop
    perform core.enable_company_rls(('loc_ec.' || t)::regclass);
  end loop;
end $$;
select core.enable_audit('loc_ec.waybill');
grant select, insert, update on loc_ec.waybill, loc_ec.waybill_recipient, loc_ec.waybill_line to erp_app;
grant delete on loc_ec.waybill_recipient, loc_ec.waybill_line to erp_app;
select core.enable_document_protection('loc_ec.waybill', 'loc_ec.waybill_line', 'waybill_id');
create trigger protect_posted_recipients before insert or update or delete on loc_ec.waybill_recipient
  for each row execute function core.protect_posted_lines('loc_ec.waybill', 'waybill_id', '');
