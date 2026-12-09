# 9. Manufactura

Para fábricas por lotes (químicos, alimentos, cosméticos, farmacéuticos).

## Configuración

- **Manufactura → Fórmulas:** producto terminado, cantidad base y materias primas con su cantidad y merma. Versiones: al cambiar una
  fórmula se crea una versión nueva; las órdenes antiguas conservan la que usaron. Importación masiva en **Importar datos → Fórmulas**.
- **Especificaciones de calidad:** parámetros a medir por producto (pH, viscosidad, densidad…) con mínimo y máximo.
- **Registros sanitarios:** número, producto, vencimiento. El sistema avisa antes de que venzan.

## Orden de producción

1. **Órdenes de producción → Nueva:** producto, cantidad, fórmula, bodega de materia prima y de producto terminado. El sistema
   calcula los materiales y avisa si falta stock.
2. **Liberar:** autoriza la producción y muestra los **faltantes** de materiales si los hay.
3. **Control de calidad:** ingrese los resultados de cada especificación. Si alguno está fuera de rango, la orden no se puede
   terminar hasta repetir el análisis o que un responsable **dispense** el control indicando el motivo (queda registrado).
4. **Terminar:** ingrese la cantidad real obtenida y, si difiere, lo realmente consumido de cada material. Descarga las materias
   primas por lotes (primero los que vencen antes) e ingresa el producto terminado con su lote y vencimiento. El costo del lote
   es el costo real de los lotes consumidos. Se contabiliza solo.

**Rendimiento:** compare cantidad planificada y real por orden y producto.

## Trazabilidad

**Manufactura → Trazabilidad:** escriba un lote.
- **Hacia atrás:** qué lotes de materia prima y de qué proveedores se usaron.
- **Hacia adelante:** a qué clientes y en qué facturas se vendió.

Útil ante un reclamo o un retiro de producto del mercado.
