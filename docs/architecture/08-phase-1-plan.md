# 08 — Plan de la Fase 1 (Núcleo)

> **Estado:** 1a y 1b entregadas (ver README para probarlas).

Propuesta: dividir en dos entregas revisables.

- **1a — Plataforma**: monorepo, Docker de desarrollo, API base, auth, empresas/sucursales/bodegas, módulos y planes,
  usuarios/roles/permisos, RLS, auditoría, terceros, monedas, impuestos genéricos, parámetros, outbox/bus de eventos.
- **1b — Motor de metadata**: campos personalizados, tipos de documento y numeración, workflows/aprobaciones, reglas,
  plantillas/PDF, adjuntos, notificaciones, webhooks.

Caso real para probar 1b sin módulos de negocio: **alta de proveedores con aprobación** (terceros con rol `supplier`
pasan por `draft → pending → approved`, con regla que exige RUC válido y campo personalizado "Certificación ISO").

## Entidades

Todas las de [05-core-data-model.md](05-core-data-model.md) y [06-metadata-engine.md](06-metadata-engine.md).

## Endpoints (`/api/v1`)

| Área | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/mfa/enroll`, `POST /auth/mfa/verify`, `GET /me`, `POST /me/switch-company` |
| Organización | CRUD `/companies`, `/branches`, `/warehouses`; `GET/PUT /companies/:id/settings` |
| Módulos y planes | `GET /modules`, `GET /companies/:id/modules`, `POST /companies/:id/modules/:code/enable`, `.../disable`, `GET /plans` |
| Seguridad | CRUD `/users`, `/roles`; `GET /permissions`; `PUT /roles/:id/permissions`; `POST /users/:id/roles`, `DELETE /users/:id/roles/:assignmentId`; CRUD `/api-keys` |
| Terceros | CRUD `/parties` (filtros, búsqueda, paginación por cursor); `/parties/:id/roles`, `/addresses`, `/contacts`; `POST /parties/validate-tax-id` |
| Monedas e impuestos | `/currencies`, `/exchange-rates`, CRUD `/taxes`, `/tax-groups` |
| Parámetros | `GET /parameters?namespace&at=fecha`, `POST /parameters` (nueva vigencia) |
| Metadata | `GET /meta/entities`, `GET /meta/entities/:entity`, `GET /meta/menu` |
| Campos personalizados | CRUD `/custom-fields?entity=` |
| Numeración | CRUD `/document-types`, `/document-series`; `POST /document-series/:id/preview` |
| Workflows | CRUD `/workflows`; `GET /:entity/:id/transitions`; `POST /:entity/:id/transitions/:code`; `GET /approvals/inbox`; `POST /approvals/:id/approve|reject` |
| Reglas | CRUD `/rules`; `POST /rules/:id/test` |
| Plantillas | CRUD `/templates`; `POST /templates/:id/preview` (PDF); `GET /templates/:id/versions` |
| Adjuntos | `POST /attachments/upload-url` (firmada), `POST /attachments`, `GET /attachments?entity&recordId`, `DELETE` lógico |
| Auditoría | `GET /audit?entity&recordId&userId&from&to` |
| Notificaciones | `GET /notifications`, `POST /notifications/:id/read` |
| Eventos/Webhooks | CRUD `/webhooks`; `GET /webhooks/:id/deliveries`; `POST /webhooks/deliveries/:id/retry`; `GET /events/dead-letter` |
| Sistema | `GET /health`, `GET /health/ready`, `/docs` (Swagger) |

## Pantallas (web)

1. Inicio de sesión (+ 2FA) y selector de empresa.
2. Layout con menú dinámico (desde manifests + permisos), selector de empresa/sucursal, notificaciones.
3. Empresas, sucursales y bodegas.
4. Módulos activos por empresa (con plan y dependencias).
5. Usuarios; roles con **matriz de permisos** por módulo; asignación con alcance (empresa/sucursal/bodega).
6. Terceros: lista y ficha **generadas por metadata** (con campos personalizados, adjuntos, historial de auditoría y de workflow).
7. Monedas y tipos de cambio; impuestos y grupos.
8. Tipos de documento y series (con vista previa del número).
9. Diseñador de campos personalizados por entidad.
10. Editor de workflows (tabla de estados/transiciones; editor visual queda para después).
11. Editor de reglas con constructor de condiciones + "probar regla".
12. Editor de plantillas (código + vista previa PDF).
13. Bandeja de aprobaciones.
14. Auditoría (timeline por registro y búsqueda global).
15. Parámetros con vigencia; webhooks y cola de eventos fallidos.

## Tests obligatorios de la fase

- Unitarios: formateo de numeración, máquina de estados, evaluador de reglas, validación de campos personalizados,
  resolución de permisos con alcance, validación RUC/cédula (genérica por puerto; la de EC se prueba en su paquete).
- Integración (Postgres real): **aislamiento RLS** (empresa A no ve datos de B, ni siquiera con un id directo),
  trigger de auditoría, numeración *gapless* con 50 transacciones concurrentes, idempotencia de suscriptores, outbox → worker.
- E2E: login → crear empresa → activar módulos → crear rol con alcance de sucursal → crear proveedor con campo personalizado →
  aprobarlo → ver auditoría.

## Cómo se probará

`pnpm install && pnpm dev` (levanta Postgres, Valkey, almacenamiento S3 y Gotenberg en Docker; API en :3001, web en :3000,
Swagger en `/api/docs`), `pnpm test`, `pnpm test:e2e`, y un seed `pnpm seed:demo` con dos empresas de ejemplo.

## Detalle de la Fase 1b (antes de codificar)

### Ajustes de diseño respecto al documento 06

| Tema | Decisión | Motivo |
|---|---|---|
| Definición de workflows | Estados y transiciones en **JSONB validado** dentro de `workflow_def` (se editan y versionan como un todo); instancias, historial y aprobaciones en tablas normalizadas | Edición atómica y versionado simple; lo consultable (estado actual, bandeja) sigue relacional |
| Estado de workflow | Tabla genérica `workflow_instance(entity, record_id, state)`; el estado propio de cada documento (`status`) lo sincronizan los *effects* del módulo dueño | El motor sirve para cualquier entidad sin agregarle columnas |
| Aplicabilidad | `applies_when` (JsonLogic) en el workflow: ej. solo terceros con rol proveedor | El caso "alta de proveedores con aprobación" no afecta a clientes |
| Adjuntos | Subida **a través de la API** (stream a S3) y descarga con verificación de permisos; nunca URLs públicas | Funciona detrás de proxy sin CORS ni exponer el almacenamiento |
| Almacenamiento | Interfaz `ObjectStorage` con driver S3 (SeaweedFS en desarrollo) y driver de disco local (tests / instalaciones pequeñas) | Sin dependencia de un proveedor |
| JsonLogic | Evaluador propio de un subconjunto cerrado (var, comparaciones, and/or/not, in, aritmética, if, missing) | Seguro (sin acceso a prototipos), sin dependencias, 100 % testeado |
| Numeración de terceros | Nueva columna `party.code` numerada por un tipo de documento `core.party` (ej. `PROV-00001`) | Caso real para probar series y numeración sin huecos |
| Webhooks | Suscriptor asíncrono comodín (`*`) que crea entregas; el worker las envía con reintentos, firma HMAC-SHA256 y bloqueo de IPs privadas (configurable) | Las entregas quedan registradas y se pueden reintentar desde la UI |

### Entidades nuevas (migración `core/0004`)
`custom_field_def`, `document_type`, `document_series`, `workflow_def`, `workflow_instance`, `workflow_log`, `approval_request`,
`rule`, `template`, `template_version`, `attachment`, `notification`, `webhook_subscription`, `webhook_delivery`, `api_key`, y `party.code`.

### Servicios públicos del núcleo para los módulos
`EntityRegistry` (cada módulo registra cómo cargar sus registros y sus campos base), `EntityHooks.beforeSave/afterCreate`
(campos personalizados + reglas + inicio de workflow), `NumberingService.next()`, `WorkflowService`, `RulesService`,
`TemplateService.render()`, `NotificationService`, `ObjectStorage`.

### Pantallas
Diseñador de campos, tipos de documento y series, workflows, reglas (constructor de condiciones + probar), plantillas (editor +
vista previa PDF), bandeja de aprobaciones, notificaciones (campana), integraciones (API keys, webhooks, entregas, eventos fallidos);
y en Terceros: campos personalizados, estado de aprobación con botones de transición, adjuntos e impresión.
