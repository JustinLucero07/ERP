# 12 — Plan de la Fase 5 (Nómina y RR. HH.)

> **Estado:** entregada (ver README → "Nómina"). Pendiente de revisión.

## Alcance
**Nómina (`modules/payroll`, código `payroll`)**: cargos, empleados (ficha laboral sobre el tercero con rol `employee`), contratos,
**conceptos de ingreso, descuento, aporte patronal y provisión con fórmulas editables**, variables de novedades (horas extra,
comisiones, anticipos, faltas…), **roles de pago** mensuales y especiales (décimo tercero, décimo cuarto), aprobación con
separación de funciones, pago desde un banco (archivo de pagos), rol de pago individual en PDF, **vacaciones y permisos** con saldo de
días, **liquidaciones** (finiquito) y **asiento contable automático** de cada rol y de su pago.

**Localización EC**: parámetros con vigencia (`ec.payroll`): salario básico unificado, aporte personal y patronal al IESS,
IECE/SECAP, fondos de reserva, días de vacaciones, tabla del impuesto a la renta; y los **conceptos legales** sembrados como
fórmulas editables: sueldo, horas extra 50 % y 100 %, aporte personal, aporte patronal, fondos de reserva (mensualizados o al IESS),
décimo tercero y décimo cuarto (mensualizados o provisionados), provisión de vacaciones, retención de impuesto a la renta,
desahucio e indemnización por despido intempestivo.

## Fórmulas
Expresiones aritméticas seguras (sin código ejecutable), calculadas con decimales exactos:
`round(SALARIO / 30 * DIAS, 2)`, `HORAS_50 * SALARIO / 240 * 1.5`, `if(MESES_SERVICIO >= 12, BASE_IESS * PCT_FONDO_RESERVA / 100, 0)`,
`impuesto_progresivo('ir', BASE_RENTA_ANUAL) / 12`.
Variables: datos del empleado (sueldo, días trabajados, meses y años de servicio, mensualizaciones), parámetros legales vigentes a la
fecha del rol, novedades del período, conceptos ya calculados (por código) y totales (`TOTAL_INGRESOS`, `BASE_IESS`,
`TOTAL_DESCUENTOS`). Los conceptos se calculan en orden: ingresos → totales → descuentos, aportes y provisiones.

## Asiento contable
`payroll.payroll_run.approved` → por concepto: **debe** su rol de gasto (sueldos, aportes patronales, beneficios sociales) o de
pasivo que cancela (al pagar décimos provisionados); **haber** su rol de pasivo (IESS por pagar, retenciones de renta, provisiones,
préstamos a empleados); el neto a pagar al haber de **sueldos por pagar**. Cada línea lleva el centro de costo de la sucursal del
empleado. `payroll.payment.posted` → sueldos por pagar contra el banco elegido (y su movimiento bancario).

## Entidades
`position`, `employee`, `contract`, `concept`, `input` (variables de novedades), `run`, `run_employee`, `run_line`, `novelty`,
`leave`, `settlement`.

## Endpoints (`/api/v1/payroll`)
| Área | Endpoints |
|---|---|
| Cargos | `GET/POST /positions`, `PUT /positions/:id` |
| Empleados | `GET/POST /employees`, `GET/PUT /employees/:id`, `GET /employees/:id/contracts`, `POST /employees/:id/contracts`, `GET /employees/:id/vacation-balance` |
| Conceptos y variables | `GET/POST /concepts`, `PUT /concepts/:id`, `POST /concepts/test` (probar fórmula), `GET/POST /inputs` |
| Roles de pago | `GET/POST /runs`, `GET /runs/:id`, `PUT /runs/:id/novelties`, `POST /runs/:id/calculate`, `POST /runs/:id/approve`, `POST /runs/:id/pay`, `POST /runs/:id/void`, `GET /runs/:id/bank-file`, `GET /runs/:id/payslips/:employeeId` (PDF) |
| Vacaciones y permisos | `GET/POST /leaves`, `POST /leaves/:id/approve`, `POST /leaves/:id/reject`, `POST /leaves/:id/cancel` |
| Liquidaciones | `POST /settlements/preview`, `POST /settlements` (genera y aprueba el rol de liquidación y da de baja al empleado) |

