# 7. Nómina

Configurada para Ecuador: aportes IESS, fondos de reserva, décimo tercero y cuarto, vacaciones, impuesto a la renta en relación
de dependencia. Los porcentajes y valores (SBU, tablas de renta) son **parámetros con vigencia**, no están fijos en el sistema.

## Empleados

**Nómina → Empleados → Nuevo:** datos personales (crea o reutiliza el tercero), fecha de ingreso, cargo, sueldo, centro de
costo, cuenta bancaria para el pago, si acumula o mensualiza décimos y fondos de reserva, cargas familiares y gastos
personales proyectados (para renta).

## Conceptos y fórmulas

**Nómina → Conceptos y fórmulas:** ingresos (horas extra, comisiones, bonos) y descuentos (anticipos, préstamos, multas). Cada
concepto tiene una fórmula (p. ej. `sueldo / 240 * 1.5 * horas_extra_50`) y su cuenta contable. Los conceptos legales ya vienen
creados.

## Rol de pago mensual

1. **Roles de pago → Nuevo:** período. El sistema incluye los empleados activos y calcula todo.
2. Ingrese las novedades (horas extra, faltas, comisiones) en la pestaña *Novedades* o con **Novedades desde Excel**
   (código o cédula del empleado, variable y valor).
3. **Calcular** de nuevo tras cada cambio, revise y **Aprobar** (debe hacerlo un usuario distinto del que calculó): genera el
   asiento de nómina y las provisiones.
4. **Pagar:** registra el pago desde la cuenta bancaria; descargue el **archivo para el banco** y el **rol individual** (PDF) de
   cada empleado. **Enviar roles por correo** manda a cada empleado su rol en PDF (indica quién no tiene correo).

## Vacaciones, permisos y liquidaciones

- **Vacaciones y permisos:** solicitud, aprobación y saldo de días por empleado.
- **Liquidaciones:** al terminar la relación laboral, elija el motivo (renuncia, despido, mutuo acuerdo…). El sistema calcula
  décimos proporcionales, vacaciones no gozadas, bonificación por desahucio e indemnizaciones según el motivo. Revise,
  contabilice y pague.
