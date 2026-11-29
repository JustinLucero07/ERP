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
