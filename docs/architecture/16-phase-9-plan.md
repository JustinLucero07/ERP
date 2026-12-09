# Fase 9 — Ecuador al día, mejoras, asistente con IA y acabado profesional

> **Estado:** en construcción (9a).

Normativa revisada el 2026-12-09 en las fuentes oficiales del SRI:
- Ficha técnica de comprobantes electrónicos, esquema offline **v2.34** (27/07/2026).
- XSD de guía de remisión 1.1.0, liquidación de compra 1.1.0 y nota de débito 1.0.0.
- Resoluciones **NAC-DGERCGC25-00000014** y **NAC-DGERCGC25-00000017** (anulación).
- Resolución **NAC-DGERCGC26-00000027** (proveedores de sistemas de facturación) y su boletín 042 del 28/07/2026.
- Página de anexos: **ATS** (programa 1.19.0 del 23/09/2026, catálogo del 06/08/2026, ficha 07/02/2025, `at.xsd`) y **RDEP** (programa 3.19.0 para 2026, `RDEP.xsd` 2023).

Se divide en cuatro entregas, cada una con su aprobación.

| Entrega | Contenido |
|---|---|
| **9a** | Normativa SRI vigente, nota de débito, guía de remisión, liquidación de compra, ATS, RDEP y Formulario 107, apoyo a formularios 103/104 |
| **9b** | Ocho mejoras detectadas al escribir los manuales |
| **9c** | Módulo `assistant` (IA local en una KVM 2) |
| **9d** | Revisión de diseño de toda la interfaz e impresiones; prueba de instalación local y en la KVM 2 |

## 9a — SRI y Ecuador al día

### Normativa vigente que cambia el comportamiento actual

| Regla (fuente) | Qué hace el sistema |
|---|---|
| **RUC del proveedor del sistema** en `infoAdicional`, `<campoAdicional nombre="RUC Proveedor">` (ficha 2.34, anexo 26; Res. NAC-DGERCGC26-00000027; exigible desde fines de septiembre de 2026) | Variable de instalación `SRI_SOFTWARE_PROVIDER_RUC` (quien instala y da el servicio), con valor propio por empresa. Si existe, va en todos los comprobantes y en el RIDE. |
| **Gran Contribuyente** (ficha, anexo 24) | Nuevo parámetro por empresa con el número de resolución; leyenda en factura, NC y ND. |
| **Anulación** hasta el **día 7** del mes siguiente; NC, ND y retenciones requieren aceptación del receptor (salvo extranjeros o fallecidos); las **facturas a consumidor final no se anulan** desde el 01/01/2026 (Res. 25-14 reformada por 25-17) | Al anular un documento ya autorizado, el ERP valida el plazo, impide anular facturas a consumidor final y registra el estado "anulación solicitada en el SRI → anulada / rechazada por el receptor". El SRI no anula por servicio web: la solicitud se hace en SRI en Línea y se confirma en el ERP. |
| **Transmisión inmediata** desde 2026 | La fecha de emisión de un comprobante electrónico debe ser la de hoy (zona horaria de la empresa). Parámetro `ec.edoc.max_backdate_days` (0 por defecto, editable para el ambiente de pruebas o para la carga de datos demo). |
| **Notas de crédito** sin límite de 12 meses; solo en los casos del reglamento | Se quita cualquier límite de tiempo; el motivo es obligatorio. |
| **Código auxiliar obligatorio** para materiales de construcción (anexo 23) y transporte comercial (anexo 25, con placa) | Campo "Código auxiliar SRI" en el producto, que va en `codigoAuxiliar`; placa como dato del documento cuando aplica. |

### Documentos nuevos

| Documento | Origen en el ERP | XML |
|---|---|---|
| **Nota de débito** (05) | Ventas → Notas de débito: sobre una factura emitida, por intereses de mora, gastos de cobranza u otros cargos. Aumenta la cuenta por cobrar y genera asiento. | `notaDebito` 1.0.0 |
| **Guía de remisión** (06) | Desde un **despacho** o una **transferencia** entre bodegas: transportista (tercero), placa, fechas de inicio y fin del traslado, punto de partida, destinatarios, motivo y documento de sustento (factura). | `guiaRemision` 1.1.0 |
| **Liquidación de compra** (03) | Compras → Facturas de proveedor, tipo "Liquidación de compra": la empresa emite el comprobante a una persona natural sin RUC (cédula o pasaporte) con su propia numeración. Admite retención con documento de sustento 03. | `liquidacionCompra` 1.1.0 |

