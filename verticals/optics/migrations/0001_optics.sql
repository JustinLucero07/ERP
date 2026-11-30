-- =====================================================================================
-- Optics, health and clinics vertical: patients, practitioners and their schedules, appointment types, agenda,
-- configurable clinical records (templates → encounters, signed encounters are immutable and corrected with addenda),
-- optical and medication prescriptions, laboratory orders. Patients and practitioners are core parties; consultations
-- and eyeglasses are invoiced through SalesPort.
-- =====================================================================================
create schema if not exists clinic;
grant usage on schema clinic to erp_app;

create table clinic.patient (
  id                uuid primary key default uuidv7(),
  company_id        uuid        not null references core.company (id),
  party_id          uuid        not null references core.party (id),
  record_number     text        not null,                 -- clinical record number (HC-000001)
  birth_date        date,
  sex               text        check (sex in ('female', 'male', 'other')),
  blood_type        text,
  allergies         text,
  occupation        text,
  emergency_contact text,
  insurance         text,
  notes             text,
  is_active         boolean     not null default true,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, party_id), unique (company_id, record_number)
);

create table clinic.practitioner (
  id             uuid primary key default uuidv7(),
  company_id     uuid    not null references core.company (id),
  party_id       uuid    not null references core.party (id),
  user_id        uuid    references core.user_account (id),
  code           text    not null,
  specialty      text    not null,
  license_number text,                                      -- professional registration
  color          text    not null default '#0e5a6b',
  is_active      boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique (company_id, code), unique (company_id, party_id)
);

create table clinic.practitioner_schedule (
  id              uuid primary key default uuidv7(),
  company_id      uuid    not null references core.company (id),
  practitioner_id uuid    not null references clinic.practitioner (id),
  weekday         integer not null check (weekday between 1 and 7),   -- ISO: 1 = Monday
  start_time      text    not null check (start_time ~ '^\d{2}:\d{2}$'),
  end_time        text    not null check (end_time ~ '^\d{2}:\d{2}$' and end_time > start_time)
);

create table clinic.record_template (
  id         uuid primary key default uuidv7(),
  company_id uuid    not null references core.company (id),
  code       text    not null,
  name       text    not null,
  specialty  text,
  sections   jsonb   not null default '[]',   -- [{key, title, fields: [{key, label, type, unit?, options?, required?, min?, max?}]}]
  is_active  boolean not null default true,
  version    integer not null default 1,
  unique (company_id, code)
);

create table clinic.appointment_type (
  id                 uuid primary key default uuidv7(),
  company_id         uuid    not null references core.company (id),
  code               text    not null,
  name               text    not null,
  minutes            integer not null default 30 check (minutes between 5 and 480),
  service_product_id uuid,                                        -- inventory product (service) used to invoice
  record_template_id uuid    references clinic.record_template (id),
  color              text,
  is_active          boolean not null default true,
  unique (company_id, code)
);

create table clinic.appointment (
  id                  uuid primary key default uuidv7(),
  company_id          uuid        not null references core.company (id),
  patient_id          uuid        not null references clinic.patient (id),
  practitioner_id     uuid        not null references clinic.practitioner (id),
  appointment_type_id uuid        not null references clinic.appointment_type (id),
  starts_at           timestamptz not null,
  ends_at             timestamptz not null check (ends_at > starts_at),
  status              text        not null default 'scheduled' check (status in ('scheduled', 'confirmed', 'attended', 'no_show', 'cancelled')),
  reason              text,
  notes               text,
  cancel_reason       text,
  invoice_id          uuid,
  invoice_number      text,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1
);
create index on clinic.appointment (company_id, practitioner_id, starts_at);
create index on clinic.appointment (company_id, patient_id, starts_at);

