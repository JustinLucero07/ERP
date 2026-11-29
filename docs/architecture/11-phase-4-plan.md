# 11 — Plan de la Fase 4 (Contabilidad y bancos)

> **Estado:** entregada (ver README → "Contabilidad y bancos"). Pendiente de revisión.

## Alcance
**Contabilidad (`modules/accounting`, código `accounting`)**: plan de cuentas configurable (árbol, cuentas de detalle, naturaleza,
tipo, exige centro de costo, categoría de flujo de efectivo), **asientos automáticos** desde inventario, compras y ventas según una
**matriz contable editable**, asientos manuales, centros de costo, ejercicios y períodos con cierre, cierre anual (asiento de
cierre), re-contabilización desde el historial de eventos y reportes: **libro diario, mayor, balance de comprobación, balance
general, estado de resultados y flujo de efectivo**, exportables a **Excel y PDF**.

**Bancos (`modules/banking`, código `banking`, depende de `accounting`)**: cuentas bancarias y **cajas**, movimientos propios
(depósitos, retiros, transferencias entre cuentas, notas de débito/crédito bancarias, cheques), registro automático de pagos a
proveedores y cobros de clientes en la cuenta elegida, extractos bancarios (importación CSV o digitación) y **conciliación**
(automática por monto/fecha/referencia y manual), con reporte de partidas en tránsito.

**Localización EC**: plan de cuentas base según el catálogo de la Superintendencia de Compañías (NIIF, resumido y editable) y la
cuenta por defecto de cada rol de la matriz, entregados por el puerto `ChartOfAccountsTemplate`.

## Cómo funciona la matriz contable
1. Cada evento con impacto contable (lista abajo) se traduce a un **documento contable normalizado**: cabecera (fecha, tercero,
   sucursal, totales) y colecciones (`lines`, `taxes`, `moves`, `withholdings`).
2. Una **regla de contabilización** por evento (JSON editable por empresa, con condición JsonLogic opcional) dice qué líneas genera:
   lado (debe/haber), **rol de cuenta** (p. ej. `revenue`, `receivable`, `tax_sales`, `cost_of_sales`), monto y si se repite por línea,
   impuesto o movimiento. Montos negativos invierten el lado (sirve para reversos y devoluciones).
3. El **rol se resuelve a una cuenta** con `account_mapping`, de lo más específico a lo general: producto → categoría de producto →
   impuesto → tercero → cuenta bancaria → forma de pago → bodega → sucursal → valor por defecto. Ej.: ingresos por categoría,
   IVA por impuesto, cuenta por cobrar especial para un cliente relacionado.
4. El asiento se valida (cuadra, cuentas de detalle activas, período abierto) y se numera **sin huecos** (`AS-{yyyy}-{seq:6}`).
   Todo dentro de la transacción del documento de origen: **si falta una cuenta o el período está cerrado, el documento no se emite**.

| Evento | Asiento por defecto |
|---|---|
| `inventory.movement.posted` | Inventario contra costo de ventas (despachos y devoluciones), recepciones por facturar (compras) o ajustes de inventario (ajustes y tomas). Las transferencias no generan asiento. |
| `purchasing.invoice.posted` | Recepciones por facturar (o gasto si no hubo recepción) + diferencia de precio + IVA en compras / proveedores + retenciones por pagar |
| `purchasing.payment.posted` | Proveedores / banco o caja |
| `sales.invoice.issued` | Clientes / ingresos por línea + IVA en ventas |
| `sales.credit_note.issued` | Devoluciones en ventas + IVA / clientes |
| `sales.payment.received` | Banco, caja o retenciones recibidas (según forma de cobro) / clientes |
| `banking.movement.posted` | Banco / contrapartida elegida (gastos bancarios, intereses, transferencia, etc.) |
| `*.voided` | Asiento de reverso del asiento original (nunca se borra nada) |

Los anticipos quedan como saldo a favor en la misma cuenta del tercero (sin reclasificación automática en esta fase).

## Entidades
`accounting`: `account`, `cost_center`, `fiscal_year`, `period`, `account_role` (catálogo de roles), `account_mapping`,
`posting_rule`, `journal_entry`, `journal_line`.
`banking`: `bank_account`, `bank_movement`, `bank_statement`, `bank_statement_line`.

