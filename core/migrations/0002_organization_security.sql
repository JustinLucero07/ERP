-- =====================================================================================
-- Tenancy, companies, branches, warehouses, module activation, users, roles, permissions.
-- =====================================================================================

-- ---------- Global catalogs (written only by migrations / module sync) ----------
create table core.currency (
  code     char(3) primary key,
  name     text     not null,
  symbol   text     not null,
  decimals smallint not null default 2 check (decimals between 0 and 6)
);
insert into core.currency (code, name, symbol, decimals) values
  ('USD', 'Dólar estadounidense', '$', 2), ('EUR', 'Euro', '€', 2), ('COP', 'Peso colombiano', '$', 2),
  ('PEN', 'Sol peruano', 'S/', 2), ('MXN', 'Peso mexicano', '$', 2), ('CLP', 'Peso chileno', '$', 0),
  ('ARS', 'Peso argentino', '$', 2), ('BRL', 'Real brasileño', 'R$', 2), ('GBP', 'Libra esterlina', '£', 2),
  ('CNY', 'Yuan', '¥', 2);

create table core.module (
  code       text primary key,
  kind       text        not null,
  version    text        not null,
  label      text        not null,
  depends_on text[]      not null default '{}',
  synced_at  timestamptz not null default now()
);

create table core.permission (
  code        text primary key,
  module_code text not null references core.module (code)
);

create table core.plan (
  code       text primary key,
  name       text not null,
  sort_order int  not null default 0
);
create table core.plan_module (
  plan_code   text not null references core.plan (code),
  module_code text not null,           -- no FK: a plan may list modules not installed in this deployment
  primary key (plan_code, module_code)
);
insert into core.plan (code, name, sort_order) values
  ('essential', 'Esencial', 1), ('intermediate', 'Intermedio', 2), ('complete', 'Completo', 3);
insert into core.plan_module (plan_code, module_code)
select p, m from (values
  ('essential', 'inventory'), ('essential', 'purchasing'), ('essential', 'sales'),
  ('intermediate', 'inventory'), ('intermediate', 'purchasing'), ('intermediate', 'sales'),
  ('intermediate', 'accounting'), ('intermediate', 'banking'), ('intermediate', 'reporting'),
  ('complete', 'inventory'), ('complete', 'purchasing'), ('complete', 'sales'), ('complete', 'accounting'),
  ('complete', 'banking'), ('complete', 'reporting'), ('complete', 'payroll'), ('complete', 'dashboard'),
  ('complete', 'manufacturing'), ('complete', 'field-services'), ('complete', 'optics'),
  ('complete', 'real-estate'), ('complete', 'distribution')
) v(p, m);

grant select on core.currency, core.module, core.permission, core.plan, core.plan_module to erp_app;

-- ---------- Tenancy ----------
create table core.tenant (
  id         uuid primary key default uuidv7(),
  name       text        not null,
  status     text        not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);
alter table core.tenant enable row level security;
create policy tenant_isolation on core.tenant
  using (id = core.current_tenant_id() or core.is_system())
  with check (id = core.current_tenant_id() or core.is_system());
grant select, insert, update on core.tenant to erp_app;

create table core.company (
  id                uuid primary key default uuidv7(),
  tenant_id         uuid        not null references core.tenant (id),
  legal_name        text        not null,
  trade_name        text,
  tax_id            text        not null,
  tax_id_type       text        not null default 'tax_id',
  country_code      char(2)     not null,
  localization_code text,
  base_currency     char(3)     not null references core.currency (code),
  timezone          text        not null default 'America/Guayaquil',
  locale            text        not null default 'es-EC',
  plan_code         text        references core.plan (code),
  settings          jsonb       not null default '{}',
  status            text        not null default 'active' check (status in ('active', 'inactive')),
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  version           int         not null default 1,
  unique (tenant_id, tax_id)
);
-- Companies are visible inside the tenant (needed for the company switcher); data rows are isolated by company.
alter table core.company enable row level security;
create policy company_tenant on core.company
  using (tenant_id = core.current_tenant_id() or core.is_system())
  with check (tenant_id = core.current_tenant_id() or core.is_system());
grant select, insert, update on core.company to erp_app;
select core.enable_audit('core.company', 'id', 'id');

create table core.branch (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  code       text        not null,
  name       text        not null,
  address    jsonb       not null default '{}',
  phone      text,
  is_main    boolean     not null default false,
  settings   jsonb       not null default '{}',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  version    int         not null default 1
);
create unique index branch_code_uq on core.branch (company_id, code) where deleted_at is null;
select core.enable_company_rls('core.branch');
select core.enable_audit('core.branch');
grant select, insert, update on core.branch to erp_app;

