# 02 — Estructura del repositorio

Monorepo con **pnpm workspaces + Turborepo**. Cada carpeta de dominio es un paquete `@erp/<nombre>`.

```
erp/
├── apps/
│   ├── api/                 # NestJS: composition root, carga manifests, HTTP, OpenAPI
│   ├── worker/              # Mismo código de dominio, entrypoint BullMQ (SRI, correo, reportes, webhooks)
│   └── web/                 # Next.js + Tailwind + shadcn/ui (i18n es-EC por defecto)
│
├── packages/                # Código transversal SIN lógica de negocio
│   ├── kernel/              # Money, Quantity, Percentage (decimal.js), Result, errores, ids, clock
│   ├── module-sdk/          # defineModule(), tipos de eventos, puertos, helpers de suscripción
│   ├── ui/                  # Componentes React compartidos + renderer de formularios/listas por metadata
│   ├── api-client/          # Cliente TS generado desde OpenAPI
│   └── config/              # tsconfig, eslint, reglas de fronteras (dependency-cruiser), vitest
│
├── core/                    # @erp/core – núcleo genérico (ver 05 y 06)
├── modules/                 # Módulos funcionales estándar
│   ├── inventory/  purchasing/  sales/  accounting/  banking/
│   └── payroll/  reporting/  dashboard/
├── verticals/               # Lógica por industria
│   ├── manufacturing/  field-services/  optics/  real-estate/  distribution/
├── localization/
│   └── ec/                  # Ecuador: SRI, IVA/ICE, retenciones, ATS, RUC/cédula, IESS
├── integrations/            # mail/ banks/ payments/ whatsapp/ ecommerce/
│
├── infra/
│   ├── docker/              # Dockerfiles, docker-compose.yml, docker-compose.dev.yml
│   ├── nginx/               # Reverse proxy + TLS
│   └── backup/              # Scripts de respaldo/restauración
├── tools/                   # Scripts de desarrollo (generadores de módulo, seeds)
└── docs/
    ├── architecture/        # Este documento y los ADR
    └── manual/              # Manual de usuario por módulo (Fase 8)
```

## Anatomía de un módulo (igual para core, modules, verticals y localization)

```
modules/sales/
├── package.json             # "name": "@erp/sales", exports: "." y "./contracts"
└── src/
    ├── manifest.ts          # defineModule({...}) – lo único que lee el registro de módulos
    ├── contracts/           # API PÚBLICA: eventos (tipos + esquema zod), puertos de consulta, DTOs
    ├── domain/              # Entidades, value objects, servicios de dominio. Puro, sin Nest ni BD. 100% testeable.
    ├── application/         # Comandos, consultas, handlers, suscriptores a eventos de otros módulos
    ├── infrastructure/      # Esquema Drizzle (pgSchema 'sales'), repositorios, adaptadores
    ├── api/                 # Controllers REST, DTOs de entrada/salida, decorators de permisos
    ├── migrations/          # SQL versionado del esquema del módulo
    ├── seeds/               # Datos de ejemplo por tipo de negocio
    └── i18n/                # es.json, en.json (menús, etiquetas, errores)
```

## Reglas de dependencias (verificadas en CI con dependency-cruiser)

1. Un módulo solo importa de otro módulo su subpaquete `@erp/<otro>/contracts`.
2. `domain/` no importa nada de infraestructura (ni NestJS, ni Drizzle, ni HTTP).
3. Ningún módulo lee ni escribe tablas de otro esquema. Lecturas cruzadas → puertos de consulta en `contracts`;
   reportes → vistas publicadas en el esquema `reporting` (cada módulo decide qué expone).
4. `core` no importa ningún módulo, vertical ni localización.
5. `localization/*` e `integrations/*` implementan puertos; nunca son importados por los módulos.

## Convenciones

- Código, nombres de tablas, eventos y API en **inglés**; interfaz y mensajes en **español** vía i18n.
- TypeScript estricto; Node 22 LTS o superior; ESM.
- Commits convencionales (`feat(sales): ...`), versionado por paquete con changesets cuando haga falta.
