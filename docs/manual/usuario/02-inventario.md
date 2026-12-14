# 2. Inventario

## Preparar el catálogo

1. **Inventario → Unidades y categorías:** unidades (UND, KG, LT…) con sus conversiones y categorías de productos. La categoría
   define las cuentas contables por defecto.
2. **Inventario → Productos → Nuevo:** código, nombre, tipo (bien o servicio), unidad, categoría, impuestos, precio de venta.
   - **Lotes / series:** márquelo si debe rastrear lotes con vencimiento o números de serie.
   - **Variantes:** talla, color, presentación, cada una con su código.
3. Carga masiva: **Reportes → Importar datos → Productos**.

## Saldos iniciales

**Reportes → Importar datos → Existencias iniciales** (bodega, producto, cantidad, costo unitario, lote). Genera un ajuste de
entrada contabilizado con su asiento.

## Consultas

| Opción | Muestra |
|---|---|
| **Existencias** | Cantidad por producto, bodega y lote, y lo **reservado** por pedidos confirmados (disponible = cantidad − reservado). |
| **Kardex** | Todos los movimientos de un producto con saldo y costo promedio. Se puede exportar. |
| **Valorización** | Valor del inventario a una fecha, por bodega y categoría. Cuadra con la cuenta contable de inventario. |

Las entradas y salidas por compras, ventas y producción se registran solas desde esos módulos.

## Tareas

- **Ajuste** (**Inventario → Ajustes → Nuevo**): por rotura, consumo interno, sobrante. Elija el motivo (define la cuenta contable),
  agregue productos y cantidades (+/−) y **contabilice**.
- **Transferencia entre bodegas** (**Transferencias**): origen, destino, productos. Al contabilizar sale del origen y entra al
  destino; el costo viaja con la mercadería.
- **Toma física** (**Tomas físicas → Nueva**):
  1. Elija la bodega (y los productos si es parcial). El sistema toma las cantidades teóricas a esa fecha.
  2. Registre lo contado en pantalla o con **Conteo desde Excel** (código de producto, lote y cantidad; sirve para lectoras de códigos).
  3. Revise las diferencias y **cierre**: se genera automáticamente el ajuste por las diferencias.

## Costeo

El costo es **promedio ponderado** por empresa. Las devoluciones de venta reingresan al costo con que salieron.
