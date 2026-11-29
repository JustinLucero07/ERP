# 01 — Visión general de la arquitectura

## Estilo arquitectónico: monolito modular

Un solo despliegue (API + worker + web) compuesto por **paquetes independientes** con fronteras estrictas.
No usamos microservicios: un ERP necesita transacciones que crucen módulos (venta → inventario → cartera → asiento)
y los microservicios convertirían cada venta en una transacción distribuida. El monolito modular da:

- Consistencia transaccional donde importa (una venta y su asiento se confirman juntos o no se confirman).
- Fronteras reales: un módulo solo puede importar el paquete `contracts` de otro (regla verificada en CI).
- Camino de salida: como la comunicación ya es por eventos e interfaces, un módulo podría extraerse a un servicio aparte en el futuro.

## Capas

```mermaid
flowchart TB
  subgraph Clients["Clientes"]
    WEB["apps/web<br/>Next.js (UI generada por metadata)"]
    MOBILE["App móvil de campo (futuro)"]
    EXT["Integraciones externas<br/>(API REST + webhooks)"]
  end

  subgraph Runtime["Procesos"]
    API["apps/api<br/>NestJS – composition root"]
    WORKER["apps/worker<br/>BullMQ – tareas async"]
  end

  subgraph Domain["Código de dominio (paquetes)"]
    direction TB
    VERT["verticals/*<br/>manufactura · servicios · óptica · inmobiliaria · distribución"]
    MODS["modules/*<br/>inventario · compras · ventas · contabilidad · bancos · nómina · reportes · dashboard"]
    LOC["localization/ec<br/>SRI · retenciones · ATS · IESS"]
    INT["integrations/*<br/>correo · bancos · pagos · WhatsApp · e-commerce"]
    CORE["core<br/>empresas · usuarios · permisos · auditoría · terceros · numeración ·<br/>campos personalizados · workflows · reglas · plantillas · parámetros"]
    KERNEL["packages/kernel + module-sdk<br/>Money · Quantity · eventos · contrato de módulo"]
  end

  subgraph Infra["Infraestructura (Docker Compose)"]
    PG[("PostgreSQL<br/>esquema por módulo + RLS")]
    RD[("Valkey/Redis<br/>colas")]
    S3[("Almacenamiento S3")]
    PDF["Gotenberg<br/>HTML → PDF"]
  end

  WEB --> API
  MOBILE --> API
  EXT --> API
  API --> Domain
  WORKER --> Domain
  VERT --> MODS
  VERT --> CORE
  MODS --> CORE
  LOC --> CORE
  LOC -.implementa puertos de.-> MODS
  INT --> CORE
  CORE --> KERNEL
  Domain --> PG
  WORKER --> RD
  API --> RD
  Domain --> S3
  WORKER --> PDF
```

Dirección de dependencias (nunca al revés):

```
verticals ──► modules ──► core ──► kernel
localization ──► (contracts de modules) + core
integrations ──► core
```

El núcleo **no conoce** ningún módulo, vertical ni país. Los módulos no conocen verticales ni localizaciones:
declaran **puertos** (interfaces) que la localización implementa (p. ej. `FiscalDocumentEmitter`, `WithholdingCalculator`).

## Cómo se cumple cada principio

| Principio | Mecanismo |
|---|---|
| 1. Registrar una vez, impactar en todo | Eventos de dominio con *outbox transaccional*. Suscriptores **síncronos** (misma transacción: inventario, cartera, asiento) y **asíncronos** (después del commit: SRI, correo, webhooks). Ver [04-events.md](04-events.md). |
| 2. Núcleo genérico + módulos enchufables | Cada paquete exporta un **manifest** (entidades, eventos, permisos, menús, reportes, ajustes). Activación por empresa en `core.company_module`; planes = conjuntos de módulos. Todas las tablas existen siempre → activar un módulo nunca requiere migración. Ver [03-module-contract.md](03-module-contract.md). |
| 3. Adaptable sin programar | Motor de metadata en el núcleo: campos personalizados (JSONB), tipos de documento y series, workflows, reglas (JsonLogic), plantillas (Handlebars → PDF), parámetros con vigencia. Ver [06-metadata-engine.md](06-metadata-engine.md). |
| 4. Localización como plugin | `localization/<país>` implementa puertos y siembra parámetros (tarifas, tablas, plan de cuentas). La empresa elige su localización. |
| 5. Multiempresa/sucursal/bodega/moneda | `company_id` en toda tabla de negocio + **Row Level Security** de PostgreSQL; sucursal y bodega como alcances de permisos; documentos con moneda y tipo de cambio. Ver [05-core-data-model.md](05-core-data-model.md). |
| 6. Seguridad y auditoría | Permisos `modulo.recurso.accion` con alcance (empresa/sucursal/bodega); auditoría por *trigger* de BD con usuario y request; borrado lógico; documentos con impacto contable solo se **anulan** con documento inverso (bloqueado a nivel BD). |
| 7. El cliente es dueño | Todo open source sin licencias pagadas; `docker compose up` en un VPS; backups programados. |

## Modelo de despliegue y tenencia

- **Tenant** = un cliente/organización (una instalación self-hosted normalmente tiene uno solo).
- **Company** = entidad legal (RUC). Un tenant tiene N empresas; un usuario puede trabajar en varias.
- El mismo código sirve para *self-hosted* (1 tenant) y para un eventual SaaS (N tenants), sin migraciones.
  El aislamiento se hace por `company_id`; el tenant solo agrupa empresas y usuarios.
