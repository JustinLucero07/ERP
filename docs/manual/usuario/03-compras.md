# 3. Compras

Flujo completo (cada paso es opcional según el tamaño de la empresa):

**Solicitud → Orden de compra → Recepción → Factura de proveedor → Pago**

## Pasos

1. **Compras → Solicitudes:** un área pide productos o servicios. Al aprobarse, se convierte en orden de compra.
2. **Órdenes de compra → Nueva:** proveedor, productos, cantidades, precios, fecha esperada. Si hay flujo de aprobación, espera
   la aprobación. **Enviar** genera el PDF para el proveedor.
3. **Recepciones → Nueva** (o desde la orden, *Recibir*): cantidades recibidas, bodega, lotes y vencimientos. Ingresa al
   inventario. Se permiten recepciones parciales; la orden muestra lo pendiente.
4. **Facturas de proveedor → Nueva** (o desde la orden/recepción):
   - Número de factura y autorización del proveedor, fecha, líneas.
   - **Retenciones:** el sistema sugiere los códigos de retención de renta e IVA según el proveedor y el producto; ajuste si
     corresponde. Al contabilizar se emite el **comprobante de retención electrónico** al SRI.
   - Al **contabilizar** se crea la cuenta por pagar y el asiento (gasto o inventario, IVA, retenciones, proveedor).
   - Las compras de servicios o gastos sin recepción se registran directamente aquí.
5. **Pagos → Nuevo:** proveedor, cuenta bancaria o caja, facturas que se cancelan (total o parcial). Contabiliza el pago y lo
   registra en **Bancos**.

## Cuentas por pagar

**Compras → Cuentas por pagar:** saldo por proveedor y antigüedad (por vencer, 1–30, 31–60, 61–90, +90 días), con el detalle de
cada factura. Exportable.

## Correcciones

- Factura con error, ya contabilizada: **Anular** (reversa el asiento y la cuenta por pagar) y registrar la correcta.
- Devolución al proveedor: nota de crédito del proveedor sobre la factura original.
