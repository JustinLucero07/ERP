# 13. Comercio y distribución

Para tiendas, distribuidoras y empresas con vendedores de ruta.

## Configuración

**Comercio y distribución → Configuración:**
- **Cajas** por sucursal (con bodega y cuenta de caja).
- **Planes de comisión:** porcentaje general y porcentajes específicos por categoría o producto, calculados sobre lo facturado
  o lo cobrado.
- **Vendedores:** usuario y plan de comisión.

Roles incluidos: *cajero de punto de venta*, *vendedor de ruta* y *supervisor de ventas*.

## Punto de venta

1. **Turnos de caja → Abrir:** caja y monto inicial en efectivo.
2. **Punto de venta:** busque o escanee productos, elija cliente (o consumidor final), cobre con una o varias formas de
   pago (efectivo, tarjeta, transferencia). Cada venta es una factura electrónica normal que se envía al SRI.
3. **Cerrar turno:** cuente el efectivo; el sistema muestra lo esperado por forma de pago y la **diferencia** (sobrante o
   faltante), que queda registrada y contabilizada.

## Rutas de venta

1. **Rutas de venta → Nueva:** vendedor, días de visita y lista ordenada de clientes.
2. El vendedor ve su **ruta del día**, registra cada visita (*venta, sin venta, cobro, local cerrado*) con observaciones y toma pedidos o
   cobros en el sitio.
3. El supervisor ve el cumplimiento: visitas hechas frente a planificadas.

## Comisiones

**Comercio y distribución → Comisiones → Calcular:** período. Aplica el plan de cada vendedor y muestra el detalle por factura.
**Aprobar** (debe hacerlo un usuario distinto del que calculó) contabiliza el gasto y la comisión por pagar, que luego se paga
desde **Bancos**. Una liquidación aprobada se puede anular; se reversa su asiento.
