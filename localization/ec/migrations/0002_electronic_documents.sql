-- Electronic documents (comprobantes electrónicos) issued to the SRI and the company's signing certificate.
create schema if not exists loc_ec;
grant usage on schema loc_ec to erp_app;

-- One active signing certificate (.p12) per company. The file and its password are encrypted by the application
-- (AES-256-GCM with SECRETS_KEY); the database never sees them in clear text.
create table loc_ec.certificate (
  company_id      uuid primary key references core.company (id),
  subject         text        not null,
  issuer          text        not null,
  serial_number   text        not null,
  valid_from      timestamptz not null,
  valid_to        timestamptz not null,
  p12_sealed      text        not null,
  password_sealed text        not null,
  uploaded_at     timestamptz not null default now(),
  uploaded_by     uuid,
  version         integer     not null default 1
);

create table loc_ec.edocument (
  id                   uuid primary key default uuidv7(),
  company_id           uuid        not null references core.company (id),
  doc_type             text        not null check (doc_type in ('01', '04', '05', '06', '07')),
  source_entity        text        not null,
  source_id            uuid        not null,
  number               text        not null,
  issue_date           date        not null,
  access_key           char(49)    not null unique,
  environment          char(1)     not null check (environment in ('1', '2')),
  status               text        not null default 'pending'
                       check (status in ('pending', 'signed', 'sent', 'authorized', 'rejected', 'error')),
  recipient_id_number  text,
  recipient_name       text,
  recipient_email      text,
  total                numeric(20,6) not null default 0,
  xml_unsigned         text        not null,
  xml_signed           text,
  authorization_number text,
  authorized_at        timestamptz,
  messages             jsonb       not null default '[]',
  attempts             integer     not null default 0,
  last_attempt_at      timestamptz,
  snapshot             jsonb       not null,
  emailed_to           text,
  emailed_at           timestamptz,
  source_voided_at     timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  version              integer     not null default 1,
  unique (company_id, source_entity, source_id)
);
create index edocument_status_idx on loc_ec.edocument (company_id, status, issue_date desc);
create index edocument_number_idx on loc_ec.edocument (company_id, doc_type, number);

select core.enable_company_rls('loc_ec.certificate');
select core.enable_company_rls('loc_ec.edocument');
select core.enable_audit('loc_ec.certificate', 'company_id', 'company_id', 'p12_sealed,password_sealed');
select core.enable_audit('loc_ec.edocument', 'id', 'company_id', 'xml_unsigned,xml_signed,snapshot,messages,attempts,last_attempt_at');
grant select, insert, update on all tables in schema loc_ec to erp_app;
