import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { DbService } from '@erp/core';

export const PAYROLL_DATASETS: DatasetDef[] = [{
  code: 'payroll.payslip_lines', label: 'Roles de pago (detalle por concepto)', description: 'Ingresos, descuentos, aportes y provisiones de los roles aprobados', permission: 'payroll.run.read', dateField: 'periodEnd',
  sql: `select r.period_end as "periodEnd", r.number as "run", r.kind as "runKind", p.legal_name as "employee", p.id_number as "employeeId", b.name as "branch", pos.department as "department",
    l.code as "conceptCode", l.name as "concept", l.kind as "kind", l.amount as "amount"
    from payroll.run_line l join payroll.run r on r.id = l.run_id join payroll.employee e on e.id = l.employee_id join core.party p on p.id = e.party_id
    left join core.branch b on b.id = e.branch_id left join payroll.position pos on pos.id = e.position_id where r.status = 'posted'`,
  fields: [
    { key: 'periodEnd', label: 'Fin del período', type: 'date' }, { key: 'run', label: 'Rol', type: 'text' }, { key: 'runKind', label: 'Tipo de rol', type: 'text' },
    { key: 'employee', label: 'Empleado', type: 'text' }, { key: 'employeeId', label: 'Cédula', type: 'text' }, { key: 'branch', label: 'Sucursal', type: 'text' },
    { key: 'department', label: 'Departamento', type: 'text' }, { key: 'conceptCode', label: 'Código de concepto', type: 'text' }, { key: 'concept', label: 'Concepto', type: 'text' },
    { key: 'kind', label: 'Clase', type: 'text' }, { key: 'amount', label: 'Valor', type: 'money', aggregate: 'sum' },
  ],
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
