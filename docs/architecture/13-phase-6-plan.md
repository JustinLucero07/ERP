# 13 — Plan de la Fase 6 (Verticales)

> **Estado:** 6a entregada y aprobada (manufactura y servicios en campo). 6b entregada (óptica/clínicas, inmobiliaria,
> distribución/POS), pendiente de revisión.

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

---

# Fase 6b — Óptica y clínicas, inmobiliaria, distribución y POS

### Agregados a módulos existentes
| Módulo | Agregado |
|---|---|
| Ventas | `SalesPort.collect()` (cobro desde otro módulo, aplicado a facturas o como anticipo) y `SalesPort.invoices()` (estado, saldo y líneas de facturas para cobranza y comisiones) |
| Localización EC | Cuentas `5.2.01.05 Comisiones en ventas` y `2.01.07.13 Comisiones por pagar` con sus roles por defecto |

## Óptica, salud y clínicas (`verticals/optics`, código `optics`)
Un solo vertical para ópticas, consultorios y clínicas: lo que cambia entre ellos es **configuración** (plantillas de historia,
tipos de cita, especialidades), no código.
- **Pacientes** sobre terceros: número de historia (`HC-{seq:6}`), fecha de nacimiento, sexo, grupo sanguíneo, alergias, contacto de
  emergencia, seguro.
- **Profesionales** (sobre terceros, con usuario opcional), especialidad, registro profesional y **horario** por día de semana.
- **Tipos de cita**: duración, servicio que se factura y plantilla de historia que abre.
- **Agenda**: citas sin cruces por profesional y dentro de su horario; estados programada → confirmada → atendida / no asistió /
  cancelada; horarios libres por día. Facturar la consulta con `SalesPort`.
- **Historia clínica configurable**: plantillas con secciones y campos (texto, número con unidad, selección, sí/no, fecha,
  **refracción** OD/OI, **signos vitales**); cada atención guarda los valores de su plantilla y el diagnóstico. Una atención
  **firmada no se modifica**: se corrige con **adendas** (nada se borra).
- **Recetas**: ópticas (esfera, cilindro, eje, adición, prisma, AV por ojo, DP, tipo de lente) y de medicamentos; imprimibles.
  **Mediciones**: evolución de los campos numéricos de las atenciones.
- **Órdenes de laboratorio** (`LAB-{yyyy}-{seq:5}`): ópticas (armazón, lunas, tratamientos, receta) o clínicas (exámenes); laboratorio
  externo (proveedor), fecha prometida, estados enviada → recibida → entregada, resultados como adjuntos. **Venta** de la orden
  (armazón del inventario + lunas) con abono inicial vía `SalesPort`.
- Seguridad: la historia clínica tiene su propio permiso (`optics.clinical.read`); recepción ve la agenda pero no la historia.

## Inmobiliaria y arriendos (`verticals/real-estate`, código `real-estate`)
- **Propiedades** (casa, departamento, oficina, local, terreno, bodega, parqueadero) con jerarquía (edificio/proyecto → unidades),
  área, código catastral, precios de lista y arriendo, estado disponible / reservada / arrendada / vendida.
- **Contratos de arriendo** (`ARR-{seq:5}`): inquilino, canon, día de facturación, vigencia, **garantía** (se cobra sin factura y queda
  como saldo a favor del inquilino en su cuenta por cobrar), **incremento anual** configurable, recargo por mora.
- **Contratos de venta** (`VTA-{seq:5}`): precio, entrada, número de cuotas, tasa anual (cuota fija, método francés; tasa 0 = cuotas
  iguales) y **tabla de amortización**.
- **Cuotas** y **cobranza recurrente**: una corrida factura los cánones y cuotas vencidas (idempotente por contrato y cuota) con el
  servicio configurado en el contrato (el IVA lo define el producto, no el código); cobros aplicados a la cuota; **cartera vencida**
  por inquilino/comprador con días de atraso y facturación del recargo por mora.
- **Mantenimiento** (`MNT-{seq:5}`): solicitudes por propiedad con prioridad, proveedor asignado, costo, fotos y a cargo de
  inquilino / propietario / empresa; si es del inquilino, se le factura.
- Reportes: ocupación y renta mensual, cartera vencida, ingresos por propiedad.

