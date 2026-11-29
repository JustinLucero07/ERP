import { dec, type Decimal } from '@erp/kernel';
import { type Bracket, evaluateFormula, FormulaError, parseFormula, type Value } from './formula.js';

export type ConceptKind = 'earning' | 'deduction' | 'employer' | 'provision' | 'info';
export interface ConceptDef {
  code: string; name: string; kind: ConceptKind; formula: string; isIessBase: boolean; isTaxable: boolean; sortOrder: number;
}
export interface ConceptResult { code: string; name: string; kind: ConceptKind; amount: Decimal }
export interface CalcResult {
  lines: ConceptResult[];
  earnings: Decimal; deductions: Decimal; employer: Decimal; provisions: Decimal; net: Decimal;
  variables: Record<string, string>;
}

/** Variables maintained by the calculator itself (running totals, in calculation order). */
export const RUNNING_TOTALS = ['TOTAL_INGRESOS', 'BASE_IESS', 'BASE_RENTA', 'TOTAL_DESCUENTOS'] as const;

/**
 * Computes one employee's payroll (pure). Concepts are evaluated in `sortOrder`; each result is rounded to cents and becomes a
 * variable named after its code. TOTAL_INGRESOS / BASE_IESS / BASE_RENTA / TOTAL_DESCUENTOS accumulate as concepts are computed,
 * so a concept sees the totals of the concepts before it (e.g. social security after all salary items).
 */
export function calculateEmployee(concepts: ConceptDef[], vars: Record<string, Value>, tables?: (name: string) => Bracket[] | undefined): CalcResult {
  const ctx: Record<string, Value> = { ...vars };
  const running = { TOTAL_INGRESOS: dec(0), BASE_IESS: dec(0), BASE_RENTA: dec(0), TOTAL_DESCUENTOS: dec(0) };
  const lines: ConceptResult[] = [];
  const totals = { earning: dec(0), deduction: dec(0), employer: dec(0), provision: dec(0), info: dec(0) };
  for (const c of [...concepts].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))) {
    Object.assign(ctx, running);
    let value: Value;
    try {
      value = evaluateFormula(parseFormula(c.formula), { vars: ctx, tables });
    } catch (e) {
      const msg = e instanceof FormulaError ? e.message : (e as Error).message;
      throw new FormulaError(`Concepto ${c.code} (${c.name}): ${msg}`);
    }
    if (typeof value === 'string') throw new FormulaError(`Concepto ${c.code}: la fórmula debe dar un número`);
    const amount = value.toDecimalPlaces(2, 4);
    ctx[c.code] = amount;
    totals[c.kind] = totals[c.kind].plus(amount);
    if (c.kind === 'earning') {
      running.TOTAL_INGRESOS = running.TOTAL_INGRESOS.plus(amount);
      if (c.isIessBase) running.BASE_IESS = running.BASE_IESS.plus(amount);
      if (c.isTaxable) running.BASE_RENTA = running.BASE_RENTA.plus(amount);
    } else if (c.kind === 'deduction') {
      running.TOTAL_DESCUENTOS = running.TOTAL_DESCUENTOS.plus(amount);
    }
    if (!amount.isZero()) lines.push({ code: c.code, name: c.name, kind: c.kind, amount });
  }
  Object.assign(ctx, running);
  const net = totals.earning.minus(totals.deduction);
  ctx.NETO = net;
  return {
    lines, earnings: totals.earning, deductions: totals.deduction, employer: totals.employer, provisions: totals.provision, net,
    variables: Object.fromEntries(Object.entries(ctx).map(([k, v]) => [k, typeof v === 'string' ? v : v.toString()])),
  };
}
