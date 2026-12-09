# 5. Contabilidad

La mayoría de asientos se generan solos desde ventas, compras, inventario, bancos, nómina y verticales. El contador configura
las cuentas, revisa y cierra.

## Configuración

| Opción | Uso |
|---|---|
| **Plan de cuentas** | Árbol de cuentas. Solo las cuentas de último nivel (de movimiento) reciben asientos. Una cuenta con movimientos no se borra: se desactiva. |
| **Matriz contable** | Qué cuentas usa cada evento (venta, costo de venta, IVA, retención, pago de nómina…), por categoría de producto, bodega o sucursal si hace falta. Cambiarla afecta solo a los asientos futuros. |
| **Centros de costo** | Departamentos, proyectos u obras para analizar gastos. |
| **Períodos y cierre** | Meses abiertos o cerrados. |

## Saldos iniciales

**Reportes → Importar datos → Saldos iniciales contables** (cuenta, débito, crédito, tercero). Debe cuadrar; se registra como un
asiento de apertura.

## Asientos manuales

**Contabilidad → Asientos → Nuevo:** fecha, glosa, líneas (cuenta, débito/crédito, tercero, centro de costo). Debe cuadrar para
contabilizar. Un asiento contabilizado se corrige con **Reversar** (crea el asiento inverso) y uno nuevo.

Desde cualquier documento (factura, pago…), la pestaña *Asientos* muestra el asiento que generó, y desde el asiento se abre el
documento de origen.

## Reportes contables

**Contabilidad → Reportes contables:** balance de comprobación, estado de situación financiera, estado de resultados (por
centro de costo), libro diario, libro mayor por cuenta y tercero. Todos con rango de fechas y exportables a Excel y PDF.

## Cierre de mes

1. Revise que no queden comprobantes con error en **Facturación electrónica → Comprobantes SRI**.
2. Concilie los bancos ([guía 6](06-bancos.md)).
3. Compare **Inventario → Valorización** con la cuenta de inventario.
4. **Períodos y cierre → Cerrar** el mes: ya no se pueden registrar documentos con esa fecha. Un administrador puede reabrirlo
   (queda en auditoría).
5. Cierre anual: genera el asiento de cierre de resultados a la cuenta de utilidad/pérdida del ejercicio.