## Pantallas
Empleados (lista y ficha con contrato, sueldo, mensualizaciones, saldo de vacaciones), cargos, conceptos (editor de fórmulas con
prueba en línea), roles de pago (novedades en grilla, cálculo, revisión por empleado, aprobación, pago, archivo bancario, roles
individuales en PDF), vacaciones y permisos (solicitud, aprobación, saldo), liquidaciones (vista previa y emisión).

## Decisiones
| Tema | Decisión | Alternativas |
|---|---|---|
| Fórmulas | Evaluador propio de expresiones aritméticas (decimal exacto, funciones cerradas) | JsonLogic: correcto pero ilegible para fórmulas de nómina; JavaScript: inseguro. |
| Valores legales | Parámetros con vigencia de la localización; el rol usa los vigentes a su fecha | — |
| Impuesto a la renta | Proyección anual de la base del mes y tabla progresiva parametrizada; los gastos personales se ingresan como novedad anual | Reliquidación anual exacta con el formulario 107: queda para reportes (Fase 7). |
| Recalcular | Un rol en borrador o calculado se recalcula entero; aprobado es inmutable (se anula con reverso contable) | — |
| Volumen | Cálculo en memoria por empleado dentro de una transacción (cientos de empleados en segundos) | Para miles: cálculo por lotes en el worker. |

## Tests obligatorios
Unitarios: evaluador de fórmulas (precedencia, decimales, funciones, errores), tabla progresiva, cálculo de un rol con orden de
conceptos, saldo de vacaciones, liquidación. Integración: rol mensual completo con novedades y asiento cuadrado; décimos
mensualizados vs. provisionados; aprobación con separación de funciones; pago desde banco; anulación con reverso; vacaciones que
descuentan días; liquidación que da de baja al empleado.

## Ajustes durante la construcción
| Tema | Decisión | Motivo |
|---|---|---|
| Totales en las fórmulas | `TOTAL_INGRESOS`, `BASE_IESS`, `BASE_RENTA` y `TOTAL_DESCUENTOS` se acumulan **en el orden de cálculo** | Permite conceptos que dependen de la base (fondos de reserva, décimo tercero mensualizado) sin etapas fijas. |
| Saldos de provisiones | `ACUM_<provisión>` = lo provisionado en roles aprobados − lo pagado por conceptos que la cancelan (`provision_of`) | Un mismo mecanismo paga décimos en su rol especial y en la liquidación. |
| Asiento del rol | Cada concepto declara su rol contable al debe y al haber; la regla usa `%debitRole` / `%creditRole` | Agregar un concepto nuevo no exige tocar la matriz contable. |
| Liquidación de un mes ya pagado | No vuelve a pagar días de sueldo; los pagados de más después de la salida se recuperan manualmente (descuento) | El rol aprobado es inmutable. |
| Dependencias | Nómina no depende de contabilidad; contabilidad y bancos reaccionan a sus eventos | Una empresa puede usar nómina sin contabilidad. |

### Valores legales a verificar
Sembrados como parámetros con vigencia (editables): SBU 2024 = 460, 2025 = 470, **2026 = 482**; aporte personal 9,45 %, patronal
11,15 %, IECE/SECAP 1 %, fondos de reserva 8,33 %; vacaciones 15 días + 1 por año después del quinto (máximo 15); desahucio 25 %;
indemnización mínima 3 y máxima 25 sueldos; **tabla del impuesto a la renta 2025** (rige hasta que se cargue la de 2026). La rebaja
por gastos personales se ingresa como novedad anual por empleado.
