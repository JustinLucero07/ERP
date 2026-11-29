# 05 — Modelo de datos del núcleo

PostgreSQL, **un esquema por paquete**: `core`, `inventory`, `purchasing`, `sales`, `accounting`, `banking`, `payroll`,
`manufacturing`, `field_services`, `loc_ec`, …, más `reporting` (vistas públicas para reportes).

## Convenciones para toda tabla de negocio

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `uuid` | UUIDv7 (ordenable por tiempo, generado en la app o con `uuidv7()` de PG 18) |
| `company_id` | `uuid not null` | Aislamiento. Política RLS en todas las tablas |
| `created_at/by`, `updated_at/by` | `timestamptz`, `uuid` | |
| `deleted_at/by` | `timestamptz`, `uuid` | Borrado lógico (catálogos). Documentos no se borran: se anulan |
| `version` | `int` | Bloqueo optimista (409 si cambió) |
| `custom` | `jsonb not null default '{}'` | Solo en entidades extensibles; índice GIN |
| `status` | `text` | Solo en entidades con workflow |

- **Dinero y cantidades**: `numeric(20,6)` en BD, `decimal.js` en TS. Nunca `float`. Redondeo según decimales de la moneda y de la empresa.
- **Multimoneda**: cada documento lleva `currency_code`, `exchange_rate` y totales en moneda del documento; contabilidad guarda además moneda base.
- **RLS**: cada request abre transacción con `SET LOCAL app.company_id`, `app.user_id`, `app.request_id`.
  Política: `company_id = current_setting('app.company_id')::uuid`. El rol de BD de la aplicación no tiene `BYPASSRLS`.
  Reportes consolidados de grupo usan `app.company_ids` (arreglo) con permiso explícito.
- **Auditoría**: *trigger* genérico `core.audit()` en cada tabla auditada; lee `app.user_id`/`app.request_id` y guarda valores
  anterior y nuevo. Así se audita también lo que hacen los suscriptores de eventos, no solo los controllers.

## Diagrama

```mermaid
erDiagram
  TENANT ||--o{ COMPANY : agrupa
  TENANT ||--o{ USER : tiene
  COMPANY ||--o{ BRANCH : tiene
  BRANCH ||--o{ WAREHOUSE : tiene
  COMPANY ||--o{ COMPANY_MODULE : activa
  PLAN ||--o{ PLAN_MODULE : incluye
  COMPANY }o--|| PLAN : contrata
  USER ||--o{ USER_COMPANY : accede
  COMPANY ||--o{ USER_COMPANY : ""
  COMPANY ||--o{ ROLE : define
  ROLE ||--o{ ROLE_PERMISSION : otorga
  USER ||--o{ USER_ROLE : asignado
  ROLE ||--o{ USER_ROLE : ""
  COMPANY ||--o{ PARTY : registra
  PARTY ||--o{ PARTY_ROLE : "cliente/proveedor/empleado/..."
  PARTY ||--o{ PARTY_ADDRESS : ""
  PARTY ||--o{ PARTY_CONTACT : ""
  COMPANY ||--o{ DOCUMENT_TYPE : configura
  DOCUMENT_TYPE ||--o{ DOCUMENT_SERIES : numera
  BRANCH ||--o{ DOCUMENT_SERIES : ""
  DOCUMENT_TYPE }o--o| WORKFLOW_DEF : usa
  WORKFLOW_DEF ||--o{ WORKFLOW_TRANSITION : ""
  COMPANY ||--o{ CUSTOM_FIELD_DEF : define
  COMPANY ||--o{ RULE : define
  COMPANY ||--o{ TEMPLATE : define
  COMPANY ||--o{ TAX : configura
  COMPANY ||--o{ EXCHANGE_RATE : registra
  COMPANY ||--o{ PARAMETER : parametriza
  COMPANY ||--o{ OUTBOX_EVENT : emite
  COMPANY ||--o{ AUDIT_LOG : registra
```

## Tablas del esquema `core`

### Organización y tenencia
- **tenant**(id, name, status)
- **company**(id, tenant_id, legal_name, trade_name, tax_id, tax_id_type, country_code, localization_code, base_currency,
  timezone, locale, plan_code, settings jsonb, logo_attachment_id, status)
  — `settings`: decimales, método de costeo, permitir stock negativo, etc. (validado contra esquemas de los manifests)