create table clinic.encounter (
  id                 uuid primary key default uuidv7(),
  company_id         uuid        not null references core.company (id),
  patient_id         uuid        not null references clinic.patient (id),
  practitioner_id    uuid        not null references clinic.practitioner (id),
  appointment_id     uuid        references clinic.appointment (id),
  template_id        uuid        not null references clinic.record_template (id),
  template_version   integer     not null,
  template_snapshot  jsonb       not null,               -- sections as they were when the encounter was written
  encounter_date     date        not null,
  chief_complaint    text,
  values             jsonb       not null default '{}',
  diagnosis_code     text,                               -- e.g. ICD-10, configurable
  diagnosis          text,
  plan               text,
  status             text        not null default 'draft' check (status in ('draft', 'signed')),
  signed_at          timestamptz,
  signed_by          uuid,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1
);
create index on clinic.encounter (company_id, patient_id, encounter_date);

create table clinic.encounter_addendum (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  encounter_id uuid        not null references clinic.encounter (id),
  text         text        not null,
  created_at   timestamptz not null default now(),
  created_by   uuid
);

create table clinic.prescription (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  number          text        not null,
  kind            text        not null check (kind in ('optical', 'medication')),
  patient_id      uuid        not null references clinic.patient (id),
  practitioner_id uuid        not null references clinic.practitioner (id),
  encounter_id    uuid        references clinic.encounter (id),
  issued_date     date        not null,
  valid_until     date,
  optical         jsonb,          -- {od: {sphere, cylinder, axis, add, prism, va}, oi: {...}, pd, lensType, use}
  items           jsonb       not null default '[]',   -- medications: [{drug, presentation, dose, frequency, duration, instructions}]
  notes           text,
  status          text        not null default 'active' check (status in ('active', 'voided')),
  void_reason     text,
  created_at timestamptz not null default now(), created_by uuid,
  unique (company_id, number)
);

create table clinic.lab_order (
  id              uuid primary key default uuidv7(),
  company_id      uuid          not null references core.company (id),
  number          text          not null,
  kind            text          not null check (kind in ('optical', 'clinical')),
  patient_id      uuid          not null references clinic.patient (id),
  practitioner_id uuid          references clinic.practitioner (id),
  prescription_id uuid          references clinic.prescription (id),
  encounter_id    uuid          references clinic.encounter (id),
  lab_party_id    uuid          references core.party (id),        -- external laboratory (supplier)
  order_date      date          not null,
  due_date        date,
  items           jsonb         not null default '[]',   -- optical: [{kind: frame|lens|treatment, description, productId?}], clinical: [{exam, notes}]
  instructions    text,
  status          text          not null default 'draft' check (status in ('draft', 'sent', 'received', 'delivered', 'cancelled')),
  lab_cost        numeric(20,6),
  results         text,
  sent_at timestamptz, received_at timestamptz, delivered_at timestamptz, cancel_reason text,
  invoice_id      uuid,
  invoice_number  text,
  collection_id   uuid,
  created_at timestamptz not null default now(), created_by uuid, updated_at timestamptz not null default now(), updated_by uuid, version integer not null default 1,
  unique (company_id, number)
);

-- signed encounters are immutable at the database level too
create function clinic.protect_signed_encounter() returns trigger language plpgsql as $$
begin
  if old.status = 'signed' then
    raise exception 'La atención % está firmada: agregue una adenda', old.id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger encounter_signed_immutable before update on clinic.encounter for each row execute function clinic.protect_signed_encounter();

do $$
declare t text;
begin
  foreach t in array array['patient', 'practitioner', 'practitioner_schedule', 'record_template', 'appointment_type', 'appointment', 'encounter', 'encounter_addendum', 'prescription', 'lab_order'] loop
    perform core.enable_company_rls(('clinic.' || t)::regclass);
  end loop;
  foreach t in array array['patient', 'practitioner', 'record_template', 'appointment_type', 'appointment', 'encounter', 'encounter_addendum', 'prescription', 'lab_order'] loop
    perform core.enable_audit(('clinic.' || t)::regclass, 'id', 'company_id', '');
  end loop;
end $$;
grant select, insert, update on all tables in schema clinic to erp_app;
grant delete on clinic.practitioner_schedule to erp_app;
