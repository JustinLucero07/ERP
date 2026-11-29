import { dec } from '@erp/kernel';
import { describe, expect, it } from 'vitest';
import { evaluateNumber, FormulaError, parseFormula, progressiveTax, variablesOf } from './formula.js';

const vars = { SALARIO: dec('1000'), DIAS: dec('30'), HORAS_50: dec('10'), MESES: dec('14'), TIPO: 'indefinido' };
const n = (src: string, extra = {}) => evaluateNumber(src, { vars: { ...vars, ...extra } }).toString();

describe('payroll formulas', () => {
  it('computes with exact decimals and the usual precedence', () => {
    expect(n('SALARIO / 30 * DIAS')).toBe('1000');
    expect(n('round(SALARIO / 3, 2)')).toBe('333.33');
    expect(n('round(SALARIO / 240 * 1.5 * HORAS_50, 2)')).toBe('62.5');
    expect(n('0.1 + 0.2')).toBe('0.3');
    expect(n('2 + 3 * 4 - -1')).toBe('15');
    expect(n('(2 + 3) * 4 % 3')).toBe('2');
    expect(n('round(2.345)')).toBe('2.35'); // half up
  });

  it('supports conditions, comparisons, strings and functions', () => {
    expect(n('if(MESES >= 12, SALARIO * 8.33 / 100, 0)')).toBe('83.3');
    expect(n('if(MESES >= 12 && TIPO == \'indefinido\', 1, 2)')).toBe('1');
    expect(n('if(!(MESES < 12) || 0, 5, 6)')).toBe('5');
    expect(n('max(0, SALARIO - 1200, min(3, 7))')).toBe('3');
    expect(n('if(1, 10, SIN_DEFINIR)')).toBe('10'); // only the chosen branch is evaluated
    expect([...variablesOf(parseFormula('if(A > B, round(C), D * 2)'))].sort()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('reports clear errors', () => {
    expect(() => parseFormula('SALARIO * ')).toThrow(/incompleta/);
    expect(() => parseFormula('SALARIO ; 2')).toThrow(/no permitido/);
    expect(() => parseFormula('eval(1)')).toThrow(/Función desconocida/);
    expect(() => parseFormula('round(1, 2, 3)')).toThrow(/argumentos/);
    expect(() => n('SALARIO / (DIAS - 30)')).toThrow(/cero/);
    expect(() => n('X + 1')).toThrow(FormulaError);
    expect(() => n("'texto' * 2")).toThrow(/número/);
  });

  it('computes a progressive tax table bracket by bracket', () => {
    const table = [{ from: 0, to: 12000, rate: 0 }, { from: 12000, to: 15000, rate: 5 }, { from: 15000, to: 20000, rate: 10 }, { from: 20000, to: null, rate: 15 }];
    expect(progressiveTax(table, dec(10000)).toString()).toBe('0');
    expect(progressiveTax(table, dec(14000)).toString()).toBe('100');
    expect(progressiveTax(table, dec(25000)).toString()).toBe('1400'); // 150 + 500 + 750
    expect(evaluateNumber("impuesto_progresivo('ir', 25000) / 12", { vars: {}, tables: (t) => (t === 'ir' ? table : undefined) }).toFixed(2)).toBe('116.67');
    expect(() => evaluateNumber("impuesto_progresivo('otra', 1)", { vars: {}, tables: () => undefined })).toThrow(/tabla/);
  });
});
