# 4. Ventas y facturación electrónica

**Cotización → Pedido → Despacho → Factura → Cobro**. Se puede facturar directamente sin los pasos previos.

## Antes de facturar

1. **Facturación electrónica → Firma y parámetros:**
   - Suba la firma electrónica **.p12** y su clave (queda cifrada).
   - Elija el ambiente: **Pruebas** mientras valida con el SRI, **Producción** cuando esté listo.
   - Revise establecimiento y punto de emisión de cada sucursal.
2. **Ventas → Listas de precios** (opcional): precios por cliente, volumen o temporada. Se asignan al cliente en **Terceros**.

## Pasos

1. **Cotizaciones → Nueva:** cliente, productos, precios, descuentos, validez. Imprima el PDF y márquela como *enviada*;
   luego *aceptada* o *rechazada*. *Convertir en pedido* cuando el cliente acepta.
2. **Pedidos:** desde el pedido: *Despachar* y/o *Facturar* (total o parcial).
3. **Despachos:** salida de bodega (con lotes/series).
4. **Facturas → Nueva:**
   - Cliente (consumidor final si no tiene identificación, dentro del límite legal), sucursal, productos, forma de pago.
   - El sistema calcula IVA por producto y avisa si el cliente supera su cupo o si no hay existencias.
   - **Emitir:** contabiliza (asiento de venta y costo de venta), descarga inventario si no hubo despacho, crea la cuenta por
     cobrar, firma el XML y lo envía al SRI.
5. **Cobros → Nuevo:** cliente, cuenta bancaria o caja, facturas que cancela, y las **retenciones** que le hizo el cliente.

## Estado del comprobante electrónico

**Facturación electrónica → Comprobantes SRI** lista facturas, notas de crédito, retenciones y guías con su estado:

| Estado | Significado |
|---|---|
| Firmado / Enviado | En proceso; el sistema consulta al SRI y reintenta solo si no responde. |
| **Autorizado** | Válido. El RIDE (PDF) y el XML se envían al correo del cliente. |
| **Devuelto / No autorizado** | El SRI lo rechazó. Abra el comprobante para ver el mensaje, corrija (p. ej. el correo o la identificación del cliente) y **reenvíe**. |

## Notas de crédito y anulaciones

- Devolución o descuento posterior: **Notas de crédito → Nueva** desde la factura original (total o parcial). Reingresa el
  inventario si corresponde y se emite al SRI.
- Una factura autorizada **no se elimina**: se anula en el portal del SRI y con nota de crédito en el sistema.

## Cuentas por cobrar

**Ventas → Cuentas por cobrar:** saldo por cliente y antigüedad; estado de cuenta en PDF para enviar al cliente.