- **branch**(id, company_id, code, name, address jsonb, phone, is_main, settings jsonb) — en EC `code` = establecimiento (`001`)
- **warehouse**(id, company_id, branch_id, code, name, kind, is_active) — las ubicaciones internas viven en `inventory`
- **module**(code PK, kind, version, depends_on text[]) — sincronizado desde manifests
- **company_module**(company_id, module_code, enabled, settings jsonb, enabled_at, enabled_by)
- **plan**(code PK, name), **plan_module**(plan_code, module_code)

### Identidad y permisos
- **user**(id, tenant_id, email unique, password_hash argon2id, full_name, locale, mfa_secret?, status, last_login_at)
- **user_company**(user_id, company_id, is_default)
- **refresh_token**(id, user_id, token_hash, family_id, expires_at, revoked_at, user_agent, ip) — rotación con detección de reuso
- **api_key**(id, company_id, name, key_hash, permissions text[], expires_at) — integraciones
- **permission**(code PK, module_code, description_key) — catálogo desde manifests
- **role**(id, company_id, code, name, is_system)
- **role_permission**(role_id, permission_code)
- **user_role**(user_id, role_id, company_id, scope_type `company|branch|warehouse`, scope_id nullable)

Resolución: un usuario tiene el permiso P en el recurso R si algún rol asignado lo otorga **y** el alcance del rol cubre la
sucursal/bodega de R. Límites por monto (ej. aprobar compras > $5.000) se expresan en los workflows, no en los permisos.

### Terceros (clientes, proveedores, empleados, pacientes, inquilinos…)
- **party**(id, company_id, kind `person|organization`, id_type, id_number, legal_name, trade_name, email, phone, website,
  tags text[], custom jsonb, status) — único `(company_id, id_type, id_number)`
- **party_role**(party_id, role_code, since) — `role_code` extensible: los verticales registran `patient`, `tenant`, …
- **party_address**(id, party_id, kind, line1, line2, city, region, country_code, postal_code, is_default)
- **party_contact**(id, party_id, name, position, email, phone)
- Datos específicos de un módulo (límite de crédito, condiciones de pago, cuenta contable) viven en el esquema del módulo
  (`sales.customer_profile(party_id, …)`), no aquí.

### Monedas e impuestos genéricos
- **currency**(code PK, name, symbol, decimals)
- **exchange_rate**(id, company_id, from_code, to_code, date, rate)
- **tax**(id, company_id, code, name, kind `vat|excise|withholding_income|withholding_vat|other`, rate numeric, calc_base,
  is_included_in_price, valid_from, valid_to, loc_data jsonb) — `loc_data` guarda códigos propios del país (p. ej. código SRI)
- **tax_group**(id, company_id, code, name) + **tax_group_item** — p. ej. "IVA 15 % + ICE"

### Parámetros con vigencia
- **parameter**(id, company_id nullable, namespace, key, value jsonb, valid_from, valid_to, source `localization|user`)
  — ej.: `ec.payroll / basic_salary / 470 / 2025-01-01`. Lectura siempre "valor vigente a la fecha X".

### Eventos, integración y auditoría
- **outbox_event**(id, company_id, type, version, aggregate_type, aggregate_id, payload jsonb, user_id, request_id,
  occurred_at, published_at, attempts, last_error) — particionada por mes
- **event_consumption**(handler, event_id, processed_at) — PK compuesta (idempotencia)
- **webhook_subscription**(id, company_id, url, events text[], secret, is_active)
- **webhook_delivery**(id, subscription_id, event_id, status, attempts, response_code, next_retry_at)
- **audit_log**(id, at, company_id, user_id, request_id, table_name, record_id, action `insert|update|delete|transition`,
  old_values jsonb, new_values jsonb, changed_fields text[]) — particionada por mes, solo inserción
- **attachment**(id, company_id, entity, record_id, storage_key, filename, mime, size, checksum, uploaded_by)
- **notification**(id, company_id, user_id, kind, title_key, payload jsonb, link, read_at)

Las tablas del motor de metadata (`custom_field_def`, `document_type`, `document_series`, `workflow_*`, `approval_*`,
`rule`, `template`) se describen en [06-metadata-engine.md](06-metadata-engine.md).
