import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EventBus, PermissionService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { EmployeeTerminated } from '../contracts/index.js';
import { contract, employee, leave, type LeaveKind, run, settlement, type SettlementReason } from '../infrastructure/schema.js';
import { EmployeesService } from './employees.service.js';
import { RunsService } from './runs.service.js';

const dayAfter = (date: string) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const calendarDays = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
/** kinds the law pays by default (the user can still mark a leave as unpaid) */
const PAID_BY_DEFAULT: LeaveKind[] = ['vacation', 'sick', 'maternity', 'paternity', 'calamity'];

@Injectable()
export class LeavesService {
  constructor(private readonly db: DbService, private readonly employees: EmployeesService, private readonly permissions: PermissionService) {}

  list(q: { employeeId?: string; status?: string; from?: string; to?: string }) {
    const conds: SQL[] = [eq(leave.companyId, this.db.companyId)];
    if (q.employeeId) conds.push(eq(leave.employeeId, q.employeeId));
    if (q.status) conds.push(eq(leave.status, q.status as 'approved'));
    if (q.from) conds.push(gte(leave.endDate, q.from));
    if (q.to) conds.push(lte(leave.startDate, q.to));
    return this.db.q.select({ l: leave, name: coreTables.party.legalName, code: employee.code }).from(leave).innerJoin(employee, eq(employee.id, leave.employeeId))
      .innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId)).where(and(...conds)).orderBy(desc(leave.startDate)).limit(500)
      .then((rows) => rows.map((r) => ({ ...r.l, employeeName: r.name, employeeCode: r.code })));
  }

  private async getRow(id: string) {
    const [l] = await this.db.q.select().from(leave).where(and(eq(leave.id, id), eq(leave.companyId, this.db.companyId)));
    if (!l) throw notFound('Permiso', id);
    return l;
  }

  async request(input: { employeeId: string; kind: LeaveKind; startDate: string; endDate: string; days?: string | null; paid?: boolean; notes?: string | null }) {
    const e = await this.employees.getRow(input.employeeId);
    if (e.status !== 'active') throw new DomainError('EMPLOYEE_TERMINATED', 'El empleado no está activo', 'business_rule');
    if (input.endDate < input.startDate) throw new DomainError('VALIDATION', 'La fecha final es anterior a la inicial', 'validation', { issues: [{ path: 'endDate', message: 'Fecha inválida' }] });
    const [overlap] = await this.db.q.select({ id: leave.id }).from(leave).where(and(eq(leave.employeeId, e.id), inArray(leave.status, ['requested', 'approved']),
      lte(leave.startDate, input.endDate), gte(leave.endDate, input.startDate))).limit(1);
    if (overlap) throw new DomainError('LEAVE_OVERLAP', 'Ya hay otro permiso o vacación en esas fechas', 'business_rule');
    const days = input.days ? dec(input.days) : dec(calendarDays(input.startDate, input.endDate));
    if (input.kind === 'vacation') await this.assertBalance(e.id, days);
    const [row] = await this.db.q.insert(leave).values({ id: newId(), companyId: this.db.companyId, employeeId: e.id, kind: input.kind, startDate: input.startDate, endDate: input.endDate,
      days: days.toString(), paid: input.kind === 'unpaid' ? false : input.paid ?? PAID_BY_DEFAULT.includes(input.kind), notes: input.notes ?? null, requestedBy: this.db.ctx.userId }).returning();
    return row!;
  }

  private async assertBalance(employeeId: string, days: ReturnType<typeof dec>, excluding = dec(0)) {
    const b = await this.employees.vacationBalance(employeeId);
    const available = dec(b.balance).minus(b.requested).plus(excluding);
    if (days.gt(available)) throw new DomainError('VACATION_BALANCE', `Saldo de vacaciones insuficiente: disponibles ${available.toFixed(2)} días`, 'business_rule', { available: available.toFixed(2) });
  }

  async decide(id: string, decision: 'approve' | 'reject', comment?: string | null) {
    const l = await this.getRow(id);
    if (l.status !== 'requested') throw new DomainError('LEAVE_DECIDED', 'La solicitud ya fue resuelta', 'business_rule');
    if (l.requestedBy && l.requestedBy === this.db.ctx.userId && !(await this.permissions.can('payroll.leave.manage'))) {
      throw new DomainError('SEGREGATION_OF_DUTIES', 'No puede aprobar su propia solicitud', 'forbidden');
    }
    if (decision === 'approve' && l.kind === 'vacation') await this.assertBalance(l.employeeId, dec(l.days), dec(l.days));
    const [row] = await this.db.q.update(leave).set({ status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: this.db.ctx.userId, decidedAt: new Date().toISOString(),
      decisionComment: comment ?? null, updatedAt: new Date().toISOString(), version: sql`${leave.version} + 1` }).where(eq(leave.id, id)).returning();
    return row!;
  }

  async cancel(id: string) {
    const l = await this.getRow(id);
    if (l.status === 'cancelled' || l.status === 'rejected') return l;
    // a leave already used in a posted payroll stays as it is (it was paid / discounted)
    const [used] = await this.db.q.select({ id: run.id }).from(run).where(and(eq(run.companyId, this.db.companyId), eq(run.status, 'posted'), eq(run.kind, 'regular'),
      lte(run.periodStart, l.endDate), gte(run.periodEnd, l.startDate))).limit(1);
    if (used && l.status === 'approved') throw new DomainError('LEAVE_IN_PAYROLL', 'El permiso ya fue considerado en un rol aprobado', 'business_rule');
    const [row] = await this.db.q.update(leave).set({ status: 'cancelled', updatedAt: new Date().toISOString() }).where(eq(leave.id, id)).returning();
    return row!;
  }
}

