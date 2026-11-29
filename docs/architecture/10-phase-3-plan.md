# 10 — Plan de la Fase 3 (Ventas, cartera y facturación electrónica SRI)

> **Estado:** entregada (ver README → "Ventas y facturación electrónica"). Pendiente de revisión.

## Alcance de esta entrega
**Ventas (`modules/sales`)**: perfil comercial del cliente (plazo, cupo de crédito, lista de precios), listas de precios con escalas
por cantidad, cotizaciones → pedidos → despachos → facturas, notas de crédito (con devolución opcional de mercadería),
cobros con aplicación a facturas y anticipos, cartera por antigüedad y estado de cuenta, control de cupo de crédito.

**Localización Ecuador (`localization/ec`)**: comprobantes electrónicos **factura (01), nota de crédito (04) y comprobante de
retención (07)**: XML según ficha técnica, clave de acceso de 49 dígitos, firma **XAdES-BES** con el certificado .p12 de la empresa
(guardado cifrado), envío a los servicios web del SRI (recepción y autorización, esquema *offline*), reintentos en cola, RIDE en PDF
con código de barras, envío por correo al cliente con XML y RIDE. Ambiente de pruebas/producción por empresa.
Tabla de retenciones (renta e IVA) editable, sembrada por la localización.

**Compras**: retenciones en la factura de proveedor (el saldo por pagar se reduce) y su comprobante de retención electrónico.

**Núcleo**: cálculo de impuestos compuestos (ICE antes de IVA), servicio de correo (SMTP; Mailpit en desarrollo).

## Decisiones
| Tema | Decisión |
|---|---|
| Comunicación ventas → inventario | Igual que compras: `InventoryPort`. Una factura sin despacho previo descarga el inventario en la misma transacción. |
| Comunicación ventas → SRI | Ventas publica `sales.invoice.issued`; la localización EC tiene un suscriptor **asíncrono** que firma y envía (si el SRI no responde, se reintenta; la venta ya quedó registrada). El esquema *offline* del SRI permite entregar el comprobante antes de la autorización. |
| Numeración | Facturas, notas de crédito y retenciones usan series por sucursal y punto de emisión: `{branch}-{point}-{seq:9}` (sin huecos). |
| Certificado | .p12 cifrado con AES-256-GCM (`SECRETS_KEY`); nunca se devuelve por la API. |
| Pruebas sin SRI | Los tests usan un **simulador local de los servicios web del SRI** y un certificado autofirmado. La validación real contra el ambiente de pruebas del SRI requiere el certificado de la empresa. |

## Queda para la siguiente entrega (3b)
Guía de remisión electrónica, liquidación de compra, nota de débito, ATS, punto de venta (POS) y reservas de stock por pedido.

## Cómo quedó implementado

| Pieza | Dónde | Notas |
|---|---|---|
| Registro del comprobante | Suscriptor **síncrono** de `sales.invoice.issued`, `sales.credit_note.issued`, `purchasing.withholding.issued` | Genera la clave de acceso y el XML **en la misma transacción** que la venta: si el XML no se puede generar (cliente sin identificación válida, impuesto sin códigos SRI, consumidor final sobre el límite legal) la venta no se emite. |
| Firma, envío y autorización | Suscriptor **asíncrono** (worker) + reintento manual | Cada paso se guarda en su propia transacción; si el SRI no responde o está "EN PROCESO" la cola reintenta con espera exponencial. "CLAVE ACCESO REGISTRADA" se trata como recibido (reenvío idempotente). |
| Firma XAdES-BES | `localization/ec/src/sri/signer.ts` | RSA-SHA1, C14N inclusiva, 3 referencias (SignedProperties, certificado, comprobante). Verificada en los tests con una implementación independiente (`xml-crypto`). |
| RIDE | Plantilla Handlebars editable (`ec.edocument`, código `RIDE`) sembrada con la empresa | Código de barras Code 128 de la clave de acceso; marca "sin valor tributario" mientras no esté autorizado. |
| Anulación | Anular una factura en el ERP marca el comprobante; si ya estaba autorizado se indica solicitar la anulación en el portal del SRI | El SRI no anula por servicio web. |
| Devoluciones | `InventoryPort.sourceMoves()` | La nota de crédito devuelve la mercadería a los **mismos lotes/series** y al costo con que salió. |
| Parámetros por empresa | Configuración del módulo `loc-ec` | Ambiente, contabilidad obligatoria, contribuyente especial, RIMPE, agente de retención, dirección matriz, envío automático y por correo. |
| Retenciones | Impuestos `withholding_income` / `withholding_vat` con `loc_data.sri.codigoRetencion` | Sembrados por la localización; se editan como cualquier impuesto. |
