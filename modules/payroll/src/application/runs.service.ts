import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, TemplatesService, MailService } from '@erp/core';
import { dec, type Decimal, DomainError, newId, notFound } from '@erp/kernel';
import { PAYROLL_ENTITIES, PayrollPaymentPosted, PayrollRunApproved, PayrollRunVoided, type RunKind } from '../contracts/index.js';
import { calculateEmployee, type CalcResult } from '../domain/calculator.js';
import type { Value } from '../domain/formula.js';
import { days360, monthsBetween } from '../domain/vacations.js';
import { concept, employee, leave, novelty, position, run, runEmployee, runLine, type SettlementReason } from '../infrastructure/schema.js';
import { ConceptsService, EMPLOYEE_VARIABLES } from './concepts.service.js';
import { EmployeesService } from './employees.service.js';

type EmployeeRow = typeof employee.$inferSelect;
type ConceptRow = typeof concept.$inferSelect;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const KIND_LABEL: Record<RunKind, string> = { regular: 'Rol mensual', d13: 'Décimo tercer sueldo', d14: 'Décimo cuarto sueldo', settlement: 'Liquidación' };

const lastDayOfMonth = (iso: string) => { const [y, m] = iso.split('-').map(Number); return new Date(Date.UTC(y!, m!, 0)).getUTCDate(); };
/** Commercial day of a date: the last day of any month counts as day 30. */
const commercialDay = (iso: string) => (Number(iso.slice(8, 10)) === lastDayOfMonth(iso) ? 30 : Math.min(30, Number(iso.slice(8, 10))));
/** Worked days between two dates of the same period, on 30-day months. */
export function commercialDays(from: string, to: string): number {
  if (to < from) return 0;
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7)));
  return Math.max(0, Math.min(30 * (months + 1), months * 30 + commercialDay(to) - commercialDay(from) + 1));
}
const overlapDays = (aFrom: string, aTo: string, bFrom: string, bTo: string) => {
  const from = aFrom > bFrom ? aFrom : bFrom; const to = aTo < bTo ? aTo : bTo;
  return to < from ? 0 : Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
};

export interface SettlementContext { employeeId: string; terminationDate: string; reason: SettlementReason; pendingVacationDays: string }

