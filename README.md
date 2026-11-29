# ERP modular

ERP multiempresa, modular y adaptable por configuración. Núcleo genérico + módulos funcionales + verticales por industria
+ localización por país (primera: Ecuador).

**Estado:** Fases 0–5 entregadas (núcleo, motor de metadata, inventario, compras, ventas, facturación electrónica SRI, contabilidad, bancos y nómina). Fase 5 pendiente de revisión. Siguiente: Fase 6 (verticales: manufactura y servicios en campo).

## Puesta en marcha (desarrollo)

Requisitos: Node 22+, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env          # valores de desarrollo; JWT_SECRET debe cambiarse en producción
pnpm infra:up                 # Postgres 18 (55432), Valkey (56379), SeaweedFS S3 (58333), Gotenberg PDF (53000) y Mailpit (58025)
pnpm build                    # compila todos los paquetes
pnpm db:migrate               # crea el rol erp_app, aplica migraciones y sincroniza módulos/permisos
pnpm seed:demo                # tenant demo con dos empresas (fábrica química y óptica)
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
