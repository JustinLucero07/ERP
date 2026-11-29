import { z } from 'zod';
import { defineEvent, definePort } from '@erp/module-sdk';

/** Public API of the payroll module. */
export const PAYROLL_ENTITIES = { run: 'payroll.run', employee: 'payroll.employee', payslip: 'payroll.payslip', leave: 'payroll.leave' } as const;

export type RunKind = 'regular' | 'd13' | 'd14' | 'settlement';
export interface Bracket { from: string | number; to?: string | number | null; rate: string | number }
export interface ConceptSeed {
  code: string; name: string; kind: 'earning' | 'deduction' | 'employer' | 'provision' | 'info'; formula: string;
  isIessBase?: boolean; isTaxable?: boolean; runKinds: RunKind[]; sortOrder: number;
  debitRole?: string | null; creditRole?: string | null; provisionOf?: string | null; showOnPayslip?: boolean;
}
export interface InputSeed { code: string; name: string; unit: 'hours' | 'days' | 'amount' | 'count'; description?: string }

/**
 * Legal payroll rules of a country. The localization supplies effective-dated parameters (formula variables such as the
 * minimum wage or social-security rates), progressive tables (income tax), the legal concepts as editable formulas and the
 * vacation entitlement. The payroll module ships a generic fallback.
 */
export interface PayrollRules {
  parameters(date: string): Promise<Record<string, string>>;
  tables(date: string): Promise<Record<string, Bracket[]>>;
  concepts(): ConceptSeed[];
  inputs(): InputSeed[];
  vacationRules(date: string): Promise<{ baseDays: number; extraAfterYears: number; extraMax: number }>;
}
export const PayrollRulesPort = definePort<PayrollRules>('payroll.PayrollRules');

const conceptTotal = z.object({ code: z.string(), name: z.string(), kind: z.string(), amount: z.string(), debitRole: z.string().nullable(), creditRole: z.string().nullable(), branchId: z.uuid() });

export const PayrollRunApproved = defineEvent({
  type: 'payroll.payroll_run.approved', aggregateType: PAYROLL_ENTITIES.run,
  schema: z.object({
    runId: z.uuid(), number: z.string(), kind: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), currency: z.string(),
    /** totals per concept and branch (cost center) */
    concepts: z.array(conceptTotal), net: z.string(), employees: z.number(),
  }),
});
export const PayrollRunVoided = defineEvent({
  type: 'payroll.payroll_run.voided', aggregateType: PAYROLL_ENTITIES.run,
  schema: z.object({ runId: z.uuid(), number: z.string(), reason: z.string() }),
});
export const PayrollPaymentPosted = defineEvent({
  type: 'payroll.payment.posted', aggregateType: PAYROLL_ENTITIES.run,
  schema: z.object({ runId: z.uuid(), number: z.string(), date: z.string(), currency: z.string(), amount: z.string(), method: z.string(), bankAccountId: z.uuid().nullable() }),
});
export const EmployeeTerminated = defineEvent({
  type: 'payroll.employee.terminated', aggregateType: PAYROLL_ENTITIES.employee,
  schema: z.object({ employeeId: z.uuid(), partyId: z.uuid(), terminationDate: z.string(), reason: z.string() }),
});
