# Fase 10 — Diferenciadores, diseño y canales

> **Estado:** 10a y 10b entregadas y aprobadas; 10c entregada, pendiente de revisión. Las demás entregas esperan su aprobación y las decisiones marcadas con **Decisión**.

Origen: las 36 mejoras propuestas el 2026-12-15 (letras A–F). El usuario pidió hacerlas todas. Se agrupan en siete entregas, ordenadas de menor a mayor dependencia externa. Cada entrega se aprueba antes de pasar a la siguiente.

| Entrega | Contenido | Mejoras | Depende de terceros |
|---|---|---|---|
| **10a** | Experiencia y diseño | B11–B19, D25–D27 | No |
| **10b** | Inteligencia del negocio | A4, A5, A6, A7, A9 (correo), A10 | Consulta pública de RUC del SRI (opcional) |
| **10c** | Documentos inteligentes | A2, A3 | Servicio público de autorización del SRI |
| **10d** | Portales y canales | A1, A8, A9 (WhatsApp), D28 | **Decisión:** WhatsApp Cloud API (Meta) |
| **10e** | Verticales | C20–C24 | Mapas OpenStreetMap (gratuito) |
| **10f** | Integraciones | E29–E32 | **Decisión:** pasarela de pagos |
| **10g** | Comercial | F33–F36 | No |

Principios que se mantienen: todo es un módulo o una extensión del manifiesto (nada en el núcleo que dependa de un rubro), todo con permisos y auditoría, la IA solo lee y solo propone borradores que una persona confirma.

---

## 10a — Experiencia y diseño

### Entidades
| Tabla | Para qué |
|---|---|
| `core.user_preference` (user_id, company_id nullable, key, value jsonb, updated_at) | Preferencias por usuario (y por empresa cuando aplica): tema, distribución del inicio, vistas guardadas de las tablas, lista de primeros pasos ocultada. Con RLS por usuario. |
| `core.company.settings.brand` (jsonb existente) | Color de marca de la empresa. |
| `core.refresh_token` + `device_hash` | Reconocer un dispositivo nuevo al ingresar. |

### Extensión del manifiesto
`checklist`: pasos de puesta en marcha que declara cada módulo (código, título, enlace, permiso y una clase que responde si está hecho). El núcleo declara los suyos (datos de la empresa, usuarios); `loc-ec` declara la firma electrónica y el ambiente del SRI; inventario, ventas y compras declaran su primer producto, cliente y factura.

### Endpoints
| Método y ruta | Uso |
|---|---|
| `GET/PUT/DELETE /me/preferences/:key` | Leer y guardar una preferencia (por empresa activa si la clave lo indica) |
| `GET /onboarding/checklist` | Pasos de puesta en marcha con su estado |
| `GET /search?q=` | Búsqueda global en terceros, productos y documentos (cada módulo aporta su buscador con su permiso) |
| `GET /system/status` | Último respaldo, espacio, versión, estado de los servicios (solo administradores) |
| `PATCH /me` y `POST /me/password` | Perfil y cambio de contraseña desde «Mi cuenta» |
| (existentes) `/auth/mfa/enroll|activate|disable` | Doble factor, ahora con pantalla propia |

### Pantallas y cambios visuales
- **Inicio personalizable:** modo edición para ocultar, ordenar (arrastrar o con teclado) y cambiar el tamaño de cada indicador; se guarda por usuario y empresa. Lista de **primeros pasos** con barra de progreso.
- **Modo oscuro** (claro, oscuro o según el sistema) y **color de marca** por empresa (Configuración → Empresa).
- **Ctrl+K con acciones y búsqueda:** crear documentos («nueva factura», «nuevo cliente»…), abrir un tercero, producto o factura por nombre o número, cambiar de tema.
- **Tablas:** selección múltiple con exportación a Excel de lo seleccionado, **vistas guardadas** con sus filtros, edición directa del precio de venta en Productos.
- **Gráficos con detalle:** al hacer clic en una barra se abre el listado de ese período.
- **Mi cuenta:** perfil, contraseña, doble factor con código QR, dispositivos con sesión abierta y cierre de sesión remoto, tema.
- **Aviso de ingreso desde un dispositivo nuevo** (notificación y correo).
- **Estado del sistema:** último respaldo, tamaño, versión.
- **App instalable (PWA):** manifiesto, íconos y botón «Instalar aplicación». El trabajo sin conexión llega en 10e (técnicos y vendedores).
- **Movimiento y accesibilidad:** animación de entrada de páginas, conteo animado de indicadores, enlace «saltar al contenido», roles ARIA completos en la paleta, carga diferida del asistente y los gráficos. Todo respeta «reducir movimiento».

---

## 10b — Inteligencia del negocio

| Mejora | Entidades | Endpoints | Pantallas |
|---|---|---|---|
| **A4 Semáforo tributario** | — (calcula desde ventas, compras, retenciones y comprobantes) | `GET /ec/tax-calendar?period=` | Facturación electrónica → Obligaciones del mes: vencimiento según el 9.º dígito del RUC, valor estimado de IVA y retenciones, y alertas previas (comprobantes sin autorizar, retenciones faltantes, plazo de anulación) |
| **A5 Resumen diario** | `core.user_preference` (suscripción) | `POST /me/digest/test` | Mi cuenta → Resumen diario (hora y canal). Tarea programada que arma el resumen con los indicadores del usuario |
| **A6 Alertas inteligentes** | `core.insight` (código, severidad, entidad, datos, estado) | `GET /insights`, `POST /insights/:id/dismiss` | Tarjeta «Atención» en el inicio. Reglas declaradas por los módulos (`insights` en el manifiesto): venta bajo costo, cliente que paga cada vez más tarde, días de stock restantes, margen que cae |
| **A7 Flujo de caja proyectado** | — | `GET /banking/cash-forecast?weeks=8` | Bancos → Flujo de caja: saldo actual más cobros por vencer menos pagos, nómina e impuestos, por semana; escenarios con días de retraso de cobro |
| **A9 Cobranza automática (correo)** | `sales.dunning_policy`, `sales.dunning_log` | CRUD de políticas, `GET /sales/dunning/log` | Ventas → Cobranza automática: recordatorios antes y después del vencimiento con el estado de cuenta en PDF |
| **A10 Configuración en 10 minutos** | — | `GET /ec/ruc/:ruc` (consulta pública del SRI, con caché) | El asistente de configuración completa la razón social, la dirección y la actividad desde el RUC y propone el rubro |

