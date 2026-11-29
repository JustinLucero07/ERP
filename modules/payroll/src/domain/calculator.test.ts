import { dec } from '@erp/kernel';
import { describe, expect, it } from 'vitest';
import { calculateEmployee, type ConceptDef } from './calculator.js';
import { accruedVacationDays, days360, daysForServiceYear, monthsBetween } from './vacations.js';

const C = (code: string, kind: ConceptDef['kind'], formula: string, sortOrder: number, extra: Partial<ConceptDef> = {}): ConceptDef =>
  ({ code, name: code, kind, formula, sortOrder, isIessBase: false, isTaxable: false, ...extra });

// a small version of the Ecuadorian concepts (the real ones are seeded by the localization)
const concepts: ConceptDef[] = [
  C('SUELDO', 'earning', 'round(SALARIO / 30 * DIAS, 2)', 10, { isIessBase: true, isTaxable: true }),
  C('HE50', 'earning', 'round(SALARIO / 240 * 1.5 * HORAS_50, 2)', 20, { isIessBase: true, isTaxable: true }),
  C('D13_MENS', 'earning', 'if(MENSUALIZA_D13, round(BASE_IESS / 12, 2), 0)', 40),
  C('IESS_PERSONAL', 'deduction', 'round(BASE_IESS * PCT_IESS_PERSONAL / 100, 2)', 100),
  C('IR', 'deduction', "max(0, round(impuesto_progresivo('ir', (BASE_RENTA - IESS_PERSONAL) * 12) / 12, 2))", 110),
  C('ANTICIPO', 'deduction', 'ANTICIPOS', 120),
  C('IESS_PATRONAL', 'employer', 'round(BASE_IESS * PCT_IESS_PATRONAL / 100, 2)', 200),
  C('PROV_D13', 'provision', 'if(MENSUALIZA_D13, 0, round(BASE_IESS / 12, 2))', 300),
];
const table = [{ from: 0, to: 12000, rate: 0 }, { from: 12000, to: 15000, rate: 5 }, { from: 15000, to: null, rate: 10 }];
const vars = (extra: Record<string, number> = {}) => Object.fromEntries(Object.entries({
  SALARIO: 1500, DIAS: 30, HORAS_50: 8, ANTICIPOS: 100, MENSUALIZA_D13: 0, PCT_IESS_PERSONAL: 9.45, PCT_IESS_PATRONAL: 11.15, ...extra,
}).map(([k, v]) => [k, dec(v)]));

describe('payroll calculator', () => {
  it('computes earnings, running bases, deductions, employer cost and provisions in order', () => {
    const r = calculateEmployee(concepts, vars(), (n) => (n === 'ir' ? table : undefined));
    const by = Object.fromEntries(r.lines.map((l) => [l.code, l.amount.toFixed(2)]));
    // overtime: 1500 / 240 × 1.5 × 8 = 75 ; IESS base 1575
    expect(by).toMatchObject({ SUELDO: '1500.00', HE50: '75.00', IESS_PERSONAL: '148.84', IESS_PATRONAL: '175.61', PROV_D13: '131.25', ANTICIPO: '100.00' });
    // income tax: (1575 − 148.84) × 12 = 17113.92 → 150 + 211.39 = 361.39 / 12 = 30.12
    expect(by.IR).toBe('30.12');
    expect(r.lines.find((l) => l.code === 'D13_MENS')).toBeUndefined(); // zero lines are omitted
    expect(r.earnings.toFixed(2)).toBe('1575.00');
    expect(r.deductions.toFixed(2)).toBe('278.96');
    expect(r.net.toFixed(2)).toBe('1296.04');
    expect(r.variables).toMatchObject({ BASE_IESS: '1575', BASE_RENTA: '1575', NETO: '1296.04' });
  });

  it('monthly 13th salary becomes an earning instead of a provision; partial months prorate', () => {
    const r = calculateEmployee(concepts, vars({ MENSUALIZA_D13: 1, DIAS: 15, HORAS_50: 0, ANTICIPOS: 0 }), () => table);
    const by = Object.fromEntries(r.lines.map((l) => [l.code, l.amount.toFixed(2)]));
    expect(by).toMatchObject({ SUELDO: '750.00', D13_MENS: '62.50' });
    expect(by.PROV_D13).toBeUndefined();
    expect(by.IESS_PERSONAL).toBe('70.88'); // the 13th salary is not part of the IESS base
  });

  it('names the concept that fails', () => {
    expect(() => calculateEmployee([C('X', 'earning', 'NO_EXISTE * 2', 1)], vars())).toThrow(/Concepto X.*NO_EXISTE/);
  });
});

describe('service time and vacations', () => {
  const ec = { baseDays: 15, extraAfterYears: 5, extraMax: 15 };
  it('counts commercial months and days', () => {
    expect(monthsBetween('2025-01-15', '2026-01-14')).toBe(11);
    expect(monthsBetween('2025-01-15', '2026-01-15')).toBe(12);
    expect(days360('2026-01-01', '2026-12-31')).toBe(359);
    expect(days360('2026-02-28', '2026-03-31')).toBe(32);
  });
  it('accrues 15 days per year plus one per year after the fifth (max 15 extra)', () => {
    expect(daysForServiceYear(5, ec)).toBe(15);
    expect(daysForServiceYear(6, ec)).toBe(16);
    expect(daysForServiceYear(40, ec)).toBe(30);
    expect(accruedVacationDays('2025-03-01', '2026-03-01', ec).toFixed(2)).toBe('15.00');
    expect(accruedVacationDays('2025-03-01', '2025-09-01', ec).toFixed(2)).toBe('7.50');
    expect(accruedVacationDays('2020-01-01', '2026-07-01', ec).toFixed(2)).toBe('99.50'); // 5×15 + 16 + ½ × 17
  });
});
