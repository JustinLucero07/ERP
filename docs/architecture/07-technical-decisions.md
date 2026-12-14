# 07 — Decisiones técnicas (ADR resumidos)

Estado: **Propuesto** hasta aprobación. Las marcadas con ⚠️ afectan la escalabilidad y requieren confirmación explícita.

| # | Decisión | Elegido | Alternativas consideradas y por qué no |
|---|---|---|---|
| D1 ⚠️ | Estilo | **Monolito modular** | Microservicios: transacciones distribuidas en cada venta, operación compleja para un VPS. |
| D2 ⚠️ | Tenencia | **BD compartida, `company_id` + RLS**, tenant como agrupador | Esquema por empresa: migraciones N veces, reportes de grupo difíciles. BD por empresa: costoso, inviable con 50+ empresas. Si un cliente exige aislamiento físico, se le da su propia instalación (mismo código). |
| D3 ⚠️ | Consistencia entre módulos | **Híbrida**: suscriptores síncronos en la misma transacción + async vía outbox | Todo async: la venta queda "emitida" sin asiento si falla contabilidad; conciliar después es doloroso. Todo sync: el SRI caído bloquearía las ventas. |
| D4 | Backend | **NestJS 11 + TypeScript** | Laravel/Django válidos, pero un solo lenguaje (TS) en back, front y validaciones de reglas simplifica. |
| D5 ⚠️ | Acceso a datos | **Drizzle ORM** + migraciones SQL versionadas por módulo | Prisma: `pgSchema` multiesquema y RLS con `SET LOCAL` más incómodos, consultas de reportes limitadas. TypeORM: mantenimiento irregular. MikroORM: buena *unit of work* pero más magia. Drizzle es cercano a SQL, tipado y ligero. |
| D6 | Base de datos | **PostgreSQL 18** (uuidv7 nativo, JSONB, RLS, particionado) | — |
| D7 | Colas | **BullMQ sobre Valkey 8** | Redis 8 usa licencia AGPL/RSAL; Valkey es BSD y 100 % compatible. Se puede usar Redis si se prefiere. |
| D8 ⚠️ | Archivos | Interfaz S3; por defecto **SeaweedFS o Garage**; MinIO opcional | MinIO cambió su distribución comunitaria en 2025 (sin imágenes/consola en la edición libre). Se confirma la opción en Fase 8; el código solo habla S3. |
| D9 | PDF | **Gotenberg** (Chromium en contenedor) | Puppeteer embebido: pesa en el worker y es más frágil. |
| D10 | Plantillas | **Handlebars** | Liquid también sirve; Handlebars tiene mejor soporte en Node. |
| D11 | Reglas | **JsonLogic** | json-rules-engine: más verboso; DSL propio: costo de mantenimiento. JsonLogic corre igual en navegador y servidor. |
| D12 | Dinero | `numeric(20,6)` + **decimal.js** | Float: errores de redondeo inaceptables en contabilidad. |
| D13 | IDs | **UUIDv7** | Autoincrement: filtra volumen de negocio, choca en importaciones/multiempresa. UUIDv4: peor localidad de índice. |
| D14 | Auth | Propia: **argon2id + JWT corto (15 min) + refresh rotativo en cookie httpOnly + TOTP opcional**; API keys para integraciones | Keycloak: otro servicio pesado que operar; se puede añadir OIDC/SSO después sin cambiar permisos. |
| D15 | Auditoría | **Trigger de BD** + variables de sesión | Interceptor de app: no captura lo que escriben los suscriptores ni scripts. |
| D16 | Frontend | **Next.js (App Router) + Tailwind + shadcn/ui + TanStack Table/Query + react-hook-form + zod + next-intl** | — |
| D17 | Contrato API | REST `/api/v1`, **OpenAPI** generado por `@nestjs/swagger`, cliente TS generado | GraphQL: no aporta para este caso y complica permisos por campo. |
| D18 | Monorepo | **pnpm + Turborepo** | Nx: más potente pero más pesado de configurar. |
| D19 | Tests | **Vitest** (dominio), **Testcontainers** con Postgres real (integración/RLS), **Playwright** (e2e web) | Mockear la BD: no detectaría errores de RLS, triggers o concurrencia. |
| D20 | Fronteras | **dependency-cruiser** en CI | Solo convención: se rompe en semanas. |
| D21 | Observabilidad | Logs JSON con **pino** (request_id), health checks; OpenTelemetry opcional | — |
| D22 | Backups | `pg_dump` diario + retención + copia a almacenamiento externo (restic); restauración probada | Se detalla en Fase 8. |

