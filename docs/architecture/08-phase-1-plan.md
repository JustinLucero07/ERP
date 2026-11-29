# 08 — Plan de la Fase 1 (Núcleo)

> **Estado:** 1a entregada (ver README para probarla). 1b pendiente. API keys y la cola de eventos fallidos se movieron a 1b.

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
