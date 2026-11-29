import { boolean, char, date, integer, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('banking');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);

export const bankAccount = s.table('bank_account', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), kind: text('kind').$type<'bank' | 'cash'>().notNull(), code: text('code').notNull(), name: text('name').notNull(),
  bankName: text('bank_name'), accountNumber: text('account_number'), accountType: text('account_type').$type<'checking' | 'savings'>(), currency: char('currency', { length: 3 }).notNull(),
  branchId: uuid('branch_id'), nextCheckNumber: integer('next_check_number'), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});

export type MovementKind = 'opening' | 'deposit' | 'withdrawal' | 'charge' | 'interest' | 'check' | 'transfer_in' | 'transfer_out' | 'collection' | 'payment' | 'other';
export const bankMovement = s.table('bank_movement', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), bankAccountId: uuid('bank_account_id').notNull(), number: text('number').notNull(),
  movementDate: d('movement_date').notNull(), kind: text('kind').$type<MovementKind>().notNull(), amount: num('amount').notNull(), description: text('description').notNull(),
  reference: text('reference'), checkNumber: text('check_number'), partyId: uuid('party_id'), counterpartAccountId: uuid('counterpart_account_id'), transferId: uuid('transfer_id'),
  sourceEntity: text('source_entity'), sourceId: uuid('source_id'), status: text('status').$type<'posted' | 'voided'>().notNull().default('posted'),
  statementLineId: uuid('statement_line_id'), reconciledAt: ts('reconciled_at'), voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});

export const bankStatement = s.table('bank_statement', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), bankAccountId: uuid('bank_account_id').notNull(), periodFrom: d('period_from').notNull(), periodTo: d('period_to').notNull(),
  openingBalance: num('opening_balance').notNull(), closingBalance: num('closing_balance').notNull(), status: text('status').$type<'open' | 'reconciled'>().notNull().default('open'),
  reconciledAt: ts('reconciled_at'), reconciledBy: uuid('reconciled_by'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});

export const statementLine = s.table('bank_statement_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), statementId: uuid('statement_id').notNull(), lineNo: integer('line_no').notNull(), lineDate: d('line_date').notNull(),
  description: text('description').notNull(), reference: text('reference'), amount: num('amount').notNull(), movementId: uuid('movement_id'),
});