## 10c — Documentos inteligentes

| Mejora | Cómo |
|---|---|
| **A2 Compra desde el comprobante** | Se lee la **clave de acceso** (49 dígitos) del código de barras del RIDE con la cámara (o se pega o se sube el XML o el PDF). El ERP descarga el XML autorizado del servicio web público de autorización del SRI y arma un **borrador** de factura de proveedor: crea el proveedor si no existe, empareja productos por código o descripción (recuerda el emparejamiento) y sugiere la retención. Sin modelo de visión: es exacto. |
| **A2 Dictado** | El navegador convierte la voz en texto; el asistente devuelve un **borrador** de factura o cotización (cliente, productos, plazo) que el usuario revisa y emite. Es la primera herramienta que propone una escritura: solo crea borradores. |
| **A3 Comprobantes recibidos del SRI** | Se sube el reporte «Comprobantes electrónicos recibidos» que entrega SRI en Línea (TXT) o la lista de claves. El ERP descarga cada XML, lo compara con las compras registradas y muestra los que faltan, con un botón para crearlos. **No se guardan claves del SRI en Línea:** automatizar ese ingreso es frágil y riesgoso. |

## 10d — Portales y canales

| Mejora | Cómo |
|---|---|
| **A8 Portal del cliente** | Enlace con token firmado y caducidad (o usuario externo con correo y código de un solo uso). El cliente ve sus facturas, descarga el XML y el RIDE, consulta su saldo y su estado de cuenta y sube el comprobante de transferencia. Variantes: inquilino (cuotas y contrato) y paciente (citas y recetas). |
| **A1 Asistente por WhatsApp** | WhatsApp Cloud API (Meta): cada usuario vincula su número desde Mi cuenta con un código. Los mensajes van al mismo motor del asistente, con los permisos de ese usuario y la empresa activa. |
| **A9 Cobranza por WhatsApp** | Plantillas aprobadas por Meta para los recordatorios. |
| **D28 Aprobaciones en el celular** | Notificaciones push (Web Push con la PWA) con los botones Aprobar o Rechazar, que piden el PIN o el doble factor. |

**Decisión:** WhatsApp Cloud API requiere una cuenta de Meta Business, un número dedicado y plantillas aprobadas, y Meta cobra por conversación. Si no se quiere, se reemplaza por Telegram (gratuito) o solo correo y push.

## 10e — Verticales

| Rubro | Mejoras |
|---|---|
| Inmobiliaria (C20) | Mapa de propiedades (OpenStreetMap y Leaflet) con color por estado; contrato de arriendo en PDF desde plantilla con firma dibujada del inquilino (la firma electrónica con certificado queda como opción futura); reajuste anual automático del canon (porcentaje o índice). |
| Óptica (C21) | Recordatorio del control anual (correo o WhatsApp); ficha visual de la receta (OD/OI); seguimiento del pedido al laboratorio con aviso al paciente. |
| Servicios en campo (C22) | Mapa y orden de las visitas del día; fotos de antes y después en el certificado; firma en el celular; **QR por equipo o trampa** que abre la hoja de registro. |
| Manufactura (C23) | Tablero de producción en tiempo real; simulador de costo (variación de materias primas). |
| Distribución (C24) | Orden óptimo de la ruta (vecino más cercano con 2-opt); **venta en ruta sin conexión** (PWA con cola local y sincronización); ranking de vendedores con metas. |

## 10f — Integraciones

| Mejora | Cómo |
|---|---|
| **E29 Conciliación bancaria inteligente** | Importación de extractos en CSV o Excel con plantillas por banco (Pichincha, Guayaquil, Produbanco, Pacífico, editable) y sugerencias de emparejamiento por monto, fecha y referencia, con nivel de confianza. |
| **E30 Pagos en línea** | Botón y QR de pago en la factura, el portal y los recordatorios; el pago confirmado crea el cobro. **Decisión:** pasarela (Payphone, Kushki, Datafast o ninguna). |
| **E31 Catálogo en línea** | Página pública por empresa con productos, precios y existencia, y pedido que llega como cotización. |
| **E32 API pública** | Portal de documentación OpenAPI con ejemplos, llaves de API por aplicación y catálogo de webhooks (ya existen las llaves y los webhooks desde 1b). |

## 10g — Comercial

| Mejora | Cómo |
|---|---|
| **F33 Planes por rubro** | Sitio público (`apps/site`) con una página por rubro, capturas y comparativa. |
| **F34 Demo pública** | Instalación demo con datos ficticios que se reinicia cada noche (tarea de mantenimiento) y un aviso visible de «datos de prueba». |
| **F35 Migración asistida** | Plantillas de importación por rubro y un recorrido guiado de importación (terceros → productos → saldos iniciales → cartera). |
| **F36 Privacidad** | Mensaje «la IA corre en su servidor» en el sitio y en la pantalla del asistente, con la política de datos. |
