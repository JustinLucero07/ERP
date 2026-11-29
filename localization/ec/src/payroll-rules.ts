import { Injectable } from '@nestjs/common';
import { ParametersService } from '@erp/core';
import type { Bracket, ConceptSeed, InputSeed, PayrollRules } from '@erp/payroll/contracts';

/** parameter key (namespace ec.payroll) -> formula variable */
const VARIABLES: Record<string, string> = {
  sbu: 'SBU', iess_personal_rate: 'PCT_IESS_PERSONAL', iess_employer_rate: 'PCT_IESS_PATRONAL', iece_secap_rate: 'PCT_IECE_SECAP',
  reserve_fund_rate: 'PCT_FONDO_RESERVA', notice_rate: 'PCT_DESAHUCIO', dismissal_min_months: 'MESES_INDEMNIZACION_MIN', dismissal_max_months: 'MESES_INDEMNIZACION_MAX',
};

const R = ['regular'] as const;
const RS = ['regular', 'settlement'] as const;
/** Legal concepts of the Ecuadorian payroll as editable formulas (Código del Trabajo, IESS, SRI). */
const CONCEPTS: ConceptSeed[] = [
  // ingresos
  { code: 'SUELDO', name: 'Sueldo', kind: 'earning', formula: 'round(SALARIO / 30 * DIAS, 2)', isIessBase: true, isTaxable: true, runKinds: [...RS], sortOrder: 10, debitRole: 'payroll_expense' },
  { code: 'HE50', name: 'Horas suplementarias (50 %)', kind: 'earning', formula: 'round(SALARIO / 240 * 1.5 * HORAS_50, 2)', isIessBase: true, isTaxable: true, runKinds: [...RS], sortOrder: 20, debitRole: 'payroll_expense' },
  { code: 'HE100', name: 'Horas extraordinarias (100 %)', kind: 'earning', formula: 'round(SALARIO / 240 * 2 * HORAS_100, 2)', isIessBase: true, isTaxable: true, runKinds: [...RS], sortOrder: 25, debitRole: 'payroll_expense' },
  { code: 'COMISIONES', name: 'Comisiones', kind: 'earning', formula: 'COMISIONES_VENTAS', isIessBase: true, isTaxable: true, runKinds: [...RS], sortOrder: 30, debitRole: 'payroll_expense' },
  { code: 'BONO', name: 'Bonificación', kind: 'earning', formula: 'BONIFICACION', isIessBase: true, isTaxable: true, runKinds: [...R], sortOrder: 35, debitRole: 'payroll_expense' },
  { code: 'FONDO_RESERVA', name: 'Fondos de reserva (mensualizados)', kind: 'earning', formula: 'if(MENSUALIZA_FR && MESES_SERVICIO >= 12, round(BASE_IESS * PCT_FONDO_RESERVA / 100, 2), 0)', runKinds: [...RS], sortOrder: 50, debitRole: 'payroll_benefits_expense' },
  { code: 'D13_MENSUAL', name: 'Décimo tercer sueldo (mensualizado)', kind: 'earning', formula: 'if(MENSUALIZA_D13, round(BASE_IESS / 12, 2), 0)', runKinds: [...RS], sortOrder: 55, debitRole: 'payroll_benefits_expense' },
  { code: 'D14_MENSUAL', name: 'Décimo cuarto sueldo (mensualizado)', kind: 'earning', formula: 'if(MENSUALIZA_D14, round(SBU / 12 / 30 * DIAS, 2), 0)', runKinds: [...RS], sortOrder: 60, debitRole: 'payroll_benefits_expense' },
  // descuentos
  { code: 'IESS_PERSONAL', name: 'Aporte personal IESS', kind: 'deduction', formula: 'round(BASE_IESS * PCT_IESS_PERSONAL / 100, 2)', runKinds: [...RS], sortOrder: 100, creditRole: 'iess_payable' },
  { code: 'IMPUESTO_RENTA', name: 'Retención impuesto a la renta', kind: 'deduction',
    formula: "max(0, round((impuesto_progresivo('ir', (BASE_RENTA - IESS_PERSONAL) * 12) - REBAJA_GASTOS_PERSONALES) / 12, 2))", runKinds: [...RS], sortOrder: 110, creditRole: 'payroll_tax_payable' },
  { code: 'PRESTAMO_IESS', name: 'Préstamos IESS', kind: 'deduction', formula: 'PRESTAMOS_IESS', runKinds: [...RS], sortOrder: 120, creditRole: 'iess_payable' },
  { code: 'ANTICIPO', name: 'Anticipos y préstamos de la empresa', kind: 'deduction', formula: 'ANTICIPOS', runKinds: [...RS], sortOrder: 130, creditRole: 'employee_advances' },
  // aportes patronales
  { code: 'IESS_PATRONAL', name: 'Aporte patronal IESS', kind: 'employer', formula: 'round(BASE_IESS * PCT_IESS_PATRONAL / 100, 2)', runKinds: [...RS], sortOrder: 200, debitRole: 'payroll_employer_expense', creditRole: 'iess_payable' },
  { code: 'IECE_SECAP', name: 'IECE y SECAP', kind: 'employer', formula: 'round(BASE_IESS * PCT_IECE_SECAP / 100, 2)', runKinds: [...RS], sortOrder: 210, debitRole: 'payroll_employer_expense', creditRole: 'iess_payable' },
  { code: 'FONDO_RESERVA_IESS', name: 'Fondos de reserva (al IESS)', kind: 'employer', formula: 'if(!MENSUALIZA_FR && MESES_SERVICIO >= 12, round(BASE_IESS * PCT_FONDO_RESERVA / 100, 2), 0)', runKinds: [...RS], sortOrder: 220, debitRole: 'payroll_benefits_expense', creditRole: 'iess_payable' },
  // provisiones
  { code: 'PROV_D13', name: 'Provisión décimo tercer sueldo', kind: 'provision', formula: 'if(MENSUALIZA_D13, 0, round(BASE_IESS / 12, 2))', runKinds: [...RS], sortOrder: 300, debitRole: 'payroll_benefits_expense', creditRole: 'provision_13' },
  { code: 'PROV_D14', name: 'Provisión décimo cuarto sueldo', kind: 'provision', formula: 'if(MENSUALIZA_D14, 0, round(SBU / 12 / 30 * DIAS, 2))', runKinds: [...RS], sortOrder: 310, debitRole: 'payroll_benefits_expense', creditRole: 'provision_14' },
  { code: 'PROV_VACACIONES', name: 'Provisión de vacaciones', kind: 'provision', formula: 'round(BASE_IESS / 24, 2)', runKinds: [...R], sortOrder: 320, debitRole: 'payroll_benefits_expense', creditRole: 'provision_vacations' },
  // pago de décimos provisionados (roles especiales)
  { code: 'D13_PAGO', name: 'Décimo tercer sueldo', kind: 'earning', formula: 'max(0, ACUM_PROV_D13)', runKinds: ['d13'], sortOrder: 10, debitRole: 'provision_13', provisionOf: 'PROV_D13' },
  { code: 'D14_PAGO', name: 'Décimo cuarto sueldo', kind: 'earning', formula: 'max(0, ACUM_PROV_D14)', runKinds: ['d14'], sortOrder: 10, debitRole: 'provision_14', provisionOf: 'PROV_D14' },
  // liquidación (finiquito)
  { code: 'LIQ_D13', name: 'Décimo tercero proporcional', kind: 'earning', formula: 'max(0, ACUM_PROV_D13 + PROV_D13)', runKinds: ['settlement'], sortOrder: 400, debitRole: 'provision_13', provisionOf: 'PROV_D13' },
  { code: 'LIQ_D14', name: 'Décimo cuarto proporcional', kind: 'earning', formula: 'max(0, ACUM_PROV_D14 + PROV_D14)', runKinds: ['settlement'], sortOrder: 410, debitRole: 'provision_14', provisionOf: 'PROV_D14' },
  { code: 'LIQ_VACACIONES', name: 'Vacaciones no gozadas', kind: 'earning', formula: 'max(0, round(SALARIO / 30 * DIAS_VACACIONES_PENDIENTES, 2))', runKinds: ['settlement'], sortOrder: 420, debitRole: 'provision_vacations' },
  { code: 'DESAHUCIO', name: 'Bonificación por desahucio', kind: 'earning', formula: 'if(ES_DESAHUCIO || ES_DESPIDO, round(ULTIMO_SALARIO * PCT_DESAHUCIO / 100 * ANIOS_COMPLETOS, 2), 0)', runKinds: ['settlement'], sortOrder: 430, debitRole: 'payroll_severance_expense' },
  { code: 'INDEMNIZACION', name: 'Indemnización por despido intempestivo', kind: 'earning',
    formula: 'if(ES_DESPIDO, round(ULTIMO_SALARIO * max(MESES_INDEMNIZACION_MIN, min(MESES_INDEMNIZACION_MAX, ceil(ANIOS_SERVICIO))), 2), 0)', runKinds: ['settlement'], sortOrder: 440, debitRole: 'payroll_severance_expense' },
];