## Endpoints (`/api/v1`)
| Área | Endpoints |
|---|---|
| Plan de cuentas | `GET/POST /accounting/accounts`, `PUT /accounting/accounts/:id` |
| Centros de costo | `GET/POST /accounting/cost-centers`, `PUT /accounting/cost-centers/:id` |
| Matriz | `GET /accounting/roles`, `GET/PUT /accounting/mappings`, `GET /accounting/rules`, `PUT /accounting/rules/:id`, `POST /accounting/rules/:id/reset` |
| Asientos | `GET /accounting/entries`, `GET /accounting/entries/:id`, `POST /accounting/entries` (manual, borrador), `PUT .../:id`, `POST .../:id/post`, `POST .../:id/reverse`, `GET /accounting/entries/by-source` |
| Períodos | `GET /accounting/fiscal-years`, `POST /accounting/fiscal-years`, `POST /accounting/periods/:id/close`, `.../reopen`, `POST /accounting/fiscal-years/:id/close` |
| Re-contabilizar | `POST /accounting/repost { from, to }` |
| Reportes | `GET /accounting/reports/{journal,ledger,trial-balance,balance-sheet,income-statement,cash-flow}?…&format=json|xlsx|pdf` |
| Bancos | `GET/POST /banking/accounts`, `PUT /banking/accounts/:id`, `GET /banking/accounts/:id/movements`, `POST /banking/movements`, `POST /banking/transfers`, `POST /banking/movements/:id/void` |
| Conciliación | `GET/POST /banking/statements`, `GET /banking/statements/:id`, `POST .../:id/auto-match`, `POST .../:id/match`, `POST .../:id/unmatch`, `POST .../lines/:lineId/create-movement`, `POST .../:id/close` |

## Pantallas
Contabilidad: plan de cuentas (árbol), centros de costo, matriz contable (cuentas por rol y por categoría/impuesto/tercero/banco +
editor de reglas), asientos (lista, detalle con documento de origen, asiento manual), períodos y cierre, re-contabilización,
reportes (diario, mayor, comprobación, balance general, resultados, flujo de efectivo) con exportación.
Bancos: cuentas y cajas, movimientos y transferencias, conciliación (extracto vs libros lado a lado). En facturas de venta/compra,
cobros y pagos: enlace "Ver asiento"; en cobros y pagos: selector de cuenta bancaria/caja.

## Decisiones y opciones de escalabilidad
| Tema | Decisión | Alternativas |
|---|---|---|
| Numeración de asientos | Sin huecos por empresa, asignada al contabilizar (libro diario correlativo) | El contador de numeración se bloquea hasta el commit: con mucho volumen (≈ >20 documentos/s por empresa) conviene **numerar al cierre del día** (asiento con id provisional y número diferido). Se puede cambiar sin migrar datos. |
| Saldos para reportes | Se calculan sobre `journal_line` con índices (empresa, cuenta, fecha) | Con millones de líneas: tabla de **saldos por período** mantenida al contabilizar (o vista materializada al cerrar el período). |
| Anticipos | Saldo en la cuenta del tercero | Reclasificación a "anticipos" al cierre (Fase 7, reportes). |
| Flujo de efectivo | Método directo: cada movimiento de caja/bancos se clasifica según sus contrapartidas (operación, inversión, financiamiento, configurable por cuenta) | Método indirecto: queda para la fase de reportes. |
| Exportación | Excel con `exceljs` y PDF con Gotenberg (servicios del núcleo reutilizables en la Fase 7) | — |

## Tests obligatorios
Unitarios: resolución de cuentas, motor de reglas (lados, montos negativos, por línea/impuesto), cuadre y redondeo, flujo de efectivo.
Integración: venta completa genera asientos cuadrados de ingreso, IVA, CxC y costo; compras con retenciones; cobros y pagos en
bancos; anulaciones con reverso; período cerrado bloquea documentos de todos los módulos; cierre anual; re-contabilización
idempotente; conciliación; estados financieros que cuadran (activo = pasivo + patrimonio + resultado).

## Ajustes durante la construcción
| Tema | Decisión | Motivo |
|---|---|---|
| Inventario inicial | El evento de inventario lleva el motivo fino del documento (`detail: opening`) y la regla `STOCK_OPENING` lo envía a **Saldos iniciales** (patrimonio) | Un saldo inicial no es un gasto ni un ingreso del período. |
| Fecha de los reversos | Los reversos por anulación se fechan el día de la anulación (no en la fecha del documento) | Un período cerrado no se toca; la anulación es un hecho del período en que ocurre. |
| Cierre de período | Bloqueo en la aplicación (mensaje claro) y en la base de datos (trigger), excepto el asiento de cierre anual | Ningún módulo ni script puede registrar en un período cerrado. |
| Conciliación | Un extracto cuadra cuando todas sus líneas están emparejadas y su saldo inicial coincide con lo conciliado antes (los saldos iniciales cuentan como conciliados) | Regla simple y verificable; las partidas en tránsito se muestran aparte. |
| Emparejamiento | Mismo monto y ±7 días; con referencia o número de cheque coincidente, hasta 90 días | Los cheques se cobran semanas después de emitidos. |
| Cuenta bancaria ↔ contabilidad | La cuenta contable de cada banco/caja vive en la matriz (rol `cash`, alcance cuenta bancaria); bancos no lee tablas contables | Bancos depende de contabilidad solo a través de su puerto. |
