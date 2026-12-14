# 12. Inmobiliaria

Para administradoras de arriendos y promotoras que venden inmuebles a plazos.

## Propiedades

**Inmobiliaria → Propiedades → Nueva:** código, tipo (casa, departamento, local, terreno), proyecto, dirección, área, propietario
y estado (*disponible, arrendada, reservada, vendida*). El estado cambia solo con los contratos.

## Arriendos

1. **Arriendos → Nuevo:** propiedad, arrendatario, canon mensual, día de pago, inicio y plazo, garantía, recargo por mora.
2. **Activar:** genera el **calendario de cuotas** y marca la propiedad como arrendada. La garantía se cobra desde el contrato.
3. **Renovar:** crea y activa en un paso el contrato siguiente (mismo inquilino y condiciones, desde el día después del fin),
   con la duración que indique y el incremento sobre el último canon. La garantía cobrada pasa al nuevo contrato.
4. **Terminar** (al vencer o anticipadamente): cancela las cuotas futuras no facturadas y libera la propiedad (salvo que otro
   contrato activo, como su renovación, la mantenga arrendada).

## Ventas de inmuebles

1. **Ventas de inmuebles → Nueva:** propiedad, comprador, precio, entrada, número de cuotas y tasa de interés (sistema francés, o
   sin interés).
2. El sistema muestra la **tabla de amortización** (capital, interés, saldo) antes de confirmar.
3. **Activar:** reserva la propiedad y genera las cuotas. Al pagar la última, queda *vendida*.

## Cobranza

**Inmobiliaria → Cobranza:**
- **Facturar cuotas vencidas:** emite las facturas de todas las cuotas de arriendo y venta que ya llegaron a su fecha.
- **Recargos por mora:** calcula y factura el recargo de las cuotas atrasadas según cada contrato.
- **Cartera:** cuotas vencidas con sus **días de mora**. **Cobrar** registra el pago en el banco y la contabilidad.

## Mantenimiento

**Inmobiliaria → Mantenimiento:** solicitudes por propiedad (plomería, pintura…), responsable, costo y a quién se carga (propietario,
inquilino o la administradora).