const INPUTS: InputSeed[] = [
  { code: 'HORAS_50', name: 'Horas suplementarias (50 %)', unit: 'hours', description: 'Horas después de la jornada, hasta 4 diarias / 12 semanales' },
  { code: 'HORAS_100', name: 'Horas extraordinarias (100 %)', unit: 'hours', description: 'Horas en sábados, domingos, feriados o de 24h00 a 06h00' },
  { code: 'COMISIONES_VENTAS', name: 'Comisiones', unit: 'amount' },
  { code: 'BONIFICACION', name: 'Bonificación', unit: 'amount' },
  { code: 'ANTICIPOS', name: 'Anticipos y préstamos a descontar', unit: 'amount' },
  { code: 'PRESTAMOS_IESS', name: 'Cuota de préstamos del IESS', unit: 'amount' },
  { code: 'REBAJA_GASTOS_PERSONALES', name: 'Rebaja anual por gastos personales', unit: 'amount', description: 'Valor anual de la rebaja del impuesto a la renta según la proyección de gastos personales del empleado' },
];

@Injectable()
export class EcPayrollRules implements PayrollRules {
  constructor(private readonly params: ParametersService) {}

  async parameters(date: string) {
    const all = await this.params.effective('ec.payroll', date);
    const out: Record<string, string> = {};
    for (const p of all) if (VARIABLES[p.key]) out[VARIABLES[p.key]!] = String(p.value);
    return out;
  }

  async tables(date: string): Promise<Record<string, Bracket[]>> {
    const all = await this.params.effective('ec.payroll', date);
    const ir = all.find((p) => p.key === 'income_tax_table')?.value as Bracket[] | undefined;
    return ir ? { ir } : {};
  }

  concepts() { return CONCEPTS; }
  inputs() { return INPUTS; }

  async vacationRules(date: string) {
    const all = await this.params.effective('ec.payroll', date);
    const v = (k: string, d: number) => Number(all.find((p) => p.key === k)?.value ?? d);
    return { baseDays: v('vacation_days', 15), extraAfterYears: v('vacation_extra_after_years', 5), extraMax: v('vacation_extra_max', 15) };
  }
}