/** Payroll runs: novelties, calculation, approval (segregation of duties), payment, void, payslips and bank file. */
@Injectable()
export class RunsService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly concepts: ConceptsService, private readonly employees: EmployeesService, private readonly numbering: NumberingService,
    private readonly events: EventBus, private readonly entities: EntityRegistry, private readonly templates: TemplatesService, private readonly mail: MailService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: PAYROLL_ENTITIES.run, moduleCode: 'payroll', label: 'Rol de pagos', readPermission: 'payroll.run.read', writePermission: 'payroll.run.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'description', label: 'Descripción', type: 'text' }, { key: 'totalNet', label: 'Neto', type: 'money' }],
      load: async (id) => this.header(id).catch(() => null), title: (r) => `Rol ${String(r.number ?? r.description ?? '')}`, link: (id) => `/payroll/runs?id=${id}`,
    });
    this.entities.register({
      entity: PAYROLL_ENTITIES.payslip, moduleCode: 'payroll', label: 'Rol de pagos individual', readPermission: 'payroll.run.read', writePermission: 'payroll.run.write',
      fields: [{ key: 'employeeName', label: 'Empleado', type: 'text' }, { key: 'runNumber', label: 'Rol', type: 'text' }, { key: 'net', label: 'Neto', type: 'money' }],
      load: async (id) => this.payslipRecord(id).catch(() => null), title: (r) => `Rol ${String(r.runNumber ?? '')} · ${String(r.employeeName ?? '')}`,
    });
  }

  // ---------- runs ----------
  list(q: { kind?: RunKind; year?: number }) {
    const conds = [eq(run.companyId, this.db.companyId), ne(run.kind, 'settlement')];
    if (q.kind) conds.push(eq(run.kind, q.kind));
    if (q.year) conds.push(sql`extract(year from ${run.periodEnd}) = ${q.year}`);
    return this.db.q.select().from(run).where(and(...conds)).orderBy(desc(run.periodEnd), desc(run.createdAt)).limit(200);
  }

  async header(id: string) {
    const [r] = await this.db.q.select().from(run).where(and(eq(run.id, id), eq(run.companyId, this.db.companyId)));
    if (!r) throw notFound('Rol de pagos', id);
    return r;
  }

  async get(id: string) {
    const r = await this.header(id);
    const emps = await this.db.q.select({ re: runEmployee, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, code: employee.code })
      .from(runEmployee).innerJoin(employee, eq(employee.id, runEmployee.employeeId)).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId))
      .where(eq(runEmployee.runId, id)).orderBy(asc(coreTables.party.legalName));
    const lines = await this.db.q.select().from(runLine).where(eq(runLine.runId, id)).orderBy(asc(runLine.sortOrder));
    const novelties = await this.db.q.select().from(novelty).where(eq(novelty.runId, id));
    return {
      ...r, kindLabel: KIND_LABEL[r.kind],
      employeesDetail: emps.map((e) => ({ ...e.re, variables: undefined, name: e.name, idNumber: e.idNumber, code: e.code,
        lines: lines.filter((l) => l.runEmployeeId === e.re.id).map((l) => ({ code: l.code, name: l.name, kind: l.kind, amount: l.amount })) })),
      novelties: novelties.map((n) => ({ employeeId: n.employeeId, inputCode: n.inputCode, value: n.value })),
    };
  }

  async create(input: { kind: Exclude<RunKind, 'settlement'>; periodStart: string; periodEnd: string; payDate: string; description?: string | null }) {
    if (input.periodEnd < input.periodStart) throw new DomainError('VALIDATION', 'Período inválido', 'validation');
    const [c] = await this.db.q.select({ cur: coreTables.company.baseCurrency }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    if (input.kind === 'regular') {
      const [dup] = await this.db.q.select({ id: run.id }).from(run).where(and(eq(run.companyId, this.db.companyId), eq(run.kind, 'regular'),
        ne(run.status, 'voided'), lte(run.periodStart, input.periodEnd), gte(run.periodEnd, input.periodStart)));
      if (dup) throw new DomainError('RUN_OVERLAP', 'Ya existe un rol mensual para ese período', 'business_rule');
    }
    const m = Number(input.periodEnd.slice(5, 7));
    const description = input.description || (input.kind === 'regular' ? `Rol de ${MONTHS[m - 1]} ${input.periodEnd.slice(0, 4)}` : `${KIND_LABEL[input.kind]} ${input.periodEnd.slice(0, 4)}`);
    const id = newId();
    await this.db.q.insert(run).values({ id, companyId: this.db.companyId, kind: input.kind, periodStart: input.periodStart, periodEnd: input.periodEnd, payDate: input.payDate,
      description, currency: c!.cur, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    return this.get(id);
  }

  async setNovelties(id: string, items: Array<{ employeeId: string; inputCode: string; value: string }>) {
    const r = await this.header(id);
    this.assertEditable(r);
    const inputs = new Set((await this.concepts.listInputs()).map((i) => i.code));
    const bad = items.find((i) => !inputs.has(i.inputCode));
    if (bad) throw new DomainError('VALIDATION', `Variable de novedades desconocida: ${bad.inputCode}`, 'validation');
    for (const i of items) {
      if (dec(i.value).isZero()) {
        await this.db.q.delete(novelty).where(and(eq(novelty.runId, id), eq(novelty.employeeId, i.employeeId), eq(novelty.inputCode, i.inputCode)));
      } else {
        await this.db.q.insert(novelty).values({ id: newId(), companyId: this.db.companyId, runId: id, employeeId: i.employeeId, inputCode: i.inputCode, value: i.value })
          .onConflictDoUpdate({ target: [novelty.runId, novelty.employeeId, novelty.inputCode], set: { value: i.value } });
      }
    }
    if (r.status === 'calculated') await this.db.q.update(run).set({ status: 'draft' }).where(eq(run.id, id)); // results are stale
    return this.get(id);
  }

  private assertEditable(r: typeof run.$inferSelect) {
    if (r.status !== 'draft' && r.status !== 'calculated') throw new DomainError('RUN_LOCKED', 'El rol ya fue aprobado: no se modifica, se anula', 'business_rule');
  }

  /** Employees included in a run: active (or terminated after the period started) and hired before it ends. */
  private async employeesFor(r: typeof run.$inferSelect, onlyEmployeeId?: string) {
    const conds = [eq(employee.companyId, this.db.companyId), lte(employee.hireDate, r.periodEnd), or(isNull(employee.terminationDate), gte(employee.terminationDate, r.periodStart))!];
    if (onlyEmployeeId) conds.push(eq(employee.id, onlyEmployeeId));
    else conds.push(eq(employee.status, 'active'));
    return this.db.q.select().from(employee).where(and(...conds));
  }

  /** Accrued-but-unpaid balance of each provision concept for an employee, from posted runs (excluding `exceptRunId`). */
  private async provisionBalances(employeeId: string, provisionCodes: string[], exceptRunId: string) {
    const out: Record<string, Decimal> = Object.fromEntries(provisionCodes.map((c) => [`ACUM_${c}`, dec(0)]));
    if (!provisionCodes.length) return out;
    const rows = await this.db.q.select({ code: runLine.code, provisionOf: runLine.provisionOf, amount: sql<string>`sum(${runLine.amount})` })
      .from(runLine).innerJoin(run, eq(run.id, runLine.runId))
      .where(and(eq(runLine.employeeId, employeeId), eq(run.status, 'posted'), ne(run.id, exceptRunId),
        or(inArray(runLine.code, provisionCodes), inArray(runLine.provisionOf, provisionCodes))))
      .groupBy(runLine.code, runLine.provisionOf);
    for (const r of rows) {
      if (provisionCodes.includes(r.code)) out[`ACUM_${r.code}`] = out[`ACUM_${r.code}`]!.plus(r.amount); // accrued
      if (r.provisionOf && provisionCodes.includes(r.provisionOf)) out[`ACUM_${r.provisionOf}`] = out[`ACUM_${r.provisionOf}`]!.minus(r.amount); // paid out
    }
    return out;
  }

  /** Variables of one employee for a run (see EMPLOYEE_VARIABLES). */
  private async variablesFor(r: typeof run.$inferSelect, e: EmployeeRow, provisionCodes: string[], params: Record<string, string>, settlement?: SettlementContext) {
    const end = settlement?.terminationDate ?? (e.terminationDate && e.terminationDate < r.periodEnd ? e.terminationDate : r.periodEnd);
    const start = e.hireDate > r.periodStart ? e.hireDate : r.periodStart;
    const leaves = await this.db.q.select().from(leave).where(and(eq(leave.employeeId, e.id), eq(leave.status, 'approved'), lte(leave.startDate, end), gte(leave.endDate, start)));
    const daysOf = (pred: (l: typeof leaves[number]) => boolean) => leaves.filter(pred).reduce((a, l) => a + overlapDays(l.startDate, l.endDate, start, end), 0);
    const unpaid = daysOf((l) => !l.paid || l.kind === 'unpaid');
    const worked = r.kind === 'regular' || r.kind === 'settlement' ? Math.max(0, commercialDays(start, end) - unpaid) : 0;
    const serviceDays = days360(e.hireDate, end) + 1;
    const novelties = await this.db.q.select().from(novelty).where(and(eq(novelty.runId, r.id), eq(novelty.employeeId, e.id)));
    const salary = await this.employees.salaryOn(e.id, end, e.salary);
    const vars: Record<string, Value> = {};
    for (const k of Object.keys(EMPLOYEE_VARIABLES)) vars[k] = dec(0);
    for (const i of await this.concepts.listInputs()) vars[i.code] = dec(0);
    for (const [k, v] of Object.entries(params)) vars[k] = dec(v);
    for (const n of novelties) vars[n.inputCode] = dec(n.value);
    Object.assign(vars, await this.provisionBalances(e.id, provisionCodes, r.id));
    Object.assign(vars, {
      SALARIO: dec(salary), DIAS: dec(worked), DIAS_PERIODO: dec(30), DIAS_FALTA: dec(unpaid), DIAS_VACACIONES: dec(daysOf((l) => l.kind === 'vacation')),
      DIAS_ENFERMEDAD: dec(daysOf((l) => l.kind === 'sick')), MESES_SERVICIO: dec(monthsBetween(e.hireDate, end)),
      ANIOS_SERVICIO: dec(serviceDays).dividedBy(360).toDecimalPlaces(4), ANIOS_COMPLETOS: dec(Math.floor(serviceDays / 360)),
      MENSUALIZA_D13: dec(e.monthly13th ? 1 : 0), MENSUALIZA_D14: dec(e.monthly14th ? 1 : 0), MENSUALIZA_FR: dec(e.monthlyReserveFund ? 1 : 0), ULTIMO_SALARIO: dec(salary),
    });
    if (settlement) {
      Object.assign(vars, {
        DIAS_VACACIONES_PENDIENTES: dec(settlement.pendingVacationDays), ES_RENUNCIA: dec(settlement.reason === 'resignation' ? 1 : 0), ES_DESPIDO: dec(settlement.reason === 'dismissal' ? 1 : 0),
        ES_DESAHUCIO: dec(settlement.reason === 'notice' ? 1 : 0), ES_MUTUO_ACUERDO: dec(settlement.reason === 'mutual' ? 1 : 0),
      });
    }
    return { vars, worked, salary };
  }

  /** Pure computation for a run (nothing is saved). */
  async compute(r: typeof run.$inferSelect, opts: { onlyEmployeeId?: string; settlement?: SettlementContext } = {}) {
    const concepts = await this.concepts.activeFor(r.kind);
    if (!concepts.length) throw new DomainError('NO_CONCEPTS', 'No hay conceptos activos para este tipo de rol', 'business_rule');
    const rules = await this.concepts.rules().catch(() => null);
    const params = await rules?.parameters(r.periodEnd) ?? {};
    const tables = await rules?.tables(r.periodEnd) ?? {};
    const emps = await this.employeesFor(r, opts.onlyEmployeeId ?? opts.settlement?.employeeId);
    // balances of every provision (a 13th-salary run pays what regular runs accrued)
    const provisionCodes = (await this.concepts.list()).filter((c) => c.kind === 'provision').map((c) => c.code);
    const out: Array<{ employee: EmployeeRow; worked: number; salary: string; result: CalcResult }> = [];
    for (const e of emps) {
      const { vars, worked, salary } = await this.variablesFor(r, e, provisionCodes, params, opts.settlement);
      try {
        out.push({ employee: e, worked, salary, result: calculateEmployee(concepts, vars, (n) => tables[n]) });
      } catch (err) {
        throw new DomainError('PAYROLL_FORMULA', `${(err as Error).message} (empleado ${e.code})`, 'business_rule');
      }
    }
    return { concepts, results: out };
  }

  async calculate(id: string, opts: { settlement?: SettlementContext } = {}) {
    const r = await this.header(id);
    this.assertEditable(r);
    const { concepts, results } = await this.compute(r, { settlement: opts.settlement });
    await this.db.q.delete(runLine).where(eq(runLine.runId, id));
    await this.db.q.delete(runEmployee).where(eq(runEmployee.runId, id));
    const byCode = new Map(concepts.map((c) => [c.code, c]));
    const sum = { earnings: dec(0), deductions: dec(0), employer: dec(0), provisions: dec(0), net: dec(0) };
    for (const x of results) {
      if (x.result.earnings.isZero() && x.result.deductions.isZero() && x.result.employer.isZero() && x.result.provisions.isZero()) continue;
      const reId = newId();
      await this.db.q.insert(runEmployee).values({
        id: reId, companyId: this.db.companyId, runId: id, employeeId: x.employee.id, branchId: x.employee.branchId, salary: x.salary, daysWorked: String(x.worked),
        earnings: x.result.earnings.toString(), deductions: x.result.deductions.toString(), employer: x.result.employer.toString(), provisions: x.result.provisions.toString(),
        net: x.result.net.toString(), variables: x.result.variables,
      });
      if (x.result.lines.length) {
        await this.db.q.insert(runLine).values(x.result.lines.map((l) => {
          const c = byCode.get(l.code)!;
          return { id: newId(), companyId: this.db.companyId, runId: id, runEmployeeId: reId, employeeId: x.employee.id, conceptId: c.id, code: l.code, name: c.name, kind: c.kind,
            amount: l.amount.toString(), debitRole: c.debitRole, creditRole: c.creditRole, provisionOf: c.provisionOf, sortOrder: c.sortOrder };
        }));
      }
      sum.earnings = sum.earnings.plus(x.result.earnings); sum.deductions = sum.deductions.plus(x.result.deductions);
      sum.employer = sum.employer.plus(x.result.employer); sum.provisions = sum.provisions.plus(x.result.provisions); sum.net = sum.net.plus(x.result.net);
    }
    const negative = results.find((x) => x.result.net.isNegative());
    if (negative) throw new DomainError('NEGATIVE_NET', `El neto de ${negative.employee.code} es negativo (${negative.result.net.toFixed(2)}): revise los descuentos`, 'business_rule');
    await this.db.q.update(run).set({ status: 'calculated', totalEarnings: sum.earnings.toString(), totalDeductions: sum.deductions.toString(), totalEmployer: sum.employer.toString(),
      totalProvisions: sum.provisions.toString(), totalNet: sum.net.toString(), employees: results.length, calculatedAt: new Date().toISOString(), calculatedBy: this.db.ctx.userId,
      updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(run.id, id));
    return this.get(id);
  }

  /** Approves (posts) a calculated run: numbered, immutable, accounted. Whoever calculated it cannot approve it. */
  async approve(id: string, opts: { allowSameUser?: boolean } = {}) {
    const r = await this.header(id);
    if (r.status !== 'calculated') throw new DomainError('RUN_NOT_CALCULATED', r.status === 'draft' ? 'Calcule el rol (hay cambios sin calcular)' : 'El rol ya fue aprobado o anulado', 'business_rule');
    if (!opts.allowSameUser && r.calculatedBy && r.calculatedBy === this.db.ctx.userId) {
      throw new DomainError('SEGREGATION_OF_DUTIES', 'Quien calculó el rol no puede aprobarlo: debe hacerlo otra persona', 'forbidden');
    }
    const lines = await this.db.q.select({ code: runLine.code, name: runLine.name, kind: runLine.kind, debitRole: runLine.debitRole, creditRole: runLine.creditRole,
      branchId: runEmployee.branchId, amount: sql<string>`sum(${runLine.amount})` })
      .from(runLine).innerJoin(runEmployee, eq(runEmployee.id, runLine.runEmployeeId)).where(eq(runLine.runId, id))
      .groupBy(runLine.code, runLine.name, runLine.kind, runLine.debitRole, runLine.creditRole, runEmployee.branchId, runLine.sortOrder).orderBy(asc(runLine.sortOrder));
    const type = await this.numbering.typeForEntity(PAYROLL_ENTITIES.run);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de roles de pago', 'business_rule');
    const number = (await this.numbering.next(type.id, { date: r.periodEnd })).number;
    await this.db.q.update(run).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(run.id, id));
    await this.events.publish(PayrollRunApproved, { aggregateId: id, payload: {
      runId: id, number, kind: r.kind, periodStart: r.periodStart, periodEnd: r.periodEnd, payDate: r.payDate, currency: r.currency,
      concepts: lines.filter((l) => l.kind !== 'info').map((l) => ({ code: l.code, name: l.name, kind: l.kind, amount: dec(l.amount).toString(), debitRole: l.debitRole, creditRole: l.creditRole, branchId: l.branchId })),
      net: dec(r.totalNet).toString(), employees: r.employees,
    } });
    return this.get(id);
  }

  async pay(id: string, input: { date: string; method: 'transfer' | 'check' | 'cash'; bankAccountId?: string | null; reference?: string | null }) {
    const r = await this.header(id);
    if (r.status !== 'posted') throw new DomainError('RUN_NOT_POSTED', 'Apruebe el rol antes de pagarlo', 'business_rule');
    if (r.paidAt) throw new DomainError('RUN_PAID', 'El rol ya está pagado', 'business_rule');
    if (dec(r.totalNet).lte(0)) throw new DomainError('NOTHING_TO_PAY', 'El rol no tiene valores a pagar', 'business_rule');
    await this.db.q.update(run).set({ paidAt: new Date().toISOString(), paidBy: this.db.ctx.userId, bankAccountId: input.bankAccountId ?? null, paymentReference: input.reference ?? null }).where(eq(run.id, id));
    await this.events.publish(PayrollPaymentPosted, { aggregateId: id, payload: { runId: id, number: r.number!, date: input.date, currency: r.currency, amount: dec(r.totalNet).toString(),
      method: input.method, bankAccountId: input.bankAccountId ?? null } });
    return this.get(id);
  }

  async void(id: string, reason: string) {
    const r = await this.header(id);
    if (r.status === 'voided') throw new DomainError('RUN_VOIDED', 'El rol ya está anulado', 'business_rule');
    if (r.paidAt) throw new DomainError('RUN_PAID', 'El rol ya fue pagado: no se puede anular', 'business_rule');
    if (r.kind === 'settlement') throw new DomainError('SETTLEMENT_RUN', 'Las liquidaciones no se anulan desde aquí', 'business_rule');
    await this.db.q.update(run).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(run.id, id));
    if (r.status === 'posted') await this.events.publish(PayrollRunVoided, { aggregateId: id, payload: { runId: id, number: r.number!, reason } });
    return this.get(id);
  }

  // ---------- outputs ----------

  /** Generic bank file (CSV) with the net of every employee paid by transfer. */
  async bankFile(id: string) {
    const r = await this.header(id);
    if (r.status !== 'posted') throw new DomainError('RUN_NOT_POSTED', 'Apruebe el rol primero', 'business_rule');
    const rows = await this.db.q.select({ idNumber: coreTables.party.idNumber, name: coreTables.party.legalName, bank: employee.bankName, account: employee.bankAccountNumber,
      type: employee.bankAccountType, method: employee.paymentMethod, net: runEmployee.net })
      .from(runEmployee).innerJoin(employee, eq(employee.id, runEmployee.employeeId)).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId))
      .where(eq(runEmployee.runId, id)).orderBy(asc(coreTables.party.legalName));
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = ['identificacion;nombre;banco;tipo_cuenta;cuenta;valor;referencia',
      ...rows.filter((x) => x.method === 'transfer' && dec(x.net).gt(0)).map((x) => [x.idNumber, x.name, x.bank, x.type === 'savings' ? 'AHORROS' : 'CORRIENTE', x.account, dec(x.net).toFixed(2), r.number].map(esc).join(';'))];
    const missing = rows.filter((x) => x.method === 'transfer' && dec(x.net).gt(0) && !x.account).map((x) => x.name);
    return { filename: `pagos-${r.number}.csv`, content: `${lines.join('\r\n')}\r\n`, missingAccounts: missing };
  }

  async payslipRecord(runEmployeeId: string) {
    const [re] = await this.db.q.select({ re: runEmployee, r: run, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, positionName: position.name })
      .from(runEmployee).innerJoin(run, eq(run.id, runEmployee.runId)).innerJoin(employee, eq(employee.id, runEmployee.employeeId))
      .innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId)).leftJoin(position, eq(position.id, employee.positionId))
      .where(and(eq(runEmployee.id, runEmployeeId), eq(runEmployee.companyId, this.db.companyId)));
    if (!re) throw notFound('Rol individual', runEmployeeId);
    const lines = await this.db.q.select().from(runLine).where(eq(runLine.runEmployeeId, runEmployeeId)).orderBy(asc(runLine.sortOrder));
    const shown = lines.filter((l) => l.kind !== 'info');
    const pick = (k: string) => shown.filter((l) => l.kind === k).map((l) => ({ code: l.code, name: l.name, amount: dec(l.amount).toFixed(2) }));
    return {
      runNumber: re.r.number ?? 'BORRADOR', periodLabel: re.r.description, payDate: re.r.payDate, employeeName: re.name, idNumber: re.idNumber, positionName: re.positionName,
      salary: re.re.salary, daysWorked: re.re.daysWorked, earnings: pick('earning'), deductions: pick('deduction'), employer: [...pick('employer'), ...pick('provision')],
      totalEarnings: dec(re.re.earnings).toFixed(2), totalDeductions: dec(re.re.deductions).toFixed(2), net: dec(re.re.net).toFixed(2),
    };
  }

  async payslipPdf(runId: string, employeeId: string) {
    const [re] = await this.db.q.select({ id: runEmployee.id }).from(runEmployee).where(and(eq(runEmployee.runId, runId), eq(runEmployee.employeeId, employeeId)));
    if (!re) throw notFound('Rol individual', employeeId);
    const tpl = await this.templates.defaultFor(PAYROLL_ENTITIES.payslip);
    if (!tpl) throw new DomainError('NO_TEMPLATE', 'No hay plantilla de rol de pagos', 'business_rule');
    return this.templates.renderPdf(tpl, re.id);
  }

  /** E-mails each employee their payslip (PDF) of an approved run. Employees without e-mail are reported back. */
  async emailPayslips(runId: string) {
    const [r] = await this.db.q.select().from(run).where(and(eq(run.id, runId), eq(run.companyId, this.db.companyId)));
    if (!r) throw notFound('Rol de pagos', runId);
    if (r.status !== 'posted') throw new DomainError('NOT_POSTED', 'Envíe los roles cuando la nómina esté aprobada', 'business_rule');
    const tpl = await this.templates.defaultFor(PAYROLL_ENTITIES.payslip);
    if (!tpl) throw new DomainError('NO_TEMPLATE', 'No hay plantilla de rol de pagos', 'business_rule');
    const rows = await this.db.q.select({ id: runEmployee.id, name: coreTables.party.legalName, email: coreTables.party.email, net: runEmployee.net })
      .from(runEmployee).innerJoin(employee, eq(employee.id, runEmployee.employeeId)).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId))
      .where(eq(runEmployee.runId, runId)).orderBy(asc(coreTables.party.legalName));
    const [c] = await this.db.q.select({ name: coreTables.company.legalName }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    const sent: string[] = [];
    const withoutEmail: string[] = [];
    const failed: Array<{ name: string; error: string }> = [];
    for (const e of rows) {
      if (!e.email) { withoutEmail.push(e.name); continue; }
      try {
        const pdf = await this.templates.renderPdf(tpl, e.id);
        await this.mail.send({
          to: e.email, subject: `Rol de pagos ${r.description} — ${c?.name ?? ''}`,
          text: `Estimado(a) ${e.name}:\n\nAdjuntamos su rol de pagos de ${r.description}. Valor neto a recibir: ${dec(e.net).toFixed(2)} USD.\n\n${c?.name ?? ''}`,
          attachments: [{ filename: `rol-${r.number ?? r.id.slice(0, 8)}.pdf`, content: pdf, contentType: 'application/pdf' }],
        });
        sent.push(e.name);
      } catch (err) {
        failed.push({ name: e.name, error: (err as Error).message });
      }
    }
    return { sent: sent.length, withoutEmail, failed };
  }

  /** Total paid/accrued per concept for an employee (history in the employee file). */
  employeeHistory(employeeId: string) {
    return this.db.q.select({ runId: run.id, number: run.number, description: run.description, periodEnd: run.periodEnd, kind: run.kind, net: runEmployee.net, earnings: runEmployee.earnings })
      .from(runEmployee).innerJoin(run, eq(run.id, runEmployee.runId)).where(and(eq(runEmployee.employeeId, employeeId), eq(run.status, 'posted'))).orderBy(desc(run.periodEnd));
  }
}
