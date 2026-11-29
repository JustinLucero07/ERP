-- =====================================================================================
-- Metadata engine: custom fields, document numbering, workflows & approvals, rules, templates,
-- attachments, notifications, webhooks and API keys.
-- =====================================================================================

-- ---------- Custom fields ----------
create table core.custom_field_def (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  entity          text        not null,
  key             text        not null check (key ~ '^[a-z][a-z0-9_]{0,49}$'),
  label           jsonb       not null,
  type            text        not null check (type in ('text', 'long_text', 'number', 'money', 'date', 'datetime', 'boolean', 'select', 'multiselect', 'file', 'relation')),
  required        boolean     not null default false,
  default_value   jsonb,
  options         jsonb       not null default '[]',
  validation      jsonb       not null default '{}',
  relation_entity text,
  group_name      text,
  sort_order      int         not null default 0,
  visible_in_list boolean     not null default false,
  filterable      boolean     not null default false,
  is_active       boolean     not null default true,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  version         int         not null default 1,
  unique (company_id, entity, key)
);
select core.enable_company_rls('core.custom_field_def');
select core.enable_audit('core.custom_field_def');
grant select, insert, update on core.custom_field_def to erp_app;

-- ---------- Document types & numbering ----------
create table core.document_type (
  id                  uuid primary key default uuidv7(),
  company_id          uuid        not null references core.company (id),
  entity              text        not null,
  code                text        not null,
  name                text        not null,
  default_template_id uuid,
  settings            jsonb       not null default '{}',
  is_active           boolean     not null default true,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  deleted_at          timestamptz,
  deleted_by          uuid,
  version             int         not null default 1
);
create unique index document_type_code_uq on core.document_type (company_id, code) where deleted_at is null;
select core.enable_company_rls('core.document_type');
select core.enable_audit('core.document_type');
grant select, insert, update on core.document_type to erp_app;

create table core.document_series (
  id               uuid primary key default uuidv7(),
  company_id       uuid        not null references core.company (id),
  document_type_id uuid        not null references core.document_type (id),
  branch_id        uuid        references core.branch (id),
  code             text        not null,
  emission_point   text,
  pattern          text        not null,
  next_number      bigint      not null default 1 check (next_number > 0),
  range_end        bigint,
  gapless          boolean     not null default true,
  is_default       boolean     not null default false,
  is_active        boolean     not null default true,
  valid_from       date,
  valid_to         date,
  created_at       timestamptz not null default now(),
  created_by       uuid,
  updated_at       timestamptz not null default now(),
  updated_by       uuid,
  version          int         not null default 1,
  unique (document_type_id, code)
);
-- at most one default series per document type and branch (null branch = whole company)
create unique index document_series_default_uq on core.document_series (document_type_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid)) where is_default and is_active;
select core.enable_company_rls('core.document_series');
select core.enable_audit('core.document_series');
grant select, insert, update on core.document_series to erp_app;

alter table core.party add column code text;
create unique index party_code_uq on core.party (company_id, code) where code is not null and deleted_at is null;

-- ---------- Workflows ----------
-- states/transitions are a validated JSON document (edited and versioned as a whole)
create table core.workflow_def (
  id            uuid primary key default uuidv7(),
  company_id    uuid        not null references core.company (id),
  entity        text        not null,
  code          text        not null,
  name          text        not null,
  applies_when  jsonb,
  definition    jsonb       not null,
  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  version       int         not null default 1,
  unique (company_id, code)
);
create unique index workflow_def_active_uq on core.workflow_def (company_id, entity) where is_active;
select core.enable_company_rls('core.workflow_def');
select core.enable_audit('core.workflow_def');
grant select, insert, update on core.workflow_def to erp_app;

create table core.workflow_instance (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  workflow_def_id uuid        not null references core.workflow_def (id),
  entity          text        not null,
  record_id       uuid        not null,
  state           text        not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (entity, record_id)
);
create index workflow_instance_state_idx on core.workflow_instance (company_id, entity, state);
select core.enable_company_rls('core.workflow_instance');
select core.enable_audit('core.workflow_instance');
grant select, insert, update on core.workflow_instance to erp_app;

create table core.workflow_log (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  instance_id uuid        not null references core.workflow_instance (id),
  transition  text,
  from_state  text,
  to_state    text        not null,
  user_id     uuid,
  comment     text,
  at          timestamptz not null default now()
);
create index workflow_log_instance_idx on core.workflow_log (instance_id, at);
select core.enable_company_rls('core.workflow_log');
grant select, insert on core.workflow_log to erp_app;

create table core.approval_request (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  instance_id  uuid        not null references core.workflow_instance (id),
  entity       text        not null,
  record_id    uuid        not null,
  transition   text        not null,
  status       text        not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  steps        jsonb       not null,
  current_step int         not null default 0,
  requested_by uuid,
  comment      text,
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);
-- only one open approval per record
create unique index approval_pending_uq on core.approval_request (entity, record_id) where status = 'pending';
select core.enable_company_rls('core.approval_request');
select core.enable_audit('core.approval_request');
grant select, insert, update on core.approval_request to erp_app;