## Comercio y distribución (`verticals/distribution`, código `distribution`)
- **Vendedores** (sobre terceros, con usuario), bodega móvil opcional y plan de comisiones.
- **POS**: terminales (sucursal, bodega, caja de bancos, cuenta para tarjetas/transferencias, cliente por defecto de tipo
  consumidor final), **turnos de caja** (apertura con fondo, ventas, cierre con conteo, sobrante/faltante), venta rápida por código
  de barras con varios medios de pago y vuelto: emite la factura (inventario, cartera, asiento y comprobante electrónico por los
  módulos existentes) y registra el cobro en la caja del turno.
- **Rutas de venta**: clientes por ruta en orden de visita y días de la semana; **plan del día** del vendedor; registro de visita
  (venta, sin venta con motivo) y **autoventa** desde la bodega del vendedor. API lista para la app móvil.
- **Comisiones**: planes con base facturado o cobrado, tasa general y tasas por categoría o producto; atribución de cada factura
  al vendedor (POS, ruta o cliente asignado a la ruta); notas de crédito descuentan; **liquidación por período** con aprobación y
  asiento (gasto de comisiones contra comisiones por pagar).

## Entidades
Óptica/clínicas: `patient`, `practitioner`, `practitioner_schedule`, `appointment_type`, `appointment`, `record_template`,
`encounter`, `encounter_addendum`, `prescription`, `lab_order`.
Inmobiliaria: `property`, `lease`, `sale_contract`, `installment`, `maintenance_request`.
Distribución: `seller`, `pos_terminal`, `pos_session`, `pos_sale`, `route`, `route_customer`, `route_visit`, `commission_plan`,
`sale_attribution`, `commission_run`, `commission_line`.

## Endpoints
`/optics`: `patients` (CRUD, `/:id/timeline`, `/:id/measurements`), `practitioners` (+ `schedule`), `appointment-types`, `appointments`
(`?from&to&practitionerId`, `/slots`, `/:id/status`, `/:id/reschedule`, `/:id/invoice`), `record-templates`, `encounters` (CRUD,
`/:id/sign`, `/:id/addenda`), `prescriptions` (+ impresión por plantilla), `lab-orders` (CRUD, `/:id/status`, `/:id/bill`), `reports/agenda`.
`/real-estate`: `properties`, `leases` (CRUD, `/:id/activate`, `/:id/deposit`, `/:id/terminate`), `sales` (CRUD, `/:id/activate`,
`/:id/schedule`), `installments` (`?contractId`), `billing/run`, `collections` (cobro de cuotas), `late-fees/run`, `maintenance` (CRUD,
`/:id/status`, `/:id/charge`), `reports/occupancy`, `reports/arrears`, `reports/income`.
`/distribution`: `sellers`, `pos/terminals`, `pos/sessions` (`/open`, `/:id/close`, `/:id/report`), `pos/sales`, `routes` (CRUD con
clientes), `mobile/day-plan`, `visits`, `commission-plans`, `commissions/runs` (`/calculate`, `/:id/approve`), `reports/sellers`.

## Pantallas
Óptica/clínicas: agenda semanal por profesional, pacientes (ficha, historia, atenciones, recetas, mediciones, órdenes), editor de
atención según plantilla, recetas, órdenes de laboratorio, configuración (profesionales y horarios, tipos de cita, plantillas).
Inmobiliaria: propiedades, arriendos, ventas con tabla de amortización, cobranza (corrida de facturación, cartera vencida, cobros),
mantenimiento, reportes. Distribución: POS (pantalla de caja), turnos de caja, rutas y plan del día, visitas, vendedores,
comisiones (planes y liquidaciones).

## Tests 6b
Unitarios: amortización francesa y cuotas iguales, períodos de arriendo con incremento anual, mora, horarios libres y cruces de
citas, validación de valores contra plantilla, cálculo de comisiones (base, tasas por categoría, notas de crédito), cuadre de caja.
Integración: paciente → cita → atención firmada (inmodificable, adenda) → receta → orden de laboratorio → venta con abono;
arriendo con garantía, facturación idempotente con incremento anual, cobro y mora; venta en cuotas con amortización;
mantenimiento facturado al inquilino; turno de caja con ventas en efectivo y tarjeta y cierre con faltante; ruta con autoventa;
liquidación de comisiones con su asiento.