## Riesgos identificados

1. **Alcance**: el enunciado equivale a varios años-persona. Mitigación: entregar por fases verticales funcionales y priorizar
   el flujo crítico (venta → inventario → cartera → asiento → SRI) antes de amplitud de pantallas.
2. **SRI**: la firma XAdES-BES con .p12 es delicada. Se necesita un **certificado de pruebas** y acceso al ambiente de pruebas antes de Fase 3.
3. **Costeo FIFO con fechas retroactivas**: documentos con fecha anterior obligan a recalcular capas. Se propone bloquear fechas
   anteriores al último cierre de inventario y recalcular en background lo intermedio.
4. **Rendimiento de suscriptores síncronos**: una factura de 500 líneas genera muchos movimientos en una transacción. Se
   medirá en Fase 2–4 con datos de prueba voluminosos.

## Ajustes durante la Fase 1a

| # | Ajuste | Motivo |
|---|---|---|
| D4 | NestJS **12** (solo ESM) | Versión estable vigente; todo el monorepo es ESM. |
| D5 | Drizzle para consultas tipadas; **migraciones en SQL escritas a mano** por paquete con un migrador propio (checksum, orden por dependencias, bloqueo consultivo) | Las políticas RLS, triggers de auditoría, particiones y grants se expresan mejor en SQL que en el generador de Drizzle. Las migraciones aplicadas son inmutables. |
| — | **TypeScript 6.0** (no 7.0) | TS 7 (compilador nativo) aún no garantiza los decoradores con metadatos que usa NestJS. SWC compila; `tsc` solo verifica tipos. |
| D7 | BullMQ 6 recibe una instancia de `ioredis` | BullMQ 6 ya no carga ioredis automáticamente en ESM. |
| D14 | TOTP implementado según RFC 6238 sin dependencias (verificado con los vectores oficiales) | Evita depender de una librería para 60 líneas de código crítico. |
| D15 | El trigger de auditoría guarda solo los campos cambiados (sin `updated_at`/`version`) y excluye secretos (`password_hash`, `mfa_secret`) | Auditoría legible y sin filtrar credenciales. |
| — | Dos roles de BD: dueño del esquema (migraciones) y `erp_app` (sin `BYPASSRLS`, sin `DELETE` en tablas de negocio, sin escritura en `audit_log`) | Aunque la aplicación tenga un bug, la base de datos impide ver otra empresa, borrar físicamente o alterar la auditoría. |
| — | Tokens: access JWT de 15 min en memoria del navegador + refresh opaco rotativo en cookie httpOnly `SameSite=Strict`; reuso de un refresh revoca toda la sesión (con 20 s de gracia para pestañas simultáneas) | Robo de token detectable sin romper el uso normal. |
| — | Las APIs de *API keys* y la cola de eventos fallidos pasan a la Fase 1b junto con webhooks | Se entregan con su caso de uso real (integraciones). |

## Ajustes durante la Fase 1b

| Tema | Decisión | Motivo |
|---|---|---|
| D8 Archivos | **SeaweedFS** como S3 de desarrollo; driver de disco local para instalaciones pequeñas y tests | Un solo contenedor sin configuración extra; el código solo habla S3. |
| D11 Reglas | Evaluador **JsonLogic propio** (subconjunto cerrado) en lugar de una librería | Seguridad (sin acceso a prototipos), sin dependencias, mismo comportamiento probado. |
| D9 PDF | Gotenberg con JavaScript deshabilitado en Chromium; plantillas Handlebars sin parciales y con escape HTML | Una plantilla no puede ejecutar código ni inyectar HTML desde los datos. Las vistas previas se muestran en un iframe `sandbox` con CSP. |
| Workflows | Definición como JSON validado (versionada como un todo); instancias, historial y aprobaciones normalizadas; separación de funciones (nadie aprueba su propia solicitud) | Edición atómica y control interno. |
| Webhooks | Firma `t=…,v1=HMAC-SHA256`, reintentos con backoff exponencial (hasta 10), bloqueo de IPs privadas/loopback salvo `WEBHOOKS_ALLOW_PRIVATE` | Integraciones confiables y sin abrir la red interna (SSRF). Riesgo residual: *DNS rebinding* entre la verificación y el envío. |
| API keys | Por empresa, solo con permisos explícitos (nunca `*` ni más de los del creador), hash SHA-256, se muestran una vez | Mínimo privilegio para integraciones; quedan identificadas en la auditoría (`request_id = apikey:<prefijo>:…`). |
| Adjuntos | Subida a través de la API (sin URLs públicas); los tipos que el navegador podría ejecutar se descargan, nunca se muestran en línea | Seguridad y funcionamiento detrás de proxy. |

