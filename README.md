# ERP modular

ERP multiempresa, modular y adaptable por configuración. Núcleo genérico + módulos funcionales + verticales por industria
+ localización por país (primera: Ecuador).

**Estado:** Fases 0–9 entregadas: núcleo, metadata, operación completa (inventario, compras, ventas, contabilidad, bancos, nómina), verticales, reportes e importación, despliegue con Docker, SRI al día (ND, guía, liquidación, ATS, RDEP, 103/104), asistente con IA y acabado de diseño. Fase 9 pendiente de revisión.

## Puesta en marcha (desarrollo)

Requisitos: Node 22+, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env          # valores de desarrollo; JWT_SECRET debe cambiarse en producción
pnpm infra:up                 # Postgres 18 (55432), Valkey (56379), SeaweedFS S3 (58333), Gotenberg PDF (53000) y Mailpit (58025)
pnpm build                    # compila todos los paquetes
pnpm db:migrate               # crea el rol erp_app, aplica migraciones y sincroniza módulos/permisos
pnpm seed:demo                # tenant demo con cuatro empresas (fábrica química, fumigadora, óptica e inmobiliaria)
pnpm dev                      # API :3001, worker, simulador SRI :58090 y web :3000 en modo watch
```

Para volver a empezar con datos limpios en desarrollo: `pnpm db:reset` (borra la base, migra y siembra; bloqueado en producción).

| URL | Qué es |
|---|---|
| http://localhost:3000 | Aplicación web |
| http://localhost:3001/api/v1/docs | Documentación interactiva de la API (Swagger) |
| http://localhost:3001/api/v1/openapi.json | Contrato OpenAPI |
| http://localhost:58025 | Mailpit: correos enviados (facturas electrónicas a clientes) |

Usuarios demo:

| Usuario | Contraseña | Qué puede hacer |
|---|---|---|
| `admin@demo.local` | `Admin12345` | Administrador general (todas las empresas) |
| `vendedor@demo.local` | `Vendedor123` | Solo Sucursal Norte de Demo Química; crea terceros y pide aprobaciones |
| `compras@demo.local` | `Compras123` | Jefe de compras de Demo Química: aprueba proveedores y órdenes de más de 1.000 |
| `tecnico@demo.local` | `Tecnico123` | Técnico de campo de Demo Fumigaciones: solo ve y completa sus órdenes de trabajo |
| `caja@demo.local` | `Demo12345` | Cajera del punto de venta de Demo Química |
| `ruta@demo.local` | `Demo12345` | Vendedor de ruta de Demo Química (plan del día, autoventa, cobros) |
| `optometra@demo.local` | `Demo12345` | Optometrista de Demo Óptica: historia clínica, recetas; firma sus atenciones |
| `recepcion@demo.local` | `Demo12345` | Recepción de Demo Óptica: agenda, pacientes, laboratorio y facturación; no ve la historia clínica |
| `propiedades@demo.local` | `Demo12345` | Administración de propiedades de Demo Inmobiliaria |

Demo Química viene configurada sin código: campos propios (categoría, días de crédito, registro sanitario), numeración
`TER-00001`, reglas, el flujo "Alta de proveedores" con aprobación del jefe de compras y una plantilla de impresión.
Demo Óptica usa la misma entidad con otros campos (último examen visual, lentes de contacto).

En inventario y compras, Demo Química trae productos (materias primas por lote con caducidad, envases, etiquetas, producto
terminado, un servicio), saldos iniciales, una orden de compra recibida parcialmente con su factura y un pago parcial, y una
orden grande esperando la aprobación del jefe de compras.

### Ventas y facturación electrónica (Fase 3)

Demo Química trae un ciclo de ventas completo: lista de precios "Mayoristas" con escala por cantidad, cotización convertida en
pedido, despacho parcial, factura, cobro parcial, una venta de mostrador cobrada, una nota de crédito con devolución a bodega y una
factura de proveedor con retenciones. Al levantar `pnpm dev`, el worker firma y envía esos comprobantes: en
**Facturación electrónica → Comprobantes SRI** quedan autorizados y en Mailpit aparecen los correos con XML y RIDE.

- **Simulador del SRI.** En desarrollo `SRI_BASE_URL` apunta a un simulador local de los servicios web *offline* del SRI
  (recepción y autorización) y la empresa demo usa una firma **autofirmada**: nada sale a internet ni tiene validez tributaria.
- **Probar contra el SRI real (ambiente de pruebas).** Deje `SRI_BASE_URL` vacío, cargue el `.p12` real de la empresa en
  *Facturación electrónica → Firma y parámetros* y use una empresa cuyo RUC esté habilitado como emisor electrónico en el ambiente
  de pruebas del SRI.
- Casos para probar en pantalla: vender a consumidor final por más de 50 USD (lo bloquea el parámetro legal
  `ec.tax/final_consumer_max_invoice`); superar el cupo de crédito con el usuario vendedor; emitir una nota de crédito con devolución;
  apagar el simulador, emitir una factura (la venta se registra igual) y luego **Enviar al SRI** desde el comprobante.

### Contabilidad y bancos (Fase 4)

Cada documento con impacto genera su asiento **en la misma transacción** según la **matriz contable** de la empresa
(Contabilidad → Matriz contable): ventas, notas de crédito, cobros, compras con retenciones, pagos, movimientos de inventario
(costo de ventas, recepciones, ajustes, inventario inicial) y movimientos bancarios. Las anulaciones generan asientos de reverso.
Demo Química trae el plan de cuentas de la Superintendencia de Compañías (resumido), dos bancos y una caja con saldos iniciales,
una comisión bancaria y una transferencia; los documentos sembrados ya tienen sus asientos.

Para probar en pantalla:
- **Reportes contables**: balance general (cuadra activo = pasivo + patrimonio + resultado), estado de resultados, flujo de
  efectivo (método directo), balance de comprobación, mayor y diario; exportación a Excel y PDF.
- **Matriz**: cambie la cuenta de ingresos de una categoría de productos y emita una factura: el asiento usa la nueva cuenta.
- **Períodos**: cierre noviembre e intente emitir una factura con fecha de noviembre: ningún módulo lo permite.
- **Conciliación**: cargue un extracto pegando líneas `fecha;descripción;referencia;monto`; el sistema empareja por monto, fecha y
  referencia o número de cheque; lo que solo está en el banco (comisiones) se registra desde la misma pantalla.

### Nómina (Fase 5)

Demo Química trae 3 empleados (una con fondos de reserva mensualizados, otro con décimos mensualizados y una recién ingresada), una
solicitud de vacaciones aprobada y el **rol de noviembre** con horas extra y un anticipo: calculado por el administrador, **aprobado
por otro usuario** (separación de funciones), contabilizado y pagado desde el Banco Pichincha.

- **Conceptos y fórmulas**: cada concepto legal (sueldo, horas extra, aporte personal y patronal, IECE/SECAP, fondos de reserva,
  décimos, vacaciones, impuesto a la renta, desahucio, indemnización) es una fórmula editable que se puede probar en pantalla. Los
  valores legales (SBU, porcentajes del IESS, tabla del impuesto a la renta) son **parámetros con vigencia** de la localización:
  **revíselos cada enero** (Configuración → Parámetros, espacio `ec.payroll`).
- **Roles de pago**: novedades en grilla, cálculo, revisión por empleado, aprobación, pago, archivo bancario y rol individual en PDF.
  Roles especiales para pagar el décimo tercero y el décimo cuarto provisionados.
- **Liquidaciones**: vista previa y emisión; el empleado queda inactivo y el finiquito se contabiliza.

### Verticales: manufactura y servicios en campo (Fase 6a)

Los verticales son paquetes en `verticals/` que se activan por empresa (Configuración → Módulos) sin tocar el núcleo: declaran
sus entidades, eventos, permisos, menús y reglas contables, y usan inventario, ventas y contabilidad solo a través de sus puertos.

**Manufactura** (Demo Química):
- **Fórmulas**: componentes por cantidad del lote base o por porcentaje, materia prima y envases, merma por componente, mano de
  obra por lote e indirectos; cada cambio sube la versión. **Ficha técnica** imprimible (plantilla editable en Personalización).
- **Órdenes de producción**: calculan los insumos con merma y avisan los faltantes (la orden OP-2026-00002 está liberada sin
  envases suficientes); control de calidad con los parámetros del producto (pH, densidad, viscosidad) que bloquea el cierre si
  algo sale de rango, salvo dispensa con motivo; el cierre consume por FEFO, crea el lote (`PT-001-261128-01`) con su vencimiento
  y lo ingresa al **costo real** (materiales + envases + mano de obra + indirectos) con su asiento. Se puede reversar.
- **Trazabilidad**: del lote producido a los lotes de materia prima y su proveedor, y hacia adelante hasta la factura del cliente.
  Rendimiento y desvío de consumo por lote. **Registros sanitarios** con alerta de vencimiento.

**Servicios en campo** (Demo Fumigaciones del Pacífico, otra empresa de la misma instalación):
- **Contratos** con frecuencia, áreas, valor, cuadrilla y checklist; **Programar** genera las visitas a la hora preferida sin
  cruzar horarios (un técnico nunca queda en dos visitas a la vez).
- **Calendario** semanal y **órdenes de trabajo**: checklist con puntos obligatorios, observaciones, fotos (adjuntos), insumos que
  descargan inventario a su costo, horas y **firma de conformidad** dibujada en pantalla; trabajo adicional facturable.
- **Facturación recurrente**: Contratos → *Facturar períodos* emite una factura por contrato y período, una sola vez.
- **Rentabilidad por cliente**: facturado contra insumos y mano de obra de las visitas realizadas.
- **App móvil**: el técnico (`tecnico@demo.local`) usa la misma API (`GET /field-services/mobile/my-orders`, `start`, `complete`
  y `POST /records/field_services.work_order/:id/attachments` para las fotos) y solo puede operar sus propias órdenes.

### Verticales: óptica y clínicas, inmobiliaria, comercio y distribución (Fase 6b)

**Óptica, salud y clínicas** (Demo Óptica; también sirve para consultorios: lo que cambia son las plantillas y los tipos de cita):
- **Agenda** semanal por profesional, dentro de su horario y sin cruces (el sobreturno se marca explícitamente); confirmar, atendida,
  no asistió, cancelar con motivo, reprogramar con los horarios libres y **facturar la consulta** con su pago.
- **Pacientes** con número de historia, línea de tiempo, **historia clínica configurable** (Configuración → plantillas con secciones y
  campos: texto, número con unidad y rango, lista, sí/no, fecha, refracción OD/OI, signos vitales). Una atención **firmada no se
  modifica** (también lo impide la base de datos): se corrige con **adendas**. Solo el profesional que atendió la firma.
- **Recetas** ópticas (la refracción de la atención se registra una sola vez) y de medicamentos, imprimibles; **mediciones** con su
  evolución. **Órdenes de laboratorio** (envío, recepción con costo y resultados, entrega) y **venta con abono** del armazón (sale
  del inventario) y las lunas.
- Recepción (`recepcion@demo.local`) no ve la historia clínica; la optometrista (`optometra@demo.local`) sí.

**Inmobiliaria y arriendos** (Demo Inmobiliaria Los Ceibos, otra empresa de la instalación):
- **Propiedades** en edificios, con estado comercial e inquilino vigente; **ocupación** y renta mensual.
- **Arriendos** con incremento anual, prorrateo del último mes, **garantía** (se cobra sin factura y queda como saldo a favor del
  inquilino), mora con días de gracia y terminación anticipada. **Ventas en cuotas** con tabla de amortización (método francés).
  El IVA lo define el servicio de cada contrato (vivienda 0 %, local comercial 15 % en el demo), no el código.
- **Cobranza**: corrida de facturación de cuotas vencidas (cada cuota una sola vez), cobros aplicados a la cuota más antigua, carga de
  mora y **cartera vencida** por antigüedad (el demo tiene un inquilino con dos meses atrasados). **Mantenimiento** con proveedor,
  fotos y facturación al inquilino cuando es a su cargo. Ingresos por propiedad.

**Comercio y distribución** (Demo Química):
- **Punto de venta**: la cajera (`caja@demo.local`) abre su turno con fondo, vende por código de barras o búsqueda, cobra con varios
  medios de pago y vuelto (la factura, el inventario, la cartera, el asiento y el comprobante electrónico los generan los módulos de
  siempre) y cierra con arqueo. Si el pago no cubre el total no se emite nada. **Turnos de caja** con reporte X/Z.
- **Rutas de venta**: clientes en orden de visita y días; **plan del día** con el saldo de cada cliente, visitas con autoventa desde
  la bodega del vendedor, cobro y motivo de no venta (API lista para la app móvil: `GET /distribution/mobile/day-plan`, `POST /distribution/visits`).
- **Comisiones**: planes con base facturado o cobrado y tasas por categoría o producto; liquidación por período (atribuye cada factura
  al vendedor del POS, de la ruta o del cliente), **aprobada por otro usuario** y contabilizada (gasto contra comisiones por pagar).

### Dashboard, reportes, importación y asistente (Fase 7)

- **Inicio** muestra los indicadores de los módulos activos que el usuario puede ver (ventas del mes, ventas de 12 meses, mejores
  clientes, cartera, pagos próximos, caja y bancos, inventario, resultado del mes, nómina y los de cada vertical). Cada módulo
  declara los suyos en su manifest.
- **Reportes → Constructor**: elija una fuente (ventas, cartera, compras, existencias, kardex, diario contable, roles de pago y las de
  los verticales), columnas, filtros (también "este mes", "mes pasado"…), agrupaciones con totales y orden; gráfico de barras,
  exportación a Excel y PDF, guardado privado o compartido. Demo Química trae 4 reportes compartidos.
- **Reportes → Envíos programados**: diario, semanal o mensual por correo en Excel o PDF, con historial y "Enviar ahora". El worker
  los envía con los permisos de quien los programó. Sin `SMTP_URL` el correo solo se registra; con `pnpm dev` va a Mailpit
  (http://localhost:58025).
- **Configuración → Importar datos**: plantillas de Excel para clientes, proveedores, productos, saldos iniciales de inventario y
  contables, y fórmulas. La vista previa valida cada fila con las mismas reglas de las pantallas; importar es todo o nada, con
  errores por fila descargables.
- **Configuración → Nueva empresa (asistente)**: datos de la empresa, tipo de negocio (servicios, comercio, distribución, fábrica,
  servicios en campo, óptica, clínica, inmobiliaria), módulos sugeridos y datos de ejemplo; el plan de cuentas lo carga la
  localización.

## Producción

En un VPS limpio (Ubuntu/Debian, 4 GB de RAM, puertos 80/443 abiertos y un registro DNS apuntando a él):

```bash
git clone <URL-del-repositorio> erp && cd erp
sudo ./install.sh --domain erp.miempresa.com --email admin@miempresa.com
```

Instala Docker si falta, genera `.env` con secretos aleatorios, construye las imágenes, aplica migraciones, levanta todo detrás
de Caddy con HTTPS automático y crea el administrador general (la contraseña se muestra una vez). Respaldos diarios en
`backups/` (`infra/backup/restore.sh` para restaurar) y actualizaciones con `sudo ./update.sh`.

- [Manual de instalación y operación](docs/manual/instalacion.md)
- [Manual de usuario por módulo](docs/manual/usuario/README.md)
- Asistente IA: `sudo ./install.sh --ai` (modelo en el mismo servidor) o `infra/ai/install-ai.sh` en un servidor aparte (p. ej. Hostinger KVM 2).

## Tests

```bash
pnpm test                     # unitarios (dominio, permisos, TOTP, RUC/cédula, registro de módulos)
pnpm test:integration         # integración con Postgres y Valkey efímeros (Testcontainers) — modo CI
pnpm test:integration:dev     # integración con la infraestructura de desarrollo (base y bucket temporales que se eliminan al final; incluye S3 y PDF)
pnpm lint:boundaries          # verifica las fronteras entre módulos
pnpm typecheck
```

## Documentación de arquitectura

1. [Visión general](docs/architecture/01-overview.md) — estilo, capas, cómo se cumple cada principio
2. [Estructura del repositorio](docs/architecture/02-repo-structure.md) — carpetas, anatomía de un módulo, reglas de dependencias
3. [Contrato de módulo](docs/architecture/03-module-contract.md) — manifest, activación, planes, localización como plugin
4. [Eventos de dominio](docs/architecture/04-events.md) — outbox, sync/async, matriz contable, catálogo
5. [Modelo de datos del núcleo](docs/architecture/05-core-data-model.md)
6. [Motor de metadata](docs/architecture/06-metadata-engine.md) — campos, numeración, workflows, reglas, plantillas
7. [Decisiones técnicas](docs/architecture/07-technical-decisions.md) — ADR y riesgos
8. [Plan de la Fase 1](docs/architecture/08-phase-1-plan.md) — entidades, endpoints, pantallas, tests
9. [Plan de la Fase 2](docs/architecture/09-phase-2-plan.md) — inventario y compras
10. [Plan de la Fase 3](docs/architecture/10-phase-3-plan.md) — ventas, cartera y facturación electrónica SRI
11. [Plan de la Fase 4](docs/architecture/11-phase-4-plan.md) — contabilidad, matriz contable y bancos
12. [Plan de la Fase 5](docs/architecture/12-phase-5-plan.md) — nómina y talento humano
13. [Plan de la Fase 6](docs/architecture/13-phase-6-plan.md) — verticales: manufactura, servicios en campo, óptica/clínicas, inmobiliaria y distribución
14. [Plan de la Fase 7](docs/architecture/14-phase-7-plan.md) — dashboard, reportes, importación desde Excel y asistente de configuración
15. [Plan de la Fase 8](docs/architecture/15-phase-8-plan.md) — despliegue con Docker, respaldos y manuales
16. [Plan de la Fase 9](docs/architecture/16-phase-9-plan.md) — SRI al día, mejoras, asistente con IA y acabado
