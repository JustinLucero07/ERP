import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { DbService, NumberingService, PortRegistryService, RolesService, TemplatesService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { PAYROLL_ENTITIES, PayrollRulesPort, type RunKind } from '../contracts/index.js';
import { RUNNING_TOTALS } from '../domain/calculator.js';
import { evaluateFormula, FormulaError, parseFormula, variablesOf } from '../domain/formula.js';
import { GENERIC_CONCEPTS, GENERIC_INPUTS } from '../domain/generic-rules.js';
import { concept, type ConceptKind, input } from '../infrastructure/schema.js';
import { PAYSLIP_CSS, PAYSLIP_TEMPLATE } from './payslip.js';

/** Variables every employee calculation provides (besides parameters, inputs and previous concepts). */
export const EMPLOYEE_VARIABLES: Record<string, string> = {
  SALARIO: 'Sueldo mensual vigente', DIAS: 'Días trabajados en el período (mes comercial de 30)', DIAS_PERIODO: 'Días del período (30)',
  DIAS_FALTA: 'Días de permiso sin sueldo / faltas', DIAS_VACACIONES: 'Días de vacaciones gozadas en el período', DIAS_ENFERMEDAD: 'Días de enfermedad en el período',
  MESES_SERVICIO: 'Meses completos de servicio', ANIOS_SERVICIO: 'Años de servicio (con decimales)', ANIOS_COMPLETOS: 'Años completos de servicio',
  MENSUALIZA_D13: '1 si cobra el décimo tercero mensualmente', MENSUALIZA_D14: '1 si cobra el décimo cuarto mensualmente', MENSUALIZA_FR: '1 si cobra los fondos de reserva mensualmente',
  ULTIMO_SALARIO: 'Último sueldo (liquidaciones)', DIAS_VACACIONES_PENDIENTES: 'Saldo de vacaciones no gozadas (liquidaciones)',
  ES_RENUNCIA: '1 si la liquidación es por renuncia', ES_DESPIDO: '1 si es despido intempestivo', ES_DESAHUCIO: '1 si es desahucio', ES_MUTUO_ACUERDO: '1 si es por mutuo acuerdo',
  TOTAL_INGRESOS: 'Ingresos calculados hasta este concepto', BASE_IESS: 'Ingresos que aportan al seguro social (hasta este concepto)',
  BASE_RENTA: 'Ingresos gravados con impuesto a la renta (hasta este concepto)', TOTAL_DESCUENTOS: 'Descuentos calculados hasta este concepto',
};
const KINDS: ConceptKind[] = ['earning', 'deduction', 'employer', 'provision', 'info'];

export interface ConceptInput {
  code: string; name: string; kind: ConceptKind; formula: string; isIessBase?: boolean; isTaxable?: boolean; runKinds: RunKind[]; sortOrder: number;
  debitRole?: string | null; creditRole?: string | null; provisionOf?: string | null; showOnPayslip?: boolean; isActive?: boolean;
}

@Injectable()
export class ConceptsService {
  constructor(private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly roles: RolesService,
    private readonly templates: TemplatesService) {}

  rules() { return this.ports.resolve(PayrollRulesPort); }

  // ---------- setup (company created / module enabled) ----------
  async seed() {
    const rules = await this.rules().catch(() => null);
    const concepts = rules?.concepts() ?? GENERIC_CONCEPTS;
    const inputs = rules?.inputs() ?? GENERIC_INPUTS;
    for (const i of inputs) await this.db.q.insert(input).values({ companyId: this.db.companyId, code: i.code, name: i.name, unit: i.unit, description: i.description ?? null }).onConflictDoNothing();
    for (const c of concepts) {
      await this.db.q.insert(concept).values({
        id: newId(), companyId: this.db.companyId, code: c.code, name: c.name, kind: c.kind, formula: c.formula, isIessBase: c.isIessBase ?? false, isTaxable: c.isTaxable ?? false,
        runKinds: c.runKinds, sortOrder: c.sortOrder, debitRole: c.debitRole ?? null, creditRole: c.creditRole ?? null, provisionOf: c.provisionOf ?? null,
        showOnPayslip: c.showOnPayslip ?? true, isSystem: true,
      }).onConflictDoNothing();
    }
    if (!(await this.numbering.typeForEntity(PAYROLL_ENTITIES.run))) {
      const t = await this.numbering.createType({ entity: PAYROLL_ENTITIES.run, code: 'NOM-ROL', name: 'Rol de pagos' });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern: 'ROL-{yyyy}-{seq:4}', isDefault: true, gapless: true });
    }
    const existing = (await this.roles.list()).map((r) => r.code);
    for (const [code, name, description, permissions] of [
      ['hr_manager', 'Jefe de talento humano', 'Empleados, roles de pago, vacaciones y liquidaciones', ['core.party.read', 'core.party.write', 'core.branch.read', 'payroll.*']],
      ['payroll_clerk', 'Asistente de nómina', 'Registra novedades y calcula roles (no los aprueba)', ['core.party.read', 'core.branch.read', 'payroll.employee.read', 'payroll.run.read', 'payroll.run.write', 'payroll.leave.read', 'payroll.leave.write']],
    ] as const) {
      if (!existing.includes(code)) await this.roles.create({ code, name, description, permissions: [...permissions] }).catch(() => undefined);
    }
    if (!(await this.templates.defaultFor(PAYROLL_ENTITIES.payslip))) {
      await this.templates.create({ entity: PAYROLL_ENTITIES.payslip, code: 'ROL_PAGO', name: 'Rol de pagos individual', content: PAYSLIP_TEMPLATE, css: PAYSLIP_CSS, isDefault: true });
    }
  }

  // ---------- concepts ----------
  list(runKind?: RunKind) {
    const conds = [eq(concept.companyId, this.db.companyId)];
    if (runKind) conds.push(sql`${runKind} = any(${concept.runKinds})`);
    return this.db.q.select().from(concept).where(and(...conds)).orderBy(asc(concept.sortOrder), asc(concept.code));
  }

  activeFor(runKind: RunKind) {
    return this.db.q.select().from(concept)
      .where(and(eq(concept.companyId, this.db.companyId), eq(concept.isActive, true), sql`${runKind} = any(${concept.runKinds})`)).orderBy(asc(concept.sortOrder), asc(concept.code));
  }

  async save(id: string | null, c: ConceptInput) {
    if (!KINDS.includes(c.kind)) throw new DomainError('VALIDATION', 'Tipo de concepto inválido', 'validation');
    if (c.kind === 'earning' && !c.debitRole) throw this.issue('debitRole', 'Los ingresos necesitan la cuenta de gasto (rol contable al debe)');
    if (c.kind === 'deduction' && !c.creditRole) throw this.issue('creditRole', 'Los descuentos necesitan el rol contable del pasivo (haber)');
    if ((c.kind === 'employer' || c.kind === 'provision') && (!c.debitRole || !c.creditRole)) throw this.issue('debitRole', 'Aportes y provisiones necesitan rol al debe y al haber');
    await this.validateFormula(c.formula, c.code, c.sortOrder, id);
    const values = {
      code: c.code, name: c.name, kind: c.kind, formula: c.formula.trim(), isIessBase: c.kind === 'earning' && (c.isIessBase ?? false), isTaxable: c.kind === 'earning' && (c.isTaxable ?? false),
      runKinds: c.runKinds, sortOrder: c.sortOrder, debitRole: c.debitRole ?? null, creditRole: c.creditRole ?? null, provisionOf: c.provisionOf ?? null,
      showOnPayslip: c.showOnPayslip ?? true, isActive: c.isActive ?? true, updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(),
    };
    const [dup] = await this.db.q.select({ id: concept.id }).from(concept).where(and(eq(concept.companyId, this.db.companyId), eq(concept.code, c.code)));
    if (dup && dup.id !== id) throw this.issue('code', `Ya existe el concepto ${c.code}`);
    if (id) {
      const rows = await this.db.q.update(concept).set({ ...values, version: sql`${concept.version} + 1` }).where(and(eq(concept.id, id), eq(concept.companyId, this.db.companyId))).returning();
      if (!rows.length) throw notFound('Concepto', id);
      return rows[0]!;
    }
    const [row] = await this.db.q.insert(concept).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
    return row!;
  }

  private issue(path: string, message: string) {
    return new DomainError('VALIDATION', message, 'validation', { issues: [{ path, message }] });
  }

  /** Every variable a formula may use at its position in the calculation order. */
  async knownVariables(sortOrder: number, excludeId?: string | null) {
    const params = await (await this.rules().catch(() => null))?.parameters(new Date().toISOString().slice(0, 10)) ?? {};
    const inputs = await this.listInputs();
    const all = await this.list();
    const before = all.filter((x) => x.id !== excludeId && x.sortOrder < sortOrder).map((x) => x.code);
    const provisions = all.filter((x) => x.kind === 'provision').map((x) => `ACUM_${x.code}`);
    return new Set([...Object.keys(EMPLOYEE_VARIABLES), ...RUNNING_TOTALS, ...Object.keys(params), ...inputs.map((i) => i.code), ...before, ...provisions]);
  }

  async validateFormula(formula: string, code: string, sortOrder: number, excludeId?: string | null) {
    let vars: Set<string>;
    try { vars = variablesOf(parseFormula(formula)); } catch (e) { throw this.issue('formula', (e as Error).message); }
    const known = await this.knownVariables(sortOrder, excludeId);
    const unknown = [...vars].filter((v) => !known.has(v));
    if (unknown.includes(code)) throw this.issue('formula', 'Un concepto no puede usarse a sí mismo');
    if (unknown.length) throw this.issue('formula', `Variables desconocidas o calculadas después de este concepto: ${unknown.join(', ')}`);
  }

  /** Tries a formula with sample values (defaults: parameters in force, inputs 0, sample salary). */
  async test(formula: string, sample: Record<string, string>) {
    const rules = await this.rules().catch(() => null);
    const date = new Date().toISOString().slice(0, 10);
    const params = await rules?.parameters(date) ?? {};
    const tables = await rules?.tables(date) ?? {};
    const vars: Record<string, ReturnType<typeof dec>> = {};
    for (const k of Object.keys(EMPLOYEE_VARIABLES)) vars[k] = dec(0);
    for (const k of RUNNING_TOTALS) vars[k] = dec(0);
    Object.assign(vars, { SALARIO: dec(1000), DIAS: dec(30), DIAS_PERIODO: dec(30), BASE_IESS: dec(1000), BASE_RENTA: dec(1000), TOTAL_INGRESOS: dec(1000), MESES_SERVICIO: dec(24), ANIOS_SERVICIO: dec(2), ANIOS_COMPLETOS: dec(2), ULTIMO_SALARIO: dec(1000) });
    for (const i of await this.listInputs()) vars[i.code] = dec(0);
    for (const c of await this.list()) { vars[c.code] = dec(0); if (c.kind === 'provision') vars[`ACUM_${c.code}`] = dec(0); }
    for (const [k, v] of Object.entries(params)) vars[k] = dec(v);
    for (const [k, v] of Object.entries(sample)) vars[k] = dec(v);
    try {
      const r = evaluateFormula(parseFormula(formula), { vars, tables: (n) => tables[n] });
      return { result: typeof r === 'string' ? r : r.toDecimalPlaces(2, 4).toFixed(2), variables: Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v.toString()])) };
    } catch (e) {
      throw this.issue('formula', e instanceof FormulaError ? e.message : (e as Error).message);
    }
  }

  // ---------- inputs ----------
  listInputs() {
    return this.db.q.select().from(input).where(eq(input.companyId, this.db.companyId)).orderBy(asc(input.code));
  }

  async saveInput(i: { code: string; name: string; unit: 'hours' | 'days' | 'amount' | 'count'; description?: string | null }) {
    if (Object.keys(EMPLOYEE_VARIABLES).includes(i.code)) throw this.issue('code', 'Ese nombre está reservado para una variable del sistema');
    await this.db.q.insert(input).values({ companyId: this.db.companyId, code: i.code, name: i.name, unit: i.unit, description: i.description ?? null })
      .onConflictDoUpdate({ target: [input.companyId, input.code], set: { name: i.name, unit: i.unit, description: i.description ?? null } });
    return this.listInputs();
  }
}