## Ajustes durante la Fase 3

| Tema | Decisión | Motivo |
|---|---|---|
| Firma electrónica | XAdES-BES implementada con `node-forge` (lectura del .p12 y RSA) y XML canónico generado por el propio emisor | Las librerías XAdES de Node están abandonadas; generar el XML ya canónico evita depender de un canonicalizador. Se verifica con `xml-crypto` en los tests. |
| Secretos | `.p12` y su contraseña cifrados con AES-256-GCM usando `SECRETS_KEY` | La base de datos y los respaldos nunca contienen la firma en claro. Perder la clave obliga a volver a cargar las firmas. |
| SRI caído | La venta nunca espera al SRI: el comprobante se valida al emitir y se envía después | Cumple D3: el SRI no bloquea la operación y el esquema *offline* lo permite. |
| Correo | `nodemailer` por SMTP; Mailpit en desarrollo | Sin servicios pagos; cualquier SMTP sirve en producción. |
| Hojas laterales de documentos | Ancho máximo 64 rem | Los editores de líneas con impuestos no cabían en 48 rem. |

## Ajustes durante la Fase 4

| Tema | Decisión | Motivo |
|---|---|---|
| Matriz contable | Reglas JSON por evento (lado, rol, monto, por línea/impuesto/movimiento, condición JsonLogic) + resolución de cuentas por rol de lo específico a lo general | Configurable por empresa sin código; montos negativos invierten el lado, así reversos y devoluciones usan las mismas reglas. |
| Consistencia | Contabilidad es suscriptor **síncrono**: si falta una cuenta o el período está cerrado, el documento de origen no se emite | Cumple "registrar una vez, impactar en todo": no existen ventas sin asiento. |
| Numeración de asientos | Sin huecos por empresa (`AS-{yyyy}-{seq:6}`) | Libro diario correlativo. Límite conocido: serializa las emisiones de una misma empresa (≈20/s); alternativa documentada en 11-phase-4-plan. |
| Reportes | Agregación directa sobre `journal_line` con índices | Suficiente para pymes; saldos por período materializados cuando el volumen lo exija. |
| Exportación | `exceljs` (Excel con números reales) y Gotenberg (PDF) como servicios del núcleo | Reutilizables por los reportes de la Fase 7. |

## Ajustes durante la Fase 5

| Tema | Decisión | Motivo |
|---|---|---|
| Fórmulas de nómina | Evaluador propio (aritmética decimal, `if`, `min/max/round`, tablas progresivas), sin ejecución de código | Legible para personal de talento humano y seguro; el mismo motor sirve a futuros cálculos configurables. |
| Reglas legales | Puerto `PayrollRules` implementado por la localización (parámetros, tablas, conceptos sembrados) | Otro país = otra localización, sin tocar el módulo de nómina. |
| Control interno | Quien calcula un rol no puede aprobarlo; nadie aprueba su propia solicitud de permiso | Separación de funciones exigible en auditoría. |

## Ajustes durante la Fase 6a

| Tema | Decisión | Motivo |
|---|---|---|
| Verticales sin tocar el núcleo | Los verticales hablan con inventario, ventas y contabilidad solo por puertos (`InventoryPort`, `SalesPort`, `AccountingPort`) y eventos genéricos (`accounting.posting.requested` / `reversal.requested`) | Agregar un vertical no modifica módulos existentes; contabilidad no conoce manufactura ni servicios. |
| Reglas contables de un vertical | El vertical instala sus roles y reglas con `ensureRole`/`ensureRule` (idempotente) al activarse, o al activarse contabilidad después | La matriz sigue siendo editable por la empresa; el vertical solo aporta valores iniciales. |
| Costo del lote | Materiales al costo real de salida según el método de costeo de la empresa (lotes elegidos por FEFO) + mano de obra e indirectos absorbidos con contrapartidas propias | Costo por lote auditable y conciliable con el mayor (producción en proceso queda en cero al cerrar). |
| Horarios de servicios | Horas guardadas en UTC; la hora preferida se interpreta en la zona horaria de la empresa | Sin errores por cambio de zona; en Ecuador continental UTC−5 fijo. |
| Firma de conformidad | Imagen PNG en la orden (excluida del registro de auditoría para no duplicarla); fotos como adjuntos genéricos | Evidencia legible sin inflar la auditoría; las fotos usan el almacenamiento S3 existente. |
| Numeración de servicios | Series sin bloqueo (pueden quedar huecos) para contratos y órdenes de trabajo; órdenes de producción correlativas | Programar cientos de visitas no serializa a los coordinadores; ni contratos ni visitas son documentos tributarios. |

