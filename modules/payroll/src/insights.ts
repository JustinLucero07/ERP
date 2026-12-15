import { Injectable } from '@nestjs/common';
import { and, eq, or, sql } from 'drizzle-orm';
import type { DatasetDef, ImportHandler, ImportUnit, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { coreTables, DbService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { RunsService } from './application/runs.service.js';
import { employee } from './infrastructure/schema.js';

export const PAYROLL_DATASETS: DatasetDef[] = [{
  code: 'payroll.payslip_lines', label: 'Roles de pago (detalle por concepto)', description: 'Ingresos, descuentos, aportes y provisiones de los roles aprobados', permission: 'payroll.run.read', dateField: 'periodEnd',
  sql: `select r.period_end as "periodEnd", r.number as "run", r.kind as "runKind", p.legal_name as "employee", p.id_number as "employeeId", b.name as "branch", pos.department as "department",
    l.code as "conceptCode", l.name as "concept", l.kind as "kind", l.amount as "amount",
    case when l.kind = 'earning' then l.amount else 0 end as "earnings", case when l.kind = 'deduction' then l.amount else 0 end as "deductions",
    case l.kind when 'earning' then l.amount when 'deduction' then -l.amount else 0 end as "netPay",
    case when l.kind = 'employer' then l.amount else 0 end as "employerCost", case when l.kind = 'provision' then l.amount else 0 end as "provisions"
    from payroll.run_line l join payroll.run r on r.id = l.run_id join payroll.employee e on e.id = l.employee_id join core.party p on p.id = e.party_id
    left join core.branch b on b.id = e.branch_id left join payroll.position pos on pos.id = e.position_id where r.status = 'posted'`,
  fields: [
    { key: 'periodEnd', label: 'Fin del período', type: 'date' }, { key: 'run', label: 'Rol', type: 'text' }, { key: 'runKind', label: 'Tipo de rol', type: 'text' },
    { key: 'employee', label: 'Empleado', type: 'text' }, { key: 'employeeId', label: 'Cédula', type: 'text' }, { key: 'branch', label: 'Sucursal', type: 'text' },
    { key: 'department', label: 'Departamento', type: 'text' }, { key: 'conceptCode', label: 'Código de concepto', type: 'text' }, { key: 'concept', label: 'Concepto', type: 'text' },
    { key: 'kind', label: 'Clase', type: 'text' }, { key: 'amount', label: 'Valor', type: 'money', aggregate: 'sum' }, { key: 'earnings', label: 'Ingresos', type: 'money', aggregate: 'sum' },
    { key: 'deductions', label: 'Descuentos', type: 'money', aggregate: 'sum' }, { key: 'netPay', label: 'Neto a recibir', type: 'money', aggregate: 'sum' },
    { key: 'employerCost', label: 'Aportes patronales', type: 'money', aggregate: 'sum' }, { key: 'provisions', label: 'Provisiones', type: 'money', aggregate: 'sum' },
  ],
  assistant: {
    topic: 'nomina', description: 'Roles de pago aprobados: sueldos, ingresos, descuentos, aportes y provisiones por empleado, concepto o mes.',
    measures: [{ field: 'earnings', label: 'Ingresos de los empleados (sueldos, horas extra, otros)' }, { field: 'deductions', label: 'Descuentos (IESS personal, préstamos, otros)' },
      { field: 'netPay', label: 'Neto a recibir por los empleados' }, { field: 'employerCost', label: 'Aportes patronales' }, { field: 'provisions', label: 'Provisiones (décimos, vacaciones, fondos de reserva)' },
      { field: 'amount', label: 'Valor', total: false }],
    row: ['earnings', 'netPay'], documents: { field: 'employeeId', label: 'empleados' },
    groups: { empleado: 'employee', concepto: 'concept', clase: 'kind', departamento: 'department', mes: 'periodEnd', rol: 'run' },
    search: ['employee', 'employeeId', 'concept', 'kind', 'department'],
  },
}];

@Injectable()
export class PayrollWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const [last] = (await this.db.q.execute(sql`select number, total_net, total_employer, period_end::text as period_end, employees from payroll.run where kind = 'regular'
      and status = 'posted' order by period_end desc limit 1`)).rows as Array<{ number: string; total_net: string; total_employer: string; period_end: string; employees: number }>;
    const [active] = (await this.db.q.execute(sql`select count(*)::int as n from payroll.employee where status = 'active'`)).rows as Array<{ n: number }>;
    if (!last) return { kind: 'kpi', format: 'number', value: active!.n, caption: 'Empleados activos; aún no hay roles aprobados', link: '/payroll/employees' };
    return { kind: 'kpi', format: 'money', value: Number(last.total_net) + Number(last.total_employer), caption: `Costo del rol ${last.number} (neto + aportes patronales) · ${active!.n} empleado(s) activo(s)`, link: '/payroll/runs' };
  }
}

/** Novelties of a payroll run (overtime, commissions, advances…) from a spreadsheet: employee, variable code, value. */
@Injectable()
export class NoveltiesImporter implements ImportHandler {
  constructor(private readonly db: DbService, private readonly runs: RunsService) {}
  async importUnit(unit: ImportUnit, params: Record<string, string>) {
    const items: Array<{ employeeId: string; inputCode: string; value: string }> = [];
    for (const [i, r] of unit.rows.entries()) {
      const who = String(r.employee).trim();
      const [e] = await this.db.q.select({ id: employee.id }).from(employee).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId))
        .where(and(eq(employee.companyId, this.db.companyId), or(eq(employee.code, who), eq(coreTables.party.idNumber, who))));
      if (!e) throw new DomainError('VALIDATION', `Fila ${unit.lines[i]}: empleado desconocido ${who} (use su código o cédula)`, 'validation', { issues: [{ path: 'employee', message: 'Desconocido' }] });
      items.push({ employeeId: e.id, inputCode: String(r.input).trim().toUpperCase(), value: String(r.value) });
    }
    await this.runs.setNovelties(params.run!, items);
  }
}
