# 04 — Eventos de dominio

## Mecanismo: outbox transaccional + suscriptores síncronos y asíncronos

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuario
  participant S as sales (comando IssueInvoice)
  participant B as Event Bus (in-process)
  participant I as inventory
  participant R as receivables (sales)
  participant A as accounting
  participant O as outbox_event
  participant W as worker (BullMQ)
  participant EC as localization/ec
  participant SRI as SRI

  U->>S: POST /sales/invoices/:id/transitions/issue
  Note over S,O: UNA transacción PostgreSQL
  S->>S: workflow + reglas + numeración (001-001-000000123)
  S->>B: sales.invoice.issued
  B->>O: persistir evento
  B->>I: [sync] descontar stock y valorizar (costeo)
  I->>B: inventory.movement.posted (con costo)
  B->>R: [sync] crear cuenta por cobrar
  B->>A: [sync] asiento ingreso/IVA/CxC (matriz)
  B->>A: [sync] asiento costo de venta (desde movement.posted)
  Note over S,O: COMMIT (o rollback total si algo falla)
  S-->>U: 200 factura emitida
  O-->>W: relay publica eventos pendientes
  W->>EC: [async] sales.invoice.issued
  EC->>EC: XML + clave de acceso + firma .p12
  EC->>SRI: recepción / autorización (reintentos con backoff)
  EC->>EC: RIDE PDF + correo al cliente
  EC->>B: localization.ec.document.authorized / rejected
```

### Reglas

- **Síncronos** (`mode: 'sync'`): efectos que deben ser consistentes con el documento — inventario, cartera, asientos, kardex.
  Corren dentro de la misma transacción mediante una *unit of work* compartida; si uno falla, la operación completa se revierte
  y el usuario recibe el error (p. ej. "Falta configurar la cuenta de ventas en la matriz contable").
  Cada suscriptor escribe **solo en su propio esquema**.
- **Asíncronos** (`mode: 'async'`): todo lo que habla con el exterior o es pesado — SRI, correo, webhooks, recálculos, notificaciones.
  Se ejecutan después del commit desde el outbox. Reintentos con backoff exponencial y *dead letter queue* visible en la UI.
- Los eventos generados por suscriptores síncronos se procesan en la misma transacción (cola interna, profundidad máxima configurada).
- **Idempotencia**: `core.event_consumption(handler, event_id)` con PK única; un handler nunca procesa dos veces el mismo evento.
- **Versionado**: `type` + `version`, payload validado con zod en `contracts`. Cambios incompatibles → nueva versión, ambas conviven.
- Los eventos llevan `company_id`, `user_id`, `request_id`, `occurred_at`, `aggregate_type`, `aggregate_id`.
- El outbox es también el **historial de eventos**: base para webhooks, re-contabilización y auditoría funcional.

### Anulación (nunca borrar)

Un documento con impacto (`issued`, `posted`) no se edita ni se borra (un *trigger* de BD lo impide). Se anula con una transición
`void` que publica `*.voided`; cada suscriptor genera su **inverso**: movimiento de inventario de reverso, reverso de CxC,
asiento de reverso. En EC, una factura autorizada se anula con nota de crédito.

## Matriz contable configurable

El módulo `accounting` traduce eventos en asientos con reglas por empresa (`accounting.posting_rule`):

```jsonc
{
  "event": "sales.invoice.issued",
  "condition": { "==": [{ "var": "document.type" }, "invoice"] },   // JsonLogic, opcional
  "lines": [
    { "side": "debit",  "account": { "from": "party",            "key": "receivable_account" }, "amount": "total" },
    { "side": "credit", "account": { "from": "product_category", "key": "revenue_account" },    "amount": "line.subtotal", "perLine": true },
    { "side": "credit", "account": { "from": "tax",              "key": "payable_account" },    "amount": "tax.amount",    "perTax": true }
  ],
  "costCenter": { "from": "branch" }
}
```

Fuentes de cuenta: fija, por tercero, por categoría de producto, por impuesto, por bodega, por concepto de nómina, por banco.
Resolución jerárquica (producto → categoría → valor por defecto). La localización siembra la matriz por defecto.

## Catálogo inicial de eventos

Nombre en código: `<módulo>.<agregado>.<hecho en pasado>`. (Equivalencias del enunciado: `VentaConfirmada` = `sales.invoice.issued`,
`CompraRecibida` = `purchasing.receipt.posted`, `ProduccionCerrada` = `manufacturing.production_order.closed`,
`ServicioEjecutado` = `field_services.work_order.completed`, `NominaAprobada` = `payroll.payroll_run.approved`.)

| Evento | Publica | Suscriptores (modo) |
|---|---|---|
| `core.company.created` | core | módulos activos: seeds de configuración (sync) |
| `core.party.created/updated` | core | webhooks, integraciones (async) |
| `core.module.enabled` | core | módulo activado: seeds (sync) |
| `inventory.movement.posted` | inventory | accounting: costo/inventario (sync); dashboard (async) |
| `inventory.stock.below_minimum` | inventory | notificaciones, purchasing: sugerir solicitud (async) |
| `inventory.lot.expiring` | inventory | notificaciones (async) |
| `purchasing.order.approved` | purchasing | webhooks/correo al proveedor (async) |
| `purchasing.receipt.posted` | purchasing | inventory: entrada (sync) |
| `purchasing.invoice.posted` | purchasing | payables + accounting (sync); localization: retención/liquidación electrónica (async) |
| `purchasing.payment.posted` | purchasing | banking + accounting (sync) |
| `sales.order.confirmed` | sales | inventory: reserva (sync) |
| `sales.delivery.posted` | sales | inventory: salida (sync); localization: guía de remisión (async) |
| `sales.invoice.issued` | sales | inventory (si no hubo despacho previo), receivables, accounting (sync); localization: emisión (async) |
| `sales.invoice.voided` / `sales.credit_note.issued` | sales | inventory, receivables, accounting: reversos (sync); localization (async) |
| `sales.payment.received` | sales | banking + accounting (sync) |
| `banking.statement.reconciled` | banking | accounting (sync) |
| `accounting.period.closed` | accounting | todos: bloquear documentos con fecha en el período (sync) |
| `payroll.payroll_run.approved` | payroll | accounting (sync); banking: archivo de pago (async) |
| `manufacturing.production_order.released` | manufacturing | inventory: reserva de insumos (sync) |
| `manufacturing.production_order.closed` | manufacturing | inventory: consumo de insumos + entrada de terminado con costo real (sync); accounting (sync) |
| `field_services.work_order.completed` | field-services | inventory: consumo de insumos (sync); sales: facturable (sync) |
| `field_services.contract.billing_due` | field-services | sales: factura recurrente (async, programado) |
| `localization.ec.document.authorized/rejected` | localization/ec | sales/purchasing: estado electrónico (sync); correo (async) |