## Ajustes durante la Fase 6b

| Tema | Decisión | Motivo |
|---|---|---|
| Cobros desde verticales | `SalesPort` suma `collect()` e `invoices()`; POS, arriendos, óptica y rutas cobran y consultan saldos sin leer tablas de ventas | Un solo lugar para la cartera; los verticales no dependen del esquema de ventas. |
| Seguridad al facturar desde un vertical | Ventas sigue exigiendo sus permisos (por sucursal) aunque la factura la pida un vertical; los roles que siembra cada vertical incluyen los de ventas que necesitan | Un vertical no abre una puerta trasera a la facturación. |
| Garantías | Cobro sin factura, sin aplicar: queda como saldo a favor del inquilino en su cuenta por cobrar | No es ingreso; se aplica a cuotas o se devuelve desde Ventas. |
| Historia clínica | La atención guarda una copia de su plantilla; una atención firmada es inmodificable por la aplicación y por un *trigger* de la base; correcciones con adendas | Requisito legal de integridad de la historia; editar plantillas no altera lo registrado. |
| Agenda | Bloqueo transaccional (*advisory lock*) por profesional al agendar | Dos recepcionistas no pueden tomar el mismo horario a la vez; no bloquea las agendas de otros profesionales. |
| POS | La venta (factura + cobros) es una sola transacción: si el pago no cubre el total, no se emite nada | Sin facturas huérfanas; la numeración sin huecos se conserva. |
| Comisiones | Atribución: POS o ruta explícitos, luego cliente asignado a una ruta, luego usuario emisor; quien calcula no aprueba | Configurable sin tocar ventas; separación de funciones como en nómina. |
| Roles por módulo | Cada vertical usa códigos de rol propios (`pos_cashier`, no `cashier`) | Ventas ya define `cashier`; un código compartido hacía que el vertical omitiera sus permisos. |

## Ajustes durante la Fase 7

| Tema | Decisión | Motivo |
|---|---|---|
| Extensiones declarativas | El manifest suma `datasets`, `widgets`, `importers`, `businessProfiles` y `scheduled`; el núcleo y `reporting` solo los recorren | Un vertical nuevo trae sus reportes, indicadores, importaciones y tipo de negocio sin tocar el núcleo. |
| Constructor de reportes | Cada fuente es un SELECT escrito por su módulo; el usuario elige claves de una lista blanca (identificadores entre comillas) y los valores van como parámetros; se ejecuta con la seguridad por filas y el permiso de la fuente | Flexible para el usuario sin abrir inyección SQL ni saltarse permisos. Límite de 5.000 filas en pantalla y 50.000 al exportar; para volúmenes mayores, vistas materializadas por módulo. |
| Importación | Cada fila (o grupo) se importa con los servicios del módulo dentro de un `SAVEPOINT`; la vista previa descarta todo y la importación es todo o nada. `DbService.savepoint()` también deshace eventos en cola, tareas post-commit y caché | La validación es exactamente la de las pantallas (RUC, reglas, numeración, asientos), no una copia que se desactualiza. Máximo 5.000 filas por archivo en la petición; archivos más grandes se procesarían en el worker. |
| Programación de reportes | Tarea periódica del worker; cada envío se "reclama" moviendo su próxima ejecución antes de enviarlo y corre como el usuario que lo programó | Varios workers no envían dos veces, y un reporte nunca muestra lo que su dueño no podría ver. |
| Dashboard | Cada widget se calcula en su propio savepoint | Un indicador que falla no rompe los demás. |
| Asistente | La creación de empresa acepta una lista explícita de módulos (más dependencias) en lugar del plan | Un tipo de negocio arma su combinación sin activar y desactivar módulos. Los datos de ejemplo no impiden crear la empresa si fallan. |
| Puerto de inventario | `productsByCode()` y `ensureProduct()` | Los verticales importan fórmulas y cargan datos de ejemplo sin depender del interior de inventario. |
| Gráficos | Un solo tono validado (`--color-chart`, de la familia de la marca) con tabla accesible equivalente | El primario de la marca no alcanza la saturación mínima para marcas de datos. |

## Ajustes durante la Fase 8

