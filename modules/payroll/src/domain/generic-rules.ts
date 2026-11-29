import type { ConceptSeed, InputSeed } from '../contracts/index.js';

/** Fallback when the company's localization does not provide payroll rules: salary, overtime input and advances. */
export const GENERIC_CONCEPTS: ConceptSeed[] = [
  { code: 'SUELDO', name: 'Sueldo', kind: 'earning', formula: 'round(SALARIO / 30 * DIAS, 2)', isIessBase: true, isTaxable: true, runKinds: ['regular', 'settlement'], sortOrder: 10, debitRole: 'payroll_expense' },
  { code: 'BONO', name: 'Bonificación', kind: 'earning', formula: 'BONIFICACION', isIessBase: true, isTaxable: true, runKinds: ['regular'], sortOrder: 30, debitRole: 'payroll_expense' },
  { code: 'ANTICIPO', name: 'Anticipos y préstamos', kind: 'deduction', formula: 'ANTICIPOS', runKinds: ['regular', 'settlement'], sortOrder: 150, creditRole: 'employee_advances' },
];
export const GENERIC_INPUTS: InputSeed[] = [
  { code: 'BONIFICACION', name: 'Bonificación', unit: 'amount' },
  { code: 'ANTICIPOS', name: 'Anticipos y préstamos a descontar', unit: 'amount' },
];