create table core.warehouse (
  id         uuid primary key default uuidv7(),
  company_id uuid        not null references core.company (id),
  branch_id  uuid        not null references core.branch (id),
  code       text        not null,
  name       text        not null,
  kind       text        not null default 'storage' check (kind in ('storage', 'store', 'transit', 'production', 'quarantine', 'virtual')),
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  deleted_by uuid,
  version    int         not null default 1
);
create unique index warehouse_code_uq on core.warehouse (company_id, code) where deleted_at is null;
create index warehouse_branch_idx on core.warehouse (branch_id);
select core.enable_company_rls('core.warehouse');
select core.enable_audit('core.warehouse');
grant select, insert, update on core.warehouse to erp_app;

create table core.company_module (
  company_id  uuid        not null references core.company (id),
  module_code text        not null references core.module (code),
  enabled     boolean     not null default true,
  settings    jsonb       not null default '{}',
  enabled_at  timestamptz not null default now(),
  enabled_by  uuid,
  primary key (company_id, module_code)
);
select core.enable_company_rls('core.company_module');
select core.enable_audit('core.company_module', 'company_id');
grant select, insert, update on core.company_module to erp_app;

-- ---------- Identity ----------
create table core.user_account (
  id                 uuid primary key default uuidv7(),
  tenant_id          uuid        not null references core.tenant (id),
  email              text        not null,
  password_hash      text        not null,
  full_name          text        not null,
  locale             text        not null default 'es-EC',
  is_tenant_admin    boolean     not null default false,
  mfa_enabled        boolean     not null default false,
  mfa_secret         text,
  mfa_pending_secret text,
  status             text        not null default 'active' check (status in ('active', 'disabled')),
  failed_logins      int         not null default 0,
  locked_until       timestamptz,
  last_login_at      timestamptz,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  version            int         not null default 1
);
create unique index user_email_uq on core.user_account (lower(email));
alter table core.user_account enable row level security;
create policy user_tenant on core.user_account
  using (tenant_id = core.current_tenant_id() or core.is_system())
  with check (tenant_id = core.current_tenant_id() or core.is_system());
grant select, insert, update on core.user_account to erp_app;
select core.enable_audit('core.user_account', 'id', '', 'password_hash,mfa_secret,mfa_pending_secret,failed_logins,locked_until,last_login_at');

create table core.user_company (
  user_id    uuid    not null references core.user_account (id),
  company_id uuid    not null references core.company (id),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, company_id)
);
alter table core.user_company enable row level security;
create policy user_company_access on core.user_company
  using (company_id = any(core.current_company_ids()) or user_id = core.current_user_id() or core.is_system())
  with check (company_id = any(core.current_company_ids()) or core.is_system());
grant select, insert, update, delete on core.user_company to erp_app;
select core.enable_audit('core.user_company', 'user_id');

-- Refresh tokens: opaque random value, only the SHA-256 is stored. Rotation with reuse detection by family.
create table core.refresh_token (
  id          uuid primary key default uuidv7(),
  user_id     uuid        not null references core.user_account (id),
  family_id   uuid        not null,
  token_hash  text        not null unique,
  company_id  uuid,
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  replaced_by uuid,
  user_agent  text,
  ip          text,
  created_at  timestamptz not null default now()
);
create index refresh_token_family_idx on core.refresh_token (family_id);
grant select, insert, update on core.refresh_token to erp_app;

-- ---------- Roles & permissions ----------
create table core.role (
  id          uuid primary key default uuidv7(),
  company_id  uuid        not null references core.company (id),
  code        text        not null,
  name        text        not null,
  description text,
  is_system   boolean     not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  deleted_at  timestamptz,
  deleted_by  uuid,
  version     int         not null default 1
);
create unique index role_code_uq on core.role (company_id, code) where deleted_at is null;
select core.enable_company_rls('core.role');
select core.enable_audit('core.role');
grant select, insert, update on core.role to erp_app;

-- permission_code may be a wildcard: '*' or 'module.*' or 'module.resource.*'
create table core.role_permission (
  role_id         uuid not null references core.role (id),
  company_id      uuid not null references core.company (id),
  permission_code text not null,
  primary key (role_id, permission_code)
);
select core.enable_company_rls('core.role_permission');
select core.enable_audit('core.role_permission', 'role_id');
grant select, insert, delete on core.role_permission to erp_app;

create table core.user_role (
  id         uuid primary key default uuidv7(),
  user_id    uuid        not null references core.user_account (id),
  role_id    uuid        not null references core.role (id),
  company_id uuid        not null references core.company (id),
  scope_type text        not null default 'company' check (scope_type in ('company', 'branch', 'warehouse')),
  scope_id   uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  check ((scope_type = 'company') = (scope_id is null)),
  unique nulls not distinct (user_id, role_id, scope_type, scope_id)
);
create index user_role_user_idx on core.user_role (user_id, company_id);
select core.enable_company_rls('core.user_role');
select core.enable_audit('core.user_role');
grant select, insert, delete on core.user_role to erp_app;