/** Termination: settlement run (finiquito) with the legal concepts, then the employee is deactivated. */
@Injectable()
export class SettlementsService {
  constructor(private readonly db: DbService, private readonly employees: EmployeesService, private readonly runs: RunsService, private readonly events: EventBus) {}

  private async prepare(input: { employeeId: string; terminationDate: string; reason: SettlementReason }) {
    const e = await this.employees.getRow(input.employeeId);
    if (e.status !== 'active') throw new DomainError('EMPLOYEE_TERMINATED', 'El empleado ya fue liquidado', 'business_rule');
    if (input.terminationDate < e.hireDate) throw new DomainError('VALIDATION', 'La fecha de salida es anterior al ingreso', 'validation');
    const [paidAfter] = await this.db.q.select({ id: run.id }).from(run).innerJoin(sql`payroll.run_employee re`, sql`re.run_id = ${run.id}`)
      .where(and(eq(run.companyId, this.db.companyId), eq(run.status, 'posted'), eq(run.kind, 'regular'), sql`re.employee_id = ${e.id}`, gte(run.periodStart, input.terminationDate))).limit(1);
    if (paidAfter) throw new DomainError('PAID_AFTER_TERMINATION', 'Hay roles aprobados posteriores a la fecha de salida: anúlelos primero', 'business_rule');
    const balance = await this.employees.vacationBalance(e.id, input.terminationDate);
    const monthStart = `${input.terminationDate.slice(0, 7)}-01`;
    // days of the termination month already paid by a posted regular run are not paid again
    const [monthPaid] = await this.db.q.select({ id: run.id }).from(run).innerJoin(sql`payroll.run_employee re`, sql`re.run_id = ${run.id}`)
      .where(and(eq(run.companyId, this.db.companyId), eq(run.status, 'posted'), eq(run.kind, 'regular'), sql`re.employee_id = ${e.id}`, lte(run.periodStart, input.terminationDate),
        gte(run.periodEnd, input.terminationDate))).limit(1);
    // when an approved payroll already paid the termination month, the settlement pays no salary days (it starts after the exit)
    return { e, balance, periodStart: monthPaid ? dayAfter(input.terminationDate) : monthStart };
  }