### Anexos y declaraciones

| Entregable | Contenido |
|---|---|
| **ATS** | XML mensual según la ficha y `at.xsd`: compras con retenciones y formas de pago, ventas agrupadas por cliente y tipo de comprobante, ventas por establecimiento y comprobantes anulados. Se descarga en ZIP para cargarlo en el DIMM / SRI en Línea. Validado contra el XSD oficial en los tests. |
| **RDEP** | XML anual por empleado (ingresos, aportes, deducciones, retenciones) según `RDEP.xsd`, y **Formulario 107** en PDF por empleado. |
| **103 y 104** | Pantalla "Declaraciones" con los valores por casillero del período: retenciones en la fuente por código (103), ventas y compras por tarifa, retenciones de IVA y crédito tributario (104). Los casilleros salen de `loc_data` de cada impuesto, así que no quedan fijos en el código. Exportable a Excel. Sirve de apoyo: la declaración se presenta en SRI en Línea. |

### Entidades nuevas
- `sales.debit_note` y `sales.debit_note_line`.
- `logistics`: `loc_ec.waybill` (guía de remisión) y `loc_ec.waybill_recipient` / `loc_ec.waybill_line`, en la localización porque es un documento propio del SRI.
- `purchasing.supplier_invoice.doc_kind` (`invoice` | `purchase_settlement`).
- `loc_ec.annulment` (seguimiento de anulaciones).
- `loc_ec.filing` (ATS/RDEP generados: período, archivo, totales, quién y cuándo).

### Endpoints
- `GET|POST /sales/debit-notes`, `POST /sales/debit-notes/:id/issue|void`.
- `GET|POST /ec/waybills`, `POST /ec/waybills/:id/issue|void`, `POST /ec/waybills/from-delivery/:id`.
- Liquidaciones: los mismos endpoints de facturas de proveedor, con `docKind`.
- `POST /ec/documents/:id/annulment` (solicitar, confirmar, rechazar).
- `GET /ec/filings/ats?year&month`, `GET /ec/filings/rdep?year`, `GET /ec/filings/form107/:employeeId?year`, `GET /ec/filings/declarations?form=103|104&year&month`.

### Pantallas
- Ventas → **Notas de débito**.
- Facturación electrónica → **Guías de remisión**, **Anexos (ATS / RDEP)**, **Declaraciones (103 / 104)**.
- Facturas de proveedor: opción "Liquidación de compra".
- Comprobantes SRI: panel de anulación con el plazo.

## 9b — Mejoras
1. Recuperar la contraseña por correo (enlace de un solo uso, 30 minutos).
2. Enviar las cotizaciones por correo con su PDF.
3. Enviar a cada empleado su rol de pago por correo.
4. Importar desde Excel las novedades de nómina y los conteos de las tomas físicas.
5. Reservar existencias al confirmar un pedido; liberarlas al despachar o cancelar.
6. Renovar un arriendo con un clic (contrato nuevo enlazado, con incremento opcional).
7. Certificado PDF del servicio en campo (plantilla editable).
8. Reprogramar arrastrando en el calendario de servicios en campo y en la agenda clínica.

## 9c — Asistente con IA
- Módulo `modules/assistant` con el punto de extensión `assistantTools` en el manifest: cada módulo declara herramientas de solo lectura, que se ejecutan con los permisos y la seguridad por filas del usuario.
- Búsqueda semántica en los manuales y en documentos de la empresa con **pgvector** (imagen `pgvector/pgvector` de Postgres 18).
- Proveedor de modelo intercambiable. Por defecto **Ollama** con un modelo pequeño (Qwen3.5 4B Q4) y uno de embeddings multilingüe, en una **KVM 2** aparte (`infra/ai/docker-compose.yml` con HTTPS y token). Opcionalmente, una API externa.
- Chat lateral en todas las pantallas, con respuestas en vivo, historial y auditoría de herramientas usadas. La IA nunca contabiliza ni emite: solo consulta o propone borradores.

## 9d — Acabado profesional
- Revisión de todas las pantallas: tipografía, espaciado, jerarquía, estados vacíos, de carga y de error, tablas, formularios, adaptación al celular y accesibilidad.
- Login, inicio y RIDE/impresiones con acabado de producto.
- Prueba de instalación con `install.sh --local` y luego en la KVM 2.
