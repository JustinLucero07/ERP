# 6. Bancos y cajas

## Cuentas

**Bancos y cajas → Cuentas y cajas → Nueva:** banco, número, tipo (corriente, ahorros, caja chica, caja general), moneda y
cuenta contable. El saldo se actualiza con cada cobro, pago y movimiento.

## Movimientos

Cobros y pagos llegan solos desde ventas, compras y nómina. Aquí se registra lo demás:

**Movimientos → Nuevo:** depósito, retiro, transferencia entre cuentas, nota de débito o crédito bancaria (comisiones,
intereses). Elija la contrapartida contable y contabilice.

## Conciliación

1. **Conciliación → Nueva:** cuenta y mes. Importe el **extracto** del banco (Excel/CSV con fecha, referencia, valor) o
   ingréselo a mano.
2. El sistema empareja automáticamente por valor, fecha y referencia. Revise las sugerencias.
3. Empareje a mano lo pendiente. Lo que solo está en el banco (comisiones, intereses) se registra con un clic como movimiento.
4. Cuando la diferencia sea cero, **cierre** la conciliación. El reporte muestra partidas en tránsito.

## Flujo de caja

**Bancos → Flujo de caja** muestra, semana a semana durante 8 semanas, el saldo de hoy en caja y bancos más lo que se
espera cobrar y menos lo que hay que pagar:

- **Cobros:** facturas de venta pendientes, en su fecha de vencimiento.
- **Pagos:** facturas de proveedor pendientes; las ya vencidas cuentan en la semana actual (se deben hoy).
- **Nómina:** los roles aprobados y no pagados con su valor real; los meses sin rol, estimados con la última nómina.
- **Impuestos:** IVA y retenciones del mes cerrado, en su fecha de vencimiento, salvo los marcados como presentados.

El gráfico y el aviso rojo muestran desde qué semana el dinero no alcanzaría. Para probar escenarios: **¿Y si los clientes
pagan tarde?** (+15, +30 o +45 días) y **Contar los cobros ya vencidos**. Pulse una semana para ver el detalle; cada
movimiento lleva a su documento. Si su rol no puede ver alguna fuente (por ejemplo la nómina), el sistema lo avisa.