  private context(input: { employeeId: string; terminationDate: string; reason: SettlementReason }, pendingVacationDays: string) {
    return { employeeId: input.employeeId, terminationDate: input.terminationDate, reason: input.reason, pendingVacationDays };
  }

  /** What the settlement would pay, without saving anything. */
  async preview(input: { employeeId: string; terminationDate: string; reason: SettlementReason }) {
    const { e, balance, periodStart } = await this.prepare(input);
    const [c] = await this.db.q.select({ cur: coreTables.company.baseCurrency }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    const fake = { id: '00000000-0000-7000-8000-000000000000', companyId: this.db.companyId, kind: 'settlement' as const, periodStart, periodEnd: input.terminationDate,
      payDate: input.terminationDate, currency: c!.cur } as never;
    const { results } = await this.runs.compute(fake, { settlement: this.context(input, balance.balance) });
    const r = results[0];
    if (!r) throw new DomainError('NOTHING_TO_SETTLE', 'No hay valores que liquidar', 'business_rule');
    return { employeeId: e.id, vacationBalance: balance.balance, lines: r.result.lines.map((l) => ({ code: l.code, name: l.name, kind: l.kind, amount: l.amount.toFixed(2) })),
      earnings: r.result.earnings.toFixed(2), deductions: r.result.deductions.toFixed(2), net: r.result.net.toFixed(2) };
  }

  /** Creates, calculates and approves the settlement run, ends the contract and deactivates the employee. */
  async create(input: { employeeId: string; terminationDate: string; reason: SettlementReason; payDate?: string | null; notes?: string | null }) {
    const { e, balance, periodStart } = await this.prepare(input);
    const [c] = await this.db.q.select({ cur: coreTables.company.baseCurrency }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    const runId = newId();
    const emp = await this.employees.get(e.id);
    await this.db.q.insert(run).values({ id: runId, companyId: this.db.companyId, kind: 'settlement', periodStart, periodEnd: input.terminationDate,
      payDate: input.payDate ?? input.terminationDate, description: `Liquidación de ${emp.name}`, currency: c!.cur, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    await this.runs.calculate(runId, { settlement: this.context(input, balance.balance) });
    // the settlement document itself is the authorization; it is reviewed in the preview
    await this.runs.approve(runId, { allowSameUser: true });
    await this.db.q.update(employee).set({ status: 'terminated', terminationDate: input.terminationDate, terminationReason: input.reason, updatedAt: new Date().toISOString(),
      updatedBy: this.db.ctx.userId }).where(eq(employee.id, e.id));
    await this.db.q.update(contract).set({ status: 'ended', endDate: input.terminationDate }).where(and(eq(contract.employeeId, e.id), eq(contract.status, 'active')));
    const [s] = await this.db.q.insert(settlement).values({ id: newId(), companyId: this.db.companyId, employeeId: e.id, terminationDate: input.terminationDate, reason: input.reason,
      runId, notes: input.notes ?? null, createdBy: this.db.ctx.userId }).returning();
    await this.events.publish(EmployeeTerminated, { aggregateId: e.id, payload: { employeeId: e.id, partyId: e.partyId, terminationDate: input.terminationDate, reason: input.reason } });
    return { ...s!, run: await this.runs.get(runId) };
  }

  list() {
    return this.db.q.select({ s: settlement, name: coreTables.party.legalName, net: run.totalNet, number: run.number }).from(settlement)
      .innerJoin(employee, eq(employee.id, settlement.employeeId)).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId)).innerJoin(run, eq(run.id, settlement.runId))
      .where(eq(settlement.companyId, this.db.companyId)).orderBy(desc(settlement.terminationDate))
      .then((rows) => rows.map((r) => ({ ...r.s, employeeName: r.name, net: r.net, runNumber: r.number })));
  }
}
