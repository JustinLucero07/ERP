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

## Registrar una compra desde el comprobante electrónico

**Compras → Facturas de proveedor → Desde el SRI** evita digitar la factura:

1. **Clave de acceso:** escriba los 49 dígitos que están bajo el código de barras del RIDE, o pulse **Escanear** y apunte
   la cámara al código de barras (Chrome o Edge, en computadora o celular). El sistema descarga del SRI la factura
   autorizada; no necesita la clave de SRI en Línea.
   **Archivo XML:** o suba el XML que el proveedor le envió por correo.
2. Revise la vista previa (proveedor, número, fecha, productos y total) y pulse **Crear borrador**.
3. El sistema crea el proveedor si no existe, empareja cada línea con su producto (por el código del proveedor
   recordado, por su código o por el código de barras) y toma el IVA por su tarifa. Lo que no pudo emparejar queda
   como línea de texto.
4. Abra el borrador, asigne los productos que falten, agregue la **retención** y contabilice. Al contabilizar, el sistema
   **recuerda** qué producto suyo corresponde a cada código del proveedor: la próxima factura llega emparejada.

Avisos: si la factura no está emitida al RUC de la empresa, si el proveedor está registrado con otro nombre, si el
total calculado no coincide con el del comprobante o si ya estaba registrada (con un enlace a la existente). Un
comprobante «no autorizado» por el SRI no se registra.

## Cuentas por pagar

**Compras → Cuentas por pagar:** saldo por proveedor y antigüedad (por vencer, 1–30, 31–60, 61–90, +90 días), con el detalle de
cada factura. Exportable.

## Liquidación de compra

Cuando compra a una **persona sin RUC** (agricultor, artesano, extranjero sin residencia) usted emite el comprobante:

1. **Facturas de proveedor → Nueva**, campo *Documento* = **Liquidación de compra**. El proveedor debe estar registrado con
   cédula o pasaporte.
2. Registre los productos o servicios y, si corresponde, la retención (p. ej. código 311).
3. Al **contabilizar** recibe el número de la serie de la sucursal y se envía al SRI; la retención la cita como documento de
   sustento automáticamente.

## Correcciones

- Factura con error, ya contabilizada: **Anular** (reversa el asiento y la cuenta por pagar) y registrar la correcta.
- Devolución al proveedor: nota de crédito del proveedor sobre la factura original.
