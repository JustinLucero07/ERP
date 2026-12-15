# 4. Ventas y facturación electrónica

**Cotización → Pedido → Despacho → Factura → Cobro**. Se puede facturar directamente sin los pasos previos.

## Antes de facturar

1. **Facturación electrónica → Firma y parámetros:**
   - Suba la firma electrónica **.p12** y su clave (queda cifrada).
   - Elija el ambiente: **Pruebas** mientras valida con el SRI, **Producción** cuando esté listo.
   - Revise establecimiento y punto de emisión de cada sucursal.
2. **Ventas → Listas de precios** (opcional): precios por cliente, volumen o temporada. Se asignan al cliente en **Terceros**.

## Pasos

1. **Cotizaciones → Nueva:** cliente, productos, precios, descuentos, validez. **Enviar por correo** manda el PDF al cliente
   (o a otra dirección) y la marca como enviada; luego *aceptada* o *rechazada*. *Convertir en pedido* cuando el cliente acepta.
2. **Pedidos:** al **confirmar** se reserva la mercadería en la bodega (si falta stock, el sistema lo avisa). Desde el pedido:
   *Despachar* y/o *Facturar* (total o parcial); la reserva baja con cada despacho y se libera si el pedido se anula.
3. **Despachos:** salida de bodega (con lotes/series).
4. **Facturas → Nueva:**
   - Cliente (consumidor final si no tiene identificación, dentro del límite legal), sucursal, productos, forma de pago.
   - El sistema calcula IVA por producto y avisa si el cliente supera su cupo o si no hay existencias.
   - **Emitir:** contabiliza (asiento de venta y costo de venta), descarga inventario si no hubo despacho, crea la cuenta por
     cobrar, firma el XML y lo envía al SRI.
5. **Cobros → Nuevo:** cliente, cuenta bancaria o caja, facturas que cancela, y las **retenciones** que le hizo el cliente.

## Dictar una factura

**Ventas → Facturas → Dictar**: pulse el micrófono y diga la venta, o escríbala. Por ejemplo: «Factúrale a Distribuidora
Andes 10 detergentes a 5 dólares y 3 ácido cítrico, a crédito 30 días».

- El asistente propone el cliente, los productos, las cantidades (también en palabras: «veinte», «una docena»), los
  precios dichos y el plazo («de contado», «a 30 días»). Lo que no entendió o no encontró aparece como aviso.
- Corrija lo necesario (cada línea ofrece los productos parecidos) y pulse **Crear borrador**. Los precios que no dijo se
  toman de la lista del producto.
- La factura queda en **borrador**: se revisa y se emite como cualquier otra. El asistente nunca emite.

El dictado por voz funciona en Chrome, Edge y Safari; el navegador transcribe el audio y al sistema solo llega el texto.
Sin el modelo de IA configurado, el sistema entiende frases con la forma del ejemplo.

## Estado del comprobante electrónico

**Facturación electrónica → Comprobantes SRI** lista facturas, notas de crédito, retenciones y guías con su estado:

| Estado | Significado |
|---|---|
| Firmado / Enviado | En proceso; el sistema consulta al SRI y reintenta solo si no responde. |
| **Autorizado** | Válido. El RIDE (PDF) y el XML se envían al correo del cliente. |
| **Devuelto / No autorizado** | El SRI lo rechazó. Abra el comprobante para ver el mensaje, corrija (p. ej. el correo o la identificación del cliente) y **reenvíe**. |

## Notas de crédito, notas de débito y anulaciones

- **Nota de crédito** (devolución o descuento posterior): botón *Nota de crédito* en la factura (total o parcial). Reingresa el
  inventario si corresponde y se emite al SRI. Solo en los casos que permite el Reglamento de Comprobantes de Venta.
- **Nota de débito** (intereses por mora, gastos de cobranza, diferencias de precio): botón *Nota de débito* en la factura.
  Escriba cada cargo y su valor sin IVA; lleva el IVA de la venta, **se suma al saldo de la factura** y se cobra con ella.
  Se consultan en **Ventas → Notas de débito**.
- **Anular un comprobante autorizado**: el SRI no anula por sistema. Al anular la factura (o la nota) en el ERP queda una
  *anulación pendiente*: solicítela en **SRI en Línea → Anulación de comprobantes** hasta el **día 7 del mes siguiente** y
  registre el resultado en el comprobante (*Anulación aceptada* o *El receptor la rechazó*). Las notas de crédito, de débito y
  las retenciones necesitan la aceptación del receptor.
- Pasado el día 7, el sistema ya no permite anular: corrija con una nota de crédito o de débito.
- Las **facturas a consumidor final no se pueden anular** ni corregir con nota de crédito (norma vigente desde 2026). Revise
  bien antes de emitir.
- En **producción**, los comprobantes se emiten con la fecha de hoy: desde 2026 el SRI exige transmitirlos en el momento.

## Guía de remisión

Obligatoria cuando la mercadería viaja (venta con entrega, traslado entre bodegas o sucursales, consignación).

1. Desde la factura o el despacho: botón *Guía de remisión* (el destinatario, la mercadería y la factura de sustento se
   llenan solos). También desde **Facturación electrónica → Guías de remisión → Nueva guía** para traslados sin venta.
2. Complete el **punto de partida**, el **transportista** (identificación, nombre) y la **placa**, y las fechas de inicio y fin del traslado.
3. Puede tener varios destinatarios, cada uno con su dirección, motivo del traslado y mercadería.
4. **Emitir guía**: se numera con la serie de la sucursal y se envía al SRI. Imprima el RIDE para que acompañe la carga.

## Código auxiliar SRI de los productos

En la ficha del producto, campo **Código auxiliar SRI**. Es obligatorio para materiales de construcción (códigos F010101…F010804
del SRI) y para servicios de transporte comercial; el sistema lo pone en cada comprobante.

## Cuentas por cobrar

**Ventas → Cuentas por cobrar:** saldo por cliente y antigüedad; estado de cuenta en PDF para enviar al cliente.

## Cobranza automática

**Ventas → Cobranza automática**: el sistema envía por correo recordatorios de pago a los clientes, con su estado de
cuenta (todas sus facturas pendientes y el total).

1. Revise los **pasos**: por defecto, 3 días antes del vencimiento, el día del vencimiento, y 7 y 15 días después. Puede
   cambiar el día, el asunto y el texto de cada uno, agregar o quitar pasos. En los textos use `{{cliente}}`,
   `{{factura}}`, `{{vence}}`, `{{saldo}}`, `{{dias}}` (días de atraso) y `{{empresa}}`.
2. Excluya a los clientes que no deben recibirlos (por ejemplo, los que pagan por convenio).
3. Marque **Enviar recordatorios automáticamente** y pulse **Guardar**. El sistema revisa cada media hora.

Reglas: cada recordatorio se envía **una sola vez** por factura; un cliente nunca recibe dos el mismo día (si una factura
vence hoy no le llega también el de «3 días antes»); si el servidor estuvo apagado, un recordatorio atrasado se envía
hasta 3 días después. Los clientes **sin correo** se omiten y quedan anotados en **Últimos recordatorios**, para llamarlos.
**Enviar ahora** procesa los del día sin esperar.
