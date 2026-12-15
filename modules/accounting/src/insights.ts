import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, ImportColumn, ImportHandler, ImportUnit, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, DbService } from '@erp/core';
import { dec, DomainError } from '@erp/kernel';
import { JournalService } from './application/journal.service.js';

export const ACCOUNTING_DATASETS: DatasetDef[] = [{
  code: 'accounting.journal_lines', label: 'Diario contable (detalle)', description: 'Líneas de asientos contabilizados por cuenta, tercero y centro de costo', permission: 'accounting.report.read', dateField: 'date',
  sql: `select e.entry_date as "date", e.number as "entry", e.kind as "kind", e.description as "description", a.code as "accountCode", a.name as "account", a.type as "accountType",
    l.debit as "debit", l.credit as "credit", l.debit - l.credit as "net", p.legal_name as "party", cc.code as "costCenter", e.source_number as "document"
    from accounting.journal_line l join accounting.journal_entry e on e.id = l.entry_id join accounting.account a on a.id = l.account_id
    left join core.party p on p.id = l.party_id left join accounting.cost_center cc on cc.id = l.cost_center_id where e.status = 'posted'`,
  fields: [
    { key: 'date', label: 'Fecha', type: 'date' }, { key: 'entry', label: 'Asiento', type: 'text' }, { key: 'kind', label: 'Tipo de asiento', type: 'text' },
    { key: 'description', label: 'Concepto', type: 'text' }, { key: 'accountCode', label: 'Código de cuenta', type: 'text' }, { key: 'account', label: 'Cuenta', type: 'text' },
    { key: 'accountType', label: 'Tipo de cuenta', type: 'text' }, { key: 'debit', label: 'Debe', type: 'money', aggregate: 'sum' }, { key: 'credit', label: 'Haber', type: 'money', aggregate: 'sum' },
    { key: 'net', label: 'Saldo (debe − haber)', type: 'money', aggregate: 'sum' }, { key: 'party', label: 'Tercero', type: 'text' }, { key: 'costCenter', label: 'Centro de costo', type: 'text' },
    { key: 'document', label: 'Documento de origen', type: 'text' },
  ],
  assistant: {
    topic: 'contabilidad', description: 'Movimientos contables por cuenta, tipo de cuenta (ingresos, gastos, activos…), tercero o mes.',
    measures: [{ field: 'debit', label: 'Debe' }, { field: 'credit', label: 'Haber' }, { field: 'net', label: 'Saldo (debe − haber)' }], documents: { field: 'entry', label: 'asientos' },
    groups: { cuenta: 'account', tipo_de_cuenta: 'accountType', tercero: 'party', centro_de_costo: 'costCenter', mes: 'date' },
    search: ['account', 'accountCode', 'accountType', 'party', 'description', 'document'],
  },
}];

@Injectable()
export class MonthResultWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const q = (from: string, to: string) => sql`select coalesce(sum(case when a.type in ('income', 'expense') then l.credit - l.debit else 0 end), 0) as r
      from accounting.journal_line l join accounting.journal_entry e on e.id = l.entry_id join accounting.account a on a.id = l.account_id
      where e.status = 'posted' and e.kind <> 'closing' and e.entry_date between ${from}::date and ${to}::date`;
    const cur = (await this.db.q.execute(q(`${today.slice(0, 7)}-01`, today))).rows[0] as { r: string };
    const prevStart = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); prevStart.setUTCMonth(prevStart.getUTCMonth() - 1);
    const prevEnd = new Date(`${today}T00:00:00Z`); prevEnd.setUTCMonth(prevEnd.getUTCMonth() - 1);
    const prev = (await this.db.q.execute(q(prevStart.toISOString().slice(0, 10), prevEnd.toISOString().slice(0, 10)))).rows[0] as { r: string };
    return { kind: 'kpi', format: 'money', value: Number(cur.r), previous: Number(prev.r), caption: 'Ingresos menos costos y gastos contabilizados en el mes', link: '/accounting/reports' };
  }
}

