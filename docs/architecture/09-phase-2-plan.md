# 09 — Plan de la Fase 2 (Inventario y Compras)

> **Estado:** entregada. Ajuste respecto al plan: compras no se suscribe a un evento para mover inventario; llama al
> **puerto público `InventoryPort`** (contrato en `@erp/inventory/contracts`) dentro de su propia transacción. Así compras
> no necesita conocer tablas de inventario, inventario no necesita conocer a compras (no hay dependencia circular), y la
> recepción y su kardex se confirman juntos. Ventas y manufactura usarán el mismo puerto. Los eventos de hecho
> (`purchasing.receipt.posted`, `inventory.movement.posted`) se publican igual para contabilidad (Fase 4) y webhooks.

Dos módulos enchufables nuevos: `modules/inventory` (`@erp/inventory`) y `modules/purchasing` (`@erp/purchasing`).
Se comunican **solo** por eventos y por un puerto de consulta (`InventoryQueryPort`) declarado en `inventory/contracts`.

## Decisiones

| Tema | Decisión |
|---|---|
| Valorización | A nivel **empresa por producto** (las transferencias entre bodegas no cambian el costo). Método por empresa: **promedio ponderado** (por defecto) o **FIFO** (capas de costo). |
| Fechas | Un movimiento no puede tener fecha anterior al último movimiento del producto (evita recalcular el kardex hacia atrás). El recálculo retroactivo con cierre de inventario queda para la fase de contabilidad. |
| Stock negativo | Prohibido por defecto (parámetro del módulo). Con FIFO siempre prohibido. |
| Unidades | Cada producto tiene unidad base y unidades alternas con factor (ej. caja = 12 unidades). El kardex siempre está en unidad base. |
| Lotes / series / caducidad | Activables por producto. Salidas sin lote indicado → asignación FEFO (vence primero, sale primero). |
| Kits | No tienen stock propio: al moverse se descomponen en sus componentes. |
| Documentos contabilizados | Un **trigger de BD** impide modificar cabecera y líneas de documentos `posted`/`voided`; solo se anulan con movimiento inverso. |
| Aprobación de órdenes | Usa el motor de workflows de la 1b (flujo por defecto: aprobación del jefe de compras si el total supera 1.000). |
| Cuentas por pagar | Saldo por factura de proveedor; pagos con asignación a facturas; lo no asignado queda como **anticipo** aplicable después. |
| Retenciones | El cálculo (tabla editable) y el comprobante electrónico de retención van en la Fase 3 junto con el SRI; la factura ya guarda líneas de impuesto por código. |
| Diferencias de precio | Si la factura tiene otro precio que la recepción se **advierte** (cruce de 3 vías); la revalorización automática del costo llega con contabilidad. |

## Entidades

**inventory:** `uom`, `product_category`, `product` (tipo: inventariable / consumible / servicio / kit; variantes vía `variant_of` + atributos), `product_uom`,
`kit_component`, `product_warehouse` (mín./máx.), `location`, `lot`, `stock_move` (kardex inmutable), `stock_balance`, `product_valuation`,
`cost_layer` (FIFO), `adjustment` + líneas, `transfer` + líneas, `stock_count` + líneas.

**purchasing:** `supplier_profile`, `purchase_request` + líneas, `purchase_order` + líneas, `goods_receipt` + líneas, `supplier_invoice` + líneas + impuestos,
`supplier_payment` + `payment_allocation`.

## Eventos
`inventory.movement.posted` (con costo; lo usará contabilidad), `inventory.stock.below_minimum`, `purchasing.order.approved`,
`purchasing.receipt.posted`, `purchasing.receipt.voided`, `purchasing.invoice.posted`, `purchasing.payment.posted`.

## Endpoints principales
- `/inventory/uoms|categories|products|locations|lots`, `/inventory/products/:id/stock|kardex`, `/inventory/stock`, `/inventory/valuation`,
  `/inventory/adjustments|transfers|counts` (+ `/:id/post`, `/:id/void`).
- `/purchasing/suppliers/:partyId`, `/purchasing/requests|orders|receipts|invoices|payments` (+ `post`, `void`, `confirm`, `cancel`),
  `/purchasing/orders/:id/pending` (por recibir), `/purchasing/payables` (antigüedad), `/purchasing/suppliers/:id/statement`.

## Pantallas
Inventario: productos, categorías y unidades, existencias, kardex, ajustes, transferencias, tomas físicas, valorización.
Compras: solicitudes, órdenes de compra (con aprobación e impresión), recepciones, facturas de proveedor, pagos, cuentas por pagar.

## Tests
Unitarios: costo promedio, FIFO, stock negativo, conversiones de unidad, cálculo de líneas e impuestos, cruce de 3 vías.
Integración: ciclo completo solicitud → orden (aprobación por monto) → recepción parcial → kardex y costo promedio → factura → pago parcial
→ anticipo → antigüedad de saldos; reversos; FIFO; lotes FEFO; transferencias; toma física; documentos contabilizados inmodificables en BD.
