# ERP modular

ERP multiempresa, modular y adaptable por configuración. Núcleo genérico + módulos funcionales + verticales por industria
+ localización por país (primera: Ecuador).

**Estado:** Fase 1a (plataforma) entregada, pendiente de revisión. Siguiente: Fase 1b (motor de metadata).

## Puesta en marcha (desarrollo)

Requisitos: Node 22+, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env          # valores de desarrollo; JWT_SECRET debe cambiarse en producción
pnpm infra:up                 # Postgres 18 (puerto 55432) y Valkey (56379) en Docker
pnpm build                    # compila todos los paquetes
pnpm db:migrate               # crea el rol erp_app, aplica migraciones y sincroniza módulos/permisos
pnpm seed:demo                # tenant demo con dos empresas (fábrica química y óptica)
pnpm dev                      # API :3001, worker y web :3000 en modo watch
```

| URL | Qué es |
|---|---|
| http://localhost:3000 | Aplicación web |
| http://localhost:3001/api/v1/docs | Documentación interactiva de la API (Swagger) |
| http://localhost:3001/api/v1/openapi.json | Contrato OpenAPI |

Usuarios demo: `admin@demo.local` / `Admin12345` (administrador general) y `vendedor@demo.local` / `Vendedor123`
(solo ve la Sucursal Norte de Demo Química).

## Tests

```bash
pnpm test                     # unitarios (dominio, permisos, TOTP, RUC/cédula, registro de módulos)
pnpm test:integration         # integración con Postgres y Valkey efímeros (Testcontainers) — modo CI
pnpm test:integration:dev     # integración usando la infraestructura de desarrollo (base temporal que se elimina al final)
pnpm lint:boundaries          # verifica las fronteras entre módulos
pnpm typecheck
```

## Documentación de arquitectura

1. [Visión general](docs/architecture/01-overview.md) — estilo, capas, cómo se cumple cada principio
2. [Estructura del repositorio](docs/architecture/02-repo-structure.md) — carpetas, anatomía de un módulo, reglas de dependencias
3. [Contrato de módulo](docs/architecture/03-module-contract.md) — manifest, activación, planes, localización como plugin
4. [Eventos de dominio](docs/architecture/04-events.md) — outbox, sync/async, matriz contable, catálogo
5. [Modelo de datos del núcleo](docs/architecture/05-core-data-model.md)
6. [Motor de metadata](docs/architecture/06-metadata-engine.md) — campos, numeración, workflows, reglas, plantillas
7. [Decisiones técnicas](docs/architecture/07-technical-decisions.md) — ADR y riesgos
8. [Plan de la Fase 1](docs/architecture/08-phase-1-plan.md) — entidades, endpoints, pantallas, tests
