# Fase 9 — Ecuador al día, mejoras, asistente con IA y acabado profesional

> **Estado:** 9a, 9b, 9c y 9d entregadas, pendientes de revisión. Queda validar la instalación en un servidor real (local con `install.sh --local` y luego la KVM 2).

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
| **103 y 104** | Pestaña de la pantalla "Anexos y declaraciones" con los valores del mes: retenciones en la fuente por código del SRI (103), y ventas y compras por tarifa de IVA, más las retenciones de IVA efectuadas (104). Se agrupa por los códigos del SRI de cada impuesto (`loc_data`), sin números de casillero fijos. Es un apoyo: la declaración se presenta en SRI en Línea. |

### Entidades nuevas
- `sales.debit_note` y `sales.debit_note_line`.
- `loc_ec.waybill` (guía de remisión), `loc_ec.waybill_recipient` y `loc_ec.waybill_line`, en la localización porque es un documento propio del SRI.
- `purchasing.supplier_invoice.doc_kind` (`invoice` | `purchase_settlement`).
- Seguimiento de anulaciones como columnas de `loc_ec.edocument` (`annulment_status`, `annulment_deadline`, `annulment_note`, `annulment_at`).
- Puertos nuevos para que la localización lea datos sin tocar tablas ajenas: `PurchasingDataPort` (compras con impuestos y retenciones), `PayrollDataPort` (totales anuales por empleado) y `SalesPort.shipment()` (mercadería de un despacho o factura).
- Los ATS/RDEP se generan bajo demanda (no se guardan): siempre reflejan los documentos vigentes.

### Endpoints
- `GET|POST /sales/debit-notes`, `POST /sales/debit-notes/:id/issue|void`.
- `GET|POST /ec/waybills`, `POST /ec/waybills/:id/issue|void`, `POST /ec/waybills/from-delivery/:id`.
- Liquidaciones: los mismos endpoints de facturas de proveedor, con `docKind`.
- `POST /ec/documents/:id/annulment` (solicitar, confirmar, rechazar).
- `GET /ec/filings/ats?year&month[&electronicSales]` (resumen) y `/ec/filings/ats/file` (ZIP), `GET /ec/filings/rdep?year` (vista previa) y `/ec/filings/rdep/file`, `GET /ec/filings/form107/:employeeId?year`, `GET /ec/filings/declarations?year&month`.

### Pantallas
- Ventas → **Notas de débito**.
- Facturación electrónica → **Guías de remisión** y **Anexos y declaraciones** (pestañas ATS, 103/104, RDEP y 107). Botones *Nota de débito* y *Guía de remisión* en la factura, y *Guía de remisión* en el despacho.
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

## 9a — Cómo quedó y cómo se verificó

- **Validación contra los XSD oficiales:** los seis comprobantes (factura 1.1.0, NC 1.1.0, ND 1.0.0, guía 1.1.0, liquidación 1.1.0,
  retención 2.0.0), el ATS (`at.xsd`) y el RDEP (`RDEP.xsd`) se validan en los tests con los esquemas del SRI guardados en
  `localization/ec/xsd/` (`xmllint-wasm`, sin depender de la máquina).
- **Datos actualizados:** tabla de impuesto a la renta 2026 (Res. NAC-DGERCGC25-00000043) y retenciones de renta del catálogo ATS
  del 06/08/2026 (312 → 2 %, 307 → 3 %, 3440 → 3 % y códigos nuevos 303A, 309, 311, 312A, 319, 322, 332G, 343A, 343B, 3482).
  La migración actualiza también las empresas existentes; los documentos ya emitidos conservan su tasa.
- **Plantilla RIDE:** se actualiza sola si la empresa nunca la editó (versión 1); si la personalizó, conserva la suya.
- **Pendiente de confirmar con un contador:** si el ATS debe incluir las ventas electrónicas (opción en pantalla) y el formato
  vigente del formulario 107 (el PDF muestra los valores por concepto, sin números de casillero).

## 9b — Cómo quedó

| Mejora | Implementación |
|---|---|
| Recuperar contraseña | `core.password_reset` (solo el hash del token), enlace de 30 min y un uso, máximo 3 por hora, misma respuesta exista o no la cuenta; al cambiarla se revocan las sesiones. Pantallas `/forgot-password` y `/reset-password`. |
| Cotización por correo | Plantilla editable `COTIZACION` (se crea sola si falta), PDF adjunto, marca la cotización como enviada. |
| Roles de pago por correo | Cada empleado recibe su rol en PDF; la respuesta lista quién no tiene correo. |
| Importar desde Excel | Importadores *contextuales* (`contextual: true` en el manifest): novedades de nómina y conteo de toma física, abiertos desde su documento con el parámetro ya puesto. Vista previa con errores por fila, todo o nada. |
| Reservas de stock | `inventory.reservation`; el pedido declara su reserva completa con `InventoryPort.setReservations` (idempotente) al confirmar, despachar, facturar y anular. Existencias muestra lo reservado; al confirmar se avisan los faltantes. |
| Renovar arriendo | `renewed_from_id`; el contrato nuevo se crea y activa en un paso (canon = el más alto del cronograma + incremento), la garantía pasa al nuevo. Terminar un contrato no libera la propiedad si otro contrato activo la ocupa. |
| Certificado de servicio | Plantilla editable `CERTIFICADO` con checklist, productos aplicados y firma del cliente. |
| Arrastrar para reprogramar | Calendario de servicios y agenda clínica; el servidor valida horarios y cruces. |

## 9c — Cómo quedó

- Módulo `modules/assistant` (siempre activo). Herramientas de solo lectura: `buscar_en_manual`, `fuentes_de_datos`, `consultar_datos`
  (sobre el `ReportingPort` nuevo, que aplica el permiso de cada fuente) y las que declaran los módulos (`assistantTools`; ejemplo:
  `sales.customer_balance`).
- Conocimiento: manuales de `docs/manual` (también dentro de la imagen) y notas por empresa; búsqueda híbrida (texto completo en
  español + vectores en `real[]` con similitud coseno, fusionadas por rango recíproco). Para miles de documentos, migrar a pgvector.
- Chat por SSE con `@LongRunning()` (nuevo en el núcleo): cada paso abre su propia transacción corta, así un modelo lento nunca
  retiene una transacción. Historial por usuario, llamadas a herramientas guardadas.
- Proveedores: Ollama nativo (`think: false` para respuestas rápidas) y cualquier API compatible con OpenAI. Sin modelo, responde
  con las secciones del manual.
- Infraestructura: `install.sh --ai` (Ollama en el mismo servidor) e `infra/ai/install-ai.sh` (KVM 2 con HTTPS y token).
- Probado con un modelo simulado determinista (`tests/integration/fake-llm.ts`): herramientas, permisos, historial, notas y modo sin modelo.

## 9d — Cómo quedó

- Barra superior con búsqueda/paleta de comandos (`Ctrl+K`), botón del asistente (`Ctrl+J`) y notificaciones; menú lateral con
  grupos plegables que recuerdan su estado; menú tipo cajón en celular y tableta.
- Componentes base: campos con anillo de foco y hover, botones con profundidad y respuesta al presionar, encabezados de tabla más
  legibles, fila seleccionada marcada, estados vacíos con icono, esqueletos de carga, fondo difuminado en paneles.
- Pantalla de ingreso, recuperación y nueva contraseña con un diseño común.
- Animaciones cortas y solo si el sistema no pide reducir el movimiento.
