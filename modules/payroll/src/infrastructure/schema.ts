import { boolean, char, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { RunKind } from '../contracts/index.js';

export const s = pgSchema('payroll');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);

export const position = s.table('position', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), department: text('department'),
  isActive: boolean('is_active').notNull().default(true), createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});

export const employee = s.table('employee', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), partyId: uuid('party_id').notNull(), code: text('code').notNull(), hireDate: d('hire_date').notNull(),
  terminationDate: d('termination_date'), terminationReason: text('termination_reason'), positionId: uuid('position_id'), branchId: uuid('branch_id').notNull(), salary: num('salary').notNull(),
  monthly13th: boolean('monthly_13th').notNull().default(false), monthly14th: boolean('monthly_14th').notNull().default(false), monthlyReserveFund: boolean('monthly_reserve_fund').notNull().default(false),
  paymentMethod: text('payment_method').$type<'transfer' | 'check' | 'cash'>().notNull().default('transfer'), bankName: text('bank_name'), bankAccountNumber: text('bank_account_number'),
  bankAccountType: text('bank_account_type').$type<'checking' | 'savings'>(), status: text('status').$type<'active' | 'terminated'>().notNull().default('active'),
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});

export type ContractKind = 'indefinite' | 'fixed_term' | 'seasonal' | 'occasional' | 'part_time' | 'other';
export const contract = s.table('contract', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), employeeId: uuid('employee_id').notNull(), kind: text('kind').$type<ContractKind>().notNull(),
  startDate: d('start_date').notNull(), endDate: d('end_date'), salary: num('salary').notNull(), weeklyHours: num('weekly_hours').notNull().default('40'), notes: text('notes'),
  status: text('status').$type<'active' | 'ended'>().notNull().default('active'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});

export const input = s.table('input', {
  companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), unit: text('unit').$type<'hours' | 'days' | 'amount' | 'count'>().notNull().default('amount'),
  description: text('description'),
});

export type ConceptKind = 'earning' | 'deduction' | 'employer' | 'provision' | 'info';
export const concept = s.table('concept', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), kind: text('kind').$type<ConceptKind>().notNull(),
  formula: text('formula').notNull(), isIessBase: boolean('is_iess_base').notNull().default(false), isTaxable: boolean('is_taxable').notNull().default(false),
  runKinds: text('run_kinds').array().$type<RunKind[]>().notNull(), sortOrder: integer('sort_order').notNull().default(100), debitRole: text('debit_role'), creditRole: text('credit_role'),
  provisionOf: text('provision_of'), showOnPayslip: boolean('show_on_payslip').notNull().default(true), isActive: boolean('is_active').notNull().default(true),
  isSystem: boolean('is_system').notNull().default(false), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});

export type RunStatus = 'draft' | 'calculated' | 'posted' | 'voided';
export const run = s.table('run', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), kind: text('kind').$type<RunKind>().notNull(), periodStart: d('period_start').notNull(),
  periodEnd: d('period_end').notNull(), payDate: d('pay_date').notNull(), description: text('description').notNull(), status: text('status').$type<RunStatus>().notNull().default('draft'),
  currency: char('currency', { length: 3 }).notNull(), totalEarnings: num('total_earnings').notNull().default('0'), totalDeductions: num('total_deductions').notNull().default('0'),
  totalEmployer: num('total_employer').notNull().default('0'), totalProvisions: num('total_provisions').notNull().default('0'), totalNet: num('total_net').notNull().default('0'),
  employees: integer('employees').notNull().default(0), calculatedAt: ts('calculated_at'), calculatedBy: uuid('calculated_by'), postedAt: ts('posted_at'), postedBy: uuid('posted_by'),
  paidAt: ts('paid_at'), paidBy: uuid('paid_by'), bankAccountId: uuid('bank_account_id'), paymentReference: text('payment_reference'),
  voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});

export const runEmployee = s.table('run_employee', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), runId: uuid('run_id').notNull(), employeeId: uuid('employee_id').notNull(), branchId: uuid('branch_id').notNull(),
  salary: num('salary').notNull(), daysWorked: num('days_worked').notNull(), earnings: num('earnings').notNull().default('0'), deductions: num('deductions').notNull().default('0'),
  employer: num('employer').notNull().default('0'), provisions: num('provisions').notNull().default('0'), net: num('net').notNull().default('0'),
  variables: jsonb('variables').$type<Record<string, string>>().notNull().default({}),
});

export const runLine = s.table('run_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), runId: uuid('run_id').notNull(), runEmployeeId: uuid('run_employee_id').notNull(), employeeId: uuid('employee_id').notNull(),
  conceptId: uuid('concept_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), kind: text('kind').$type<ConceptKind>().notNull(), amount: num('amount').notNull(),
  debitRole: text('debit_role'), creditRole: text('credit_role'), provisionOf: text('provision_of'), sortOrder: integer('sort_order').notNull().default(0),
});

export const novelty = s.table('novelty', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), runId: uuid('run_id').notNull(), employeeId: uuid('employee_id').notNull(), inputCode: text('input_code').notNull(),
  value: num('value').notNull(),
});

export type LeaveKind = 'vacation' | 'sick' | 'maternity' | 'paternity' | 'calamity' | 'personal' | 'unpaid';
export const leave = s.table('leave', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), employeeId: uuid('employee_id').notNull(), kind: text('kind').$type<LeaveKind>().notNull(),
  startDate: d('start_date').notNull(), endDate: d('end_date').notNull(), days: num('days').notNull(), paid: boolean('paid').notNull().default(true),
  status: text('status').$type<'requested' | 'approved' | 'rejected' | 'cancelled'>().notNull().default('requested'), notes: text('notes'), requestedBy: uuid('requested_by'),
  decidedBy: uuid('decided_by'), decidedAt: ts('decided_at'), decisionComment: text('decision_comment'),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});

export type SettlementReason = 'resignation' | 'dismissal' | 'notice' | 'mutual' | 'contract_end' | 'death' | 'other';
export const settlement = s.table('settlement', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), employeeId: uuid('employee_id').notNull(), terminationDate: d('termination_date').notNull(),
  reason: text('reason').$type<SettlementReason>().notNull(), runId: uuid('run_id').notNull(), notes: text('notes'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});