| Tema | Decisión | Motivo |
|---|---|---|
| Imágenes | Dos imágenes: `erp-server` (API, worker y CLI de migración/administración en una sola, con instalación de producción filtrada a `@erp/worker...`) y `erp-web` (salida *standalone* de Next) | Una sola compilación del backend para tres usos; 318 MB y 238 MB. `pnpm deploy` se descartó porque re-resuelve versiones sin el lockfile. |
| Proxy | Caddy con HTTPS automático; `/api/*` va directo a la API y el resto a la web | Sin gestionar certificados; las subidas de adjuntos no pasan por el proxy de Next ni su límite de cuerpo. |
| Migraciones | Servicio `migrate` de un solo uso del que dependen API y worker | Ningún proceso de la aplicación arranca contra un esquema viejo; las actualizaciones migran siempre. |
| Almacenamiento | SeaweedFS (S3 compatible) en el compose, reemplazable por cualquier S3 cambiando variables | MinIO dejó de publicar imágenes de la edición comunitaria; SeaweedFS es Apache 2.0 y liviano. |
| Respaldos | Contenedor `maintenance`: `pg_dump -Fc` + tar del volumen de adjuntos + SHA-256, retención por días y comando opcional de copia externa; también crea las particiones mensuales | Respaldo coherente sin dependencias del host; restauración probada contra una base temporal. |
| Primer acceso | `create-admin` idempotente con contraseña aleatoria mostrada una sola vez | Nunca una clave por defecto en producción. |
| Datos demo y tests | Las fechas que el sistema valida contra "hoy" (validez de cotizaciones, ventas de punto de venta, horarios libres de la agenda, edad del paciente) se calculan relativas a la fecha de ejecución | El seed y los tests deben funcionar cualquier día, no solo en la fecha en que se escribieron. |

## Ajustes durante la Fase 9a

| Tema | Decisión | Motivo |
|---|---|---|
| Esquemas del SRI en el repositorio | Los XSD oficiales viven en `localization/ec/xsd/` y los tests validan cada XML contra ellos | Un cambio de la ficha técnica se detecta en CI, no cuando el SRI devuelve el comprobante. |
| Datos de otros módulos | `PurchasingDataPort`, `PayrollDataPort` y `SalesPort.shipment()` en los contratos | La localización arma ATS, RDEP y guías sin leer tablas ajenas; las fronteras siguen limpias. |
| Nota de débito | Aumenta el saldo de la factura que modifica (`invoice.debited_amount`) | Se cobra y envejece con la factura; no hace falta otro documento por cobrar. |
| Liquidación de compra | Es una factura de proveedor con `doc_kind = purchase_settlement` y numeración propia de la empresa | Reutiliza retenciones, pagos y contabilidad de compras. |
| Anulaciones | El ERP valida el plazo (día 7) y la regla de consumidor final y registra el resultado de la solicitud | El SRI no ofrece servicio web de anulación. |
| Fecha de emisión | En producción, solo la fecha de hoy (margen configurable) | Transmisión inmediata exigida desde 2026. |
| RUC del proveedor del sistema | Variable de instalación con valor propio por empresa; se omite si es el RUC de la empresa | Res. NAC-DGERCGC26-00000027 aplica a sistemas de terceros. |

## Ajustes durante las Fases 9b–9d

| Tema | Decisión | Motivo |
|---|---|---|
| Asistente sin transacción larga | Decorador `@LongRunning()`: permisos en una transacción corta y cada paso del chat en la suya | Un modelo que tarda minutos no debe bloquear conexiones ni filas. |
| Datos para la IA | Herramientas de solo lectura sobre las fuentes de reportes (`ReportingPort`) y `assistantTools` declaradas por los módulos | Reutiliza la lista blanca de campos y los permisos existentes; la IA nunca escribe SQL ni modifica datos. |
| Vectores | `real[]` + coseno en la aplicación, fusionado con texto completo | El corpus (manuales + notas) es pequeño; evita exigir pgvector. Con decenas de miles de fragmentos conviene pgvector. |
| Modelo | Ollama con `qwen3.5:4b` y `qwen3-embedding:0.6b` por defecto, en un servidor aparte con HTTPS y token | Cabe en 8 GB de RAM; aislado del ERP; reemplazable por cualquier API compatible con OpenAI. |
| Reservas | La fuente declara su reserva completa (`setReservations`), no movimientos de reserva | Idempotente: no quedan reservas huérfanas si un paso falla o se repite. |
| Importadores contextuales | `contextual: true` en el manifest | Reutiliza el motor de importación (vista previa, errores por fila, todo o nada) para importaciones que dependen de un documento. |
| Recuperación de contraseña | Token aleatorio de un uso, solo su hash en la base, 30 min, misma respuesta para correos inexistentes | No revela cuentas y un volcado de la base no sirve para entrar. |