-- ---------- Rules ----------
create table core.rule (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  entity          text        not null,
  trigger         text        not null check (trigger ~ '^(before_save|before_transition:[a-z0-9_]+|after_transition:[a-z0-9_]+)$'),
  name            text        not null,
  description     text,
  condition       jsonb,
  actions         jsonb       not null,
  priority        int         not null default 100,
  stop_processing boolean     not null default false,
  is_active       boolean     not null default true,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  deleted_at      timestamptz,
  deleted_by      uuid,
  version         int         not null default 1
);
create index rule_lookup_idx on core.rule (company_id, entity, trigger) where is_active and deleted_at is null;
select core.enable_company_rls('core.rule');
select core.enable_audit('core.rule');
grant select, insert, update on core.rule to erp_app;

-- ---------- Templates ----------
create table core.template (
  id               uuid primary key default uuidv7(),
  company_id       uuid        not null references core.company (id),
  entity           text        not null,
  document_type_id uuid        references core.document_type (id),
  code             text        not null,
  name             text        not null,
  locale           text        not null default 'es-EC',
  engine           text        not null default 'handlebars' check (engine = 'handlebars'),
  content          text        not null,
  css              text        not null default '',
  paper            jsonb       not null default '{"size": "A4", "orientation": "portrait"}',
  is_default       boolean     not null default false,
  created_at       timestamptz not null default now(),
  created_by       uuid,
  updated_at       timestamptz not null default now(),
  updated_by       uuid,
  deleted_at       timestamptz,
  deleted_by       uuid,
  version          int         not null default 1
);
create unique index template_code_uq on core.template (company_id, code) where deleted_at is null;
select core.enable_company_rls('core.template');
select core.enable_audit('core.template', 'id', 'company_id', 'content,css');
grant select, insert, update on core.template to erp_app;

create table core.template_version (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  template_id uuid        not null references core.template (id),
  version     int         not null,
  content     text        not null,
  css         text        not null,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  unique (template_id, version)
);
select core.enable_company_rls('core.template_version');
grant select, insert on core.template_version to erp_app;

-- ---------- Attachments ----------
create table core.attachment (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  entity      text        not null,
  record_id   uuid        not null,
  storage_key text        not null unique,
  filename    text        not null,
  mime        text        not null,
  size        bigint      not null check (size >= 0),
  checksum    text        not null,
  uploaded_by uuid,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  deleted_by  uuid
);
create index attachment_record_idx on core.attachment (entity, record_id) where deleted_at is null;
select core.enable_company_rls('core.attachment');
select core.enable_audit('core.attachment');
grant select, insert, update on core.attachment to erp_app;

-- ---------- Notifications ----------
create table core.notification (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  user_id    uuid        not null references core.user_account (id),
  kind       text        not null,
  title      text        not null,
  body       text,
  link       text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notification_user_idx on core.notification (user_id, created_at desc);
select core.enable_company_rls('core.notification');
grant select, insert, update on core.notification to erp_app;

-- ---------- Webhooks ----------
create table core.webhook_subscription (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  name       text        not null,
  url        text        not null check (url ~ '^https?://'),
  events     text[]      not null,
  secret     text        not null,
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  version    int         not null default 1
);
select core.enable_company_rls('core.webhook_subscription');
select core.enable_audit('core.webhook_subscription', 'id', 'company_id', 'secret');
grant select, insert, update on core.webhook_subscription to erp_app;

create table core.webhook_delivery (
  id              uuid primary key default uuidv7(),
  company_id      uuid        not null references core.company (id),
  subscription_id uuid        not null references core.webhook_subscription (id),
  event_id        uuid        not null,
  event_type      text        not null,
  payload         jsonb       not null,
  status          text        not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts        int         not null default 0,
  response_code   int,
  last_error      text,
  next_retry_at   timestamptz not null default now(),
  delivered_at    timestamptz,
  created_at      timestamptz not null default now(),
  unique (subscription_id, event_id)
);
create index webhook_delivery_pending_idx on core.webhook_delivery (next_retry_at) where status = 'pending';
select core.enable_company_rls('core.webhook_delivery');
grant select, insert, update on core.webhook_delivery to erp_app;

-- ---------- API keys ----------
create table core.api_key (
  id           uuid primary key default uuidv7(),
  company_id   uuid        not null references core.company (id),
  name         text        not null,
  prefix       text        not null unique,
  key_hash     text        not null,
  permissions  text[]      not null,
  expires_at   timestamptz,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now(),
  created_by   uuid
);
select core.enable_company_rls('core.api_key');
select core.enable_audit('core.api_key', 'id', 'company_id', 'key_hash,last_used_at');
grant select, insert, update on core.api_key to erp_app;
