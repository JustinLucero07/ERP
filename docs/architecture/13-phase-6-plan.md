# 13 — Plan de la Fase 6 (Verticales)

> **Estado:** 6a en construcción (manufactura y servicios en campo). 6b (óptica/clínicas, inmobiliaria, distribución/POS) después
> de la revisión de 6a, como indica el orden de la especificación.

## Principio
Un vertical es un paquete en `verticals/*` con su manifest (`kind: 'vertical'`): declara entidades, eventos que publica y escucha,
permisos, menús y reportes, y **no modifica el núcleo ni otros módulos**. Habla con ellos solo por sus contratos:
`InventoryPort` (stock, movimientos, lotes), `SalesPort` (facturar), `AccountingPort` (roles y reglas contables propias) y eventos.

### Lo que se agrega a los módulos existentes (puertos genéricos, reutilizables por cualquier vertical)
| Módulo | Agregado |
|---|---|
| Inventario | `InventoryPort.stockOf()` (disponible por bodega) y `lotMoves()` (movimientos de un lote, para trazabilidad) |
| Ventas | `SalesPort`: crear y emitir facturas desde otro módulo (facturación recurrente) |
| Contabilidad | `AccountingPort.ensureRole()` / `ensureRule()` para que cada vertical instale sus roles y reglas; evento genérico `accounting.posting.requested` para asientos que no nacen de inventario/ventas/compras (p. ej. mano de obra aplicada) |

## Manufactura (`verticals/manufacturing`, código `manufacturing`)
- **Fórmulas / listas de materiales (BOM)** por producto y versión: cantidad base, componentes por **cantidad o porcentaje**,
  materia prima o envase, merma por componente, rendimiento esperado, mano de obra por lote y costos indirectos (% de materiales y/o
  valor por unidad).
- **Órdenes de producción**: explosión de insumos, **aviso de faltantes** por bodega, liberación, registro de consumo real y
  cantidad producida, **lote** producido con vencimiento.
- **Control de calidad** con parámetros configurables por producto (pH, densidad, viscosidad… con mínimo, máximo y método);
  un lote no se cierra si no aprueba, salvo dispensa con permiso.
- **Costo real por lote**: insumos + envase (costo real de los lotes consumidos) + mano de obra + indirectos ⇒ costo unitario con el
  que entra a bodega. **Rendimiento y merma** (real vs. teórico por componente).
- **Trazabilidad**: lote de materia prima → orden → lote producido → despachos y facturas al cliente, y al revés.
- **Fichas técnicas** (plantilla imprimible del producto con su fórmula y especificaciones) y **registros sanitarios** con vencimiento.
- Contabilidad: consumo a producción en proceso, producto terminado contra producción en proceso, mano de obra e indirectos aplicados.

## Servicios en campo (`verticals/field-services`, código `field-services`)
- **Técnicos y cuadrillas** (sobre terceros), con costo por hora.
- **Contratos** con cliente, sitio, áreas, frecuencia de visitas, servicio a facturar, valor y frecuencia de facturación.
- **Calendario**: generación de órdenes de trabajo según la frecuencia; asignación de técnicos **sin cruces de horario**.
- **Órdenes de trabajo** con checklist configurable, observaciones, fotos (adjuntos), **firma de conformidad**, insumos consumidos
  (descarga inventario a su costo) y horas trabajadas.
- **Facturación recurrente** de contratos (idempotente por período) mediante `SalesPort`.
- **Rentabilidad por cliente**: facturado vs. insumos + mano de obra.
- **API para app móvil**: endpoints del técnico (mis órdenes del día, iniciar, completar con checklist/firma/insumos, fotos) con el
  mismo token o API key, documentados en OpenAPI.

## Entidades
Manufactura: `bom`, `bom_line`, `quality_spec`, `production_order`, `production_order_line`, `quality_result`, `product_registration`.
Servicios: `technician`, `crew`, `crew_member`, `checklist_template`, `contract`, `contract_area`, `work_order`,
`work_order_technician`, `work_order_check`, `work_order_supply`, `contract_billing`.

## Endpoints
`/manufacturing`: `boms` (CRUD, `/:id/explode?qty`), `quality-specs`, `orders` (CRUD, `/:id/release`, `/:id/quality`, `/:id/complete`,
`/:id/cancel`), `trace?productId&lot`, `registrations` (CRUD, `?expiringWithin`), `reports/yield`.
`/field-services`: `technicians`, `crews`, `checklists`, `contracts` (CRUD, `/:id/schedule`, `/:id/activate|suspend|end`),
`billing/run`, `work-orders` (calendario `?from&to&technicianId`, CRUD, `/:id/assign`, `/:id/start`, `/:id/complete`, `/:id/cancel`),
`mobile/my-orders`, `reports/profitability`.

## Pantallas
Manufactura: fórmulas (editor con componentes y costos), especificaciones de calidad, órdenes de producción (faltantes, consumo,
calidad, cierre con costo), trazabilidad, registros sanitarios. Servicios: técnicos y cuadrillas, plantillas de checklist, contratos,
calendario semanal, orden de trabajo (checklist, insumos, fotos, firma), facturación recurrente, rentabilidad.

## Tests
Unitarios: explosión de BOM (cantidad/porcentaje, merma, unidades), costo real por lote, frecuencias de visitas, detección de cruces.
Integración: orden de producción completa con lotes FEFO, calidad, costo y asientos (producción en proceso cuadra a cero);
trazabilidad hasta la factura del cliente; contrato → calendario → orden completada con insumos y firma → facturación recurrente
idempotente → rentabilidad; cruce de horarios rechazado.
