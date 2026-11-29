import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, ilike, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EntityHooks, EntityRegistry, PartiesService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { PAYROLL_ENTITIES, PayrollRulesPort } from '../contracts/index.js';
import { accruedVacationDays } from '../domain/vacations.js';
import { contract, type ContractKind, employee, leave, position } from '../infrastructure/schema.js';

export interface EmployeeInput {
  partyId?: string | null;
  /** creates the third party when it does not exist yet */
  party?: { idType: 'national_id' | 'passport' | 'foreign_id'; idNumber: string; legalName: string; email?: string | null; phone?: string | null } | null;
  code?: string | null; hireDate: string; positionId?: string | null; branchId: string; salary: string;
  monthly13th?: boolean; monthly14th?: boolean; monthlyReserveFund?: boolean;
  paymentMethod?: 'transfer' | 'check' | 'cash'; bankName?: string | null; bankAccountNumber?: string | null; bankAccountType?: 'checking' | 'savings' | null;
  contractKind?: ContractKind; contractEndDate?: string | null; weeklyHours?: string | null;
  custom?: Record<string, unknown>;
}

/** Employees (the labor file of a third party with role `employee`), positions, contracts and vacation balance. */
@Injectable()
export class EmployeesService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly parties: PartiesService, private readonly entities: EntityRegistry, private readonly hooks: EntityHooks,
    private readonly ports: PortRegistryService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: PAYROLL_ENTITIES.employee, moduleCode: 'payroll', label: 'Empleado', readPermission: 'payroll.employee.read', writePermission: 'payroll.employee.write',
      fields: [{ key: 'code', label: 'Código', type: 'text' }, { key: 'name', label: 'Nombre', type: 'text' }, { key: 'salary', label: 'Sueldo', type: 'money' },
        { key: 'hireDate', label: 'Fecha de ingreso', type: 'date' }, { key: 'positionName', label: 'Cargo', type: 'text' }],
      load: async (id) => this.get(id).catch(() => null), title: (r) => `Empleado ${String(r.name ?? '')}`, link: (id) => `/payroll/employees?id=${id}`,
    });
  }

  async today() {
    const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    return todayIn(c?.tz ?? 'America/Guayaquil');
  }

  // ---------- positions ----------
  listPositions() {
    return this.db.q.select().from(position).where(eq(position.companyId, this.db.companyId)).orderBy(asc(position.name));
  }

  async savePosition(id: string | null, input: { code: string; name: string; department?: string | null; isActive?: boolean }) {
    const values = { code: input.code, name: input.name, department: input.department ?? null, isActive: input.isActive ?? true, updatedAt: new Date().toISOString() };
    const [dup] = await this.db.q.select({ id: position.id }).from(position).where(and(eq(position.companyId, this.db.companyId), eq(position.code, input.code)));
    if (dup && dup.id !== id) throw new DomainError('DUPLICATE', `Ya existe el cargo ${input.code}`, 'conflict', { issues: [{ path: 'code', message: 'Código repetido' }] });
    if (id) {
      const rows = await this.db.q.update(position).set({ ...values, version: sql`${position.version} + 1` }).where(and(eq(position.id, id), eq(position.companyId, this.db.companyId))).returning();
      if (!rows.length) throw notFound('Cargo', id);
      return rows[0]!;
    }
    const [row] = await this.db.q.insert(position).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
    return row!;
  }

  // ---------- employees ----------
  async list(q: { status?: 'active' | 'terminated'; search?: string; branchId?: string }) {
    const conds: SQL[] = [eq(employee.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(employee.status, q.status));
    if (q.branchId) conds.push(eq(employee.branchId, q.branchId));
    if (q.search) {
      const like = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(coreTables.party.legalName, like), ilike(coreTables.party.idNumber, like), ilike(employee.code, like))!);
    }
    return this.db.q.select({
      id: employee.id, code: employee.code, partyId: employee.partyId, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, email: coreTables.party.email,
      hireDate: employee.hireDate, terminationDate: employee.terminationDate, status: employee.status, salary: employee.salary, branchId: employee.branchId,
      branchName: coreTables.branch.name, positionId: employee.positionId, positionName: position.name,
    }).from(employee).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId)).innerJoin(coreTables.branch, eq(coreTables.branch.id, employee.branchId))
      .leftJoin(position, eq(position.id, employee.positionId)).where(and(...conds)).orderBy(asc(coreTables.party.legalName)).limit(2000);
  }

  async get(id: string) {
    const [r] = await this.db.q.select({ e: employee, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, idType: coreTables.party.idType, email: coreTables.party.email,
      phone: coreTables.party.phone, positionName: position.name, branchName: coreTables.branch.name })
      .from(employee).innerJoin(coreTables.party, eq(coreTables.party.id, employee.partyId)).innerJoin(coreTables.branch, eq(coreTables.branch.id, employee.branchId))
      .leftJoin(position, eq(position.id, employee.positionId)).where(and(eq(employee.id, id), eq(employee.companyId, this.db.companyId)));
    if (!r) throw notFound('Empleado', id);
    const contracts = await this.db.q.select().from(contract).where(eq(contract.employeeId, id)).orderBy(asc(contract.startDate));
    return { ...r.e, name: r.name, idNumber: r.idNumber, idType: r.idType, email: r.email, phone: r.phone, positionName: r.positionName, branchName: r.branchName, contracts };
  }

  async getRow(id: string) {
    const [e] = await this.db.q.select().from(employee).where(and(eq(employee.id, id), eq(employee.companyId, this.db.companyId)));
    if (!e) throw notFound('Empleado', id);
    return e;
  }

  async create(input: EmployeeInput) {
    let partyId = input.partyId ?? null;
    if (!partyId) {
      if (!input.party) throw new DomainError('VALIDATION', 'Indique el tercero o sus datos', 'validation', { issues: [{ path: 'party', message: 'Obligatorio' }] });
      const [existing] = await this.db.q.select({ id: coreTables.party.id }).from(coreTables.party)
        .where(and(eq(coreTables.party.companyId, this.db.companyId), eq(coreTables.party.idNumber, input.party.idNumber), isNull(coreTables.party.deletedAt)));
      partyId = existing?.id ?? (await this.parties.create({ kind: 'person', ...input.party, roles: ['employee'] })).id;
    }
    const p = await this.parties.get(partyId);
    if (p.kind !== 'person') throw new DomainError('VALIDATION', 'Un empleado debe ser una persona natural', 'validation');
    if (!p.roles.includes('employee')) await this.parties.addRole(partyId, 'employee');
    const [dup] = await this.db.q.select({ id: employee.id }).from(employee).where(and(eq(employee.companyId, this.db.companyId), eq(employee.partyId, partyId)));
    if (dup) throw new DomainError('DUPLICATE', 'Esta persona ya tiene ficha de empleado en la empresa', 'conflict');
    const id = newId();
    const code = input.code || await this.nextCode();
    const hooks = await this.hooks.beforeSave(PAYROLL_ENTITIES.employee, { record: { id, ...input }, customInput: input.custom, isNew: true });
    await this.db.q.insert(employee).values({
      id, companyId: this.db.companyId, partyId, code, hireDate: input.hireDate, positionId: input.positionId ?? null, branchId: input.branchId, salary: input.salary,
      monthly13th: input.monthly13th ?? false, monthly14th: input.monthly14th ?? false, monthlyReserveFund: input.monthlyReserveFund ?? false,
      paymentMethod: input.paymentMethod ?? 'transfer', bankName: input.bankName ?? null, bankAccountNumber: input.bankAccountNumber ?? null, bankAccountType: input.bankAccountType ?? null,
      custom: hooks.custom, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    await this.db.q.insert(contract).values({ id: newId(), companyId: this.db.companyId, employeeId: id, kind: input.contractKind ?? 'indefinite', startDate: input.hireDate,
      endDate: input.contractEndDate ?? null, salary: input.salary, weeklyHours: input.weeklyHours ?? '40', createdBy: this.db.ctx.userId });
    return this.get(id);
  }

  async update(id: string, input: Omit<EmployeeInput, 'partyId' | 'party' | 'contractKind' | 'contractEndDate' | 'weeklyHours'>) {
    const cur = await this.getRow(id);
    if (cur.status === 'terminated') throw new DomainError('EMPLOYEE_TERMINATED', 'El empleado fue liquidado: su ficha ya no se modifica', 'business_rule');
    if (!dec(input.salary).equals(cur.salary)) throw new DomainError('USE_CONTRACT', 'Los cambios de sueldo se registran como un nuevo contrato o adenda', 'business_rule');
    const hooks = await this.hooks.beforeSave(PAYROLL_ENTITIES.employee, { record: { ...cur, ...input }, customInput: input.custom, existingCustom: cur.custom, isNew: false });
    await this.db.q.update(employee).set({
      code: input.code || cur.code, hireDate: input.hireDate, positionId: input.positionId ?? null, branchId: input.branchId, monthly13th: input.monthly13th ?? cur.monthly13th,
      monthly14th: input.monthly14th ?? cur.monthly14th, monthlyReserveFund: input.monthlyReserveFund ?? cur.monthlyReserveFund, paymentMethod: input.paymentMethod ?? cur.paymentMethod,
      bankName: input.bankName ?? null, bankAccountNumber: input.bankAccountNumber ?? null, bankAccountType: input.bankAccountType ?? null, custom: hooks.custom,
      updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(), version: sql`${employee.version} + 1`,
    }).where(eq(employee.id, id));
    return this.get(id);
  }

  /** A new contract (or amendment) ends the current one and updates the salary used from now on. */
  async addContract(id: string, input: { kind: ContractKind; startDate: string; endDate?: string | null; salary: string; weeklyHours?: string | null; notes?: string | null }) {
    const e = await this.getRow(id);
    if (e.status === 'terminated') throw new DomainError('EMPLOYEE_TERMINATED', 'El empleado fue liquidado', 'business_rule');
    const [last] = await this.db.q.select().from(contract).where(and(eq(contract.employeeId, id), eq(contract.status, 'active')));
    if (last && input.startDate <= last.startDate) throw new DomainError('VALIDATION', 'El nuevo contrato debe empezar después del vigente', 'validation');
    if (last) await this.db.q.update(contract).set({ status: 'ended', endDate: dayBefore(input.startDate) }).where(eq(contract.id, last.id));
    await this.db.q.insert(contract).values({ id: newId(), companyId: this.db.companyId, employeeId: id, kind: input.kind, startDate: input.startDate, endDate: input.endDate ?? null,
      salary: input.salary, weeklyHours: input.weeklyHours ?? '40', notes: input.notes ?? null, createdBy: this.db.ctx.userId });
    await this.db.q.update(employee).set({ salary: input.salary, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(employee.id, id));
    return this.get(id);
  }

  /** Salary in force on a date (from the contract history). */
  async salaryOn(employeeId: string, date: string, fallback: string) {
    const [c] = await this.db.q.select({ salary: contract.salary }).from(contract)
      .where(and(eq(contract.employeeId, employeeId), lte(contract.startDate, date))).orderBy(sql`${contract.startDate} desc`).limit(1);
    return c?.salary ?? fallback;
  }

  async vacationBalance(id: string, asOf?: string) {
    const e = await this.getRow(id);
    const date = asOf ?? e.terminationDate ?? (await this.today());
    const rules = await (await this.ports.resolve(PayrollRulesPort)).vacationRules(date);
    const accrued = accruedVacationDays(e.hireDate, date, rules);
    const [t] = await this.db.q.select({ taken: sql<string>`coalesce(sum(${leave.days}), 0)` }).from(leave)
      .where(and(eq(leave.employeeId, id), eq(leave.kind, 'vacation'), inArray(leave.status, ['approved'])));
    const [p] = await this.db.q.select({ pending: sql<string>`coalesce(sum(${leave.days}), 0)` }).from(leave)
      .where(and(eq(leave.employeeId, id), eq(leave.kind, 'vacation'), eq(leave.status, 'requested')));
    return { asOf: date, accrued: accrued.toFixed(2), taken: dec(t!.taken).toFixed(2), requested: dec(p!.pending).toFixed(2), balance: accrued.minus(t!.taken).toFixed(2), rules };
  }

  private async nextCode() {
    const [r] = await this.db.q.select({ n: sql<number>`count(*)::int` }).from(employee).where(eq(employee.companyId, this.db.companyId));
    return `EMP-${String((r?.n ?? 0) + 1).padStart(4, '0')}`;
  }
}

export function dayBefore(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