export const OPENING_BALANCE_COLUMNS: ImportColumn[] = [
  { key: 'account', header: 'Código de cuenta', type: 'text', required: true, example: '1.01.01.03', help: 'Cuenta de detalle del plan de cuentas' },
  { key: 'debit', header: 'Debe', type: 'number', example: '15000' },
  { key: 'credit', header: 'Haber', type: 'number', example: '' },
  { key: 'party', header: 'Identificación del tercero', type: 'text', help: 'Para cuentas que exigen tercero (clientes, proveedores)' },
  { key: 'costCenter', header: 'Centro de costo', type: 'text', help: 'Código, para cuentas que lo exigen' },
  { key: 'description', header: 'Detalle', type: 'text', example: 'Saldo inicial Banco Pichincha' },
];

/** The whole file is one opening entry, posted at the given date; it must balance (debits = credits). */
@Injectable()
export class OpeningBalancesImporter implements ImportHandler {
  constructor(private readonly db: DbService, private readonly journal: JournalService) {}
  async importUnit(unit: ImportUnit, params: Record<string, string>) {
    const lines = [];
    let debit = dec(0), credit = dec(0);
    for (const [i, r] of unit.rows.entries()) {
      const line = unit.lines[i];
      const [acc] = (await this.db.q.execute(sql`select id, is_postable from accounting.account where company_id = ${this.db.companyId} and code = ${String(r.account)}`)).rows as Array<{ id: string; is_postable: boolean }>;
      if (!acc) throw new DomainError('VALIDATION', `Fila ${line}: la cuenta ${String(r.account)} no existe`, 'validation', { issues: [{ path: 'account', message: 'Desconocida' }] });
      if (!acc.is_postable) throw new DomainError('VALIDATION', `Fila ${line}: la cuenta ${String(r.account)} es de grupo; use una de detalle`, 'validation', { issues: [{ path: 'account', message: 'De grupo' }] });
      const d = dec((r.debit as string) ?? 0), c = dec((r.credit as string) ?? 0);
      if (d.isZero() === c.isZero()) throw new DomainError('VALIDATION', `Fila ${line}: indique el valor en el debe o en el haber (solo uno)`, 'validation', { issues: [{ path: 'debit', message: 'Uno de los dos' }] });
      let partyId: string | null = null;
      if (r.party) {
        const [p] = (await this.db.q.execute(sql`select id from core.party where company_id = ${this.db.companyId} and id_number = ${String(r.party)} and deleted_at is null`)).rows as Array<{ id: string }>;
        if (!p) throw new DomainError('VALIDATION', `Fila ${line}: no hay un tercero con identificación ${String(r.party)}`, 'validation', { issues: [{ path: 'party', message: 'Desconocido' }] });
        partyId = p.id;
      }
      let costCenterId: string | null = null;
      if (r.costCenter) {
        const [cc] = (await this.db.q.execute(sql`select id from accounting.cost_center where company_id = ${this.db.companyId} and code = ${String(r.costCenter)}`)).rows as Array<{ id: string }>;
        if (!cc) throw new DomainError('VALIDATION', `Fila ${line}: centro de costo desconocido ${String(r.costCenter)}`, 'validation', { issues: [{ path: 'costCenter', message: 'Desconocido' }] });
        costCenterId = cc.id;
      }
      debit = debit.plus(d); credit = credit.plus(c);
      lines.push({ accountId: acc.id, debit: d.isZero() ? null : d.toFixed(2), credit: c.isZero() ? null : c.toFixed(2), partyId, costCenterId, description: (r.description as string) ?? null });
    }
    if (!debit.eq(credit)) throw new DomainError('VALIDATION', `El asiento no cuadra: debe ${debit.toFixed(2)} y haber ${credit.toFixed(2)} (diferencia ${debit.minus(credit).toFixed(2)})`, 'validation');
    await this.journal.create({ entryDate: params.date!, description: 'Saldos iniciales importados desde Excel', kind: 'opening', lines }, true);
  }
}
