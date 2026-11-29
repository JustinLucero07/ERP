# ERP modular

ERP multiempresa, modular y adaptable por configuración. Núcleo genérico + módulos funcionales + verticales por industria
+ localización por país (primera: Ecuador).

**Estado:** Fases 0–2 completas (núcleo, motor de metadata, inventario y compras). Fase 2 pendiente de revisión. Siguiente: Fase 3 (ventas y facturación electrónica SRI).

## Puesta en marcha (desarrollo)

Requisitos: Node 22+, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env          # valores de desarrollo; JWT_SECRET debe cambiarse en producción
pnpm infra:up                 # Postgres 18 (55432), Valkey (56379), SeaweedFS S3 (58333) y Gotenberg PDF (53000)
pnpm build                    # compila todos los paquetes
pnpm db:migrate               # crea el rol erp_app, aplica migraciones y sincroniza módulos/permisos
pnpm seed:demo                # tenant demo con dos empresas (fábrica química y óptica)
pnpm dev                      # API :3001, worker y web :3000 en modo watch
```

Para volver a empezar con datos limpios en desarrollo: `pnpm db:reset` (borra la base, migra y siembra; bloqueado en producción).

| URL | Qué es |
|---|---|
| http://localhost:3000 | Aplicación web |
| http://localhost:3001/api/v1/docs | Documentación interactiva de la API (Swagger) |
| http://localhost:3001/api/v1/openapi.json | Contrato OpenAPI |

Usuarios demo:

| Usuario | Contraseña | Qué puede hacer |
|---|---|---|
| `admin@demo.local` | `Admin12345` | Administrador general (todas las empresas) |
| `vendedor@demo.local` | `Vendedor123` | Solo Sucursal Norte de Demo Química; crea terceros y pide aprobaciones |
| `compras@demo.local` | `Compras123` | Jefe de compras de Demo Química: aprueba proveedores y órdenes de más de 1.000 |

Demo Química viene configurada sin código: campos propios (categoría, días de crédito, registro sanitario), numeración
`TER-00001`, reglas, el flujo "Alta de proveedores" con aprobación del jefe de compras y una plantilla de impresión.
Demo Óptica usa la misma entidad con otros campos (último examen visual, lentes de contacto).

En inventario y compras, Demo Química trae productos (materias primas por lote con caducidad, envases, etiquetas, producto
terminado, un servicio), saldos iniciales, una orden de compra recibida parcialmente con su factura y un pago parcial, y una
orden grande esperando la aprobación del jefe de compras.

## Tests

```bash
pnpm test                     # unitarios (dominio, permisos, TOTP, RUC/cédula, registro de módulos)
pnpm test:integration         # integración con Postgres y Valkey efímeros (Testcontainers) — modo CI
pnpm test:integration:dev     # integración con la infraestructura de desarrollo (base y bucket temporales que se eliminan al final; incluye S3 y PDF)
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
9. [Plan de la Fase 2](docs/architecture/09-phase-2-plan.md) — inventario y compras
