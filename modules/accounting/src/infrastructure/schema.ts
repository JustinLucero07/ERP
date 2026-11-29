import { boolean, char, date, integer, jsonb, numeric, pgSchema, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { AccountType } from '../contracts/index.js';
import type { RuleDefinition } from '../domain/posting.js';

export const s = pgSchema('accounting');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);

export const account = s.table('account', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), parentId: uuid('parent_id'),
  level: smallint('level').notNull().default(1), type: text('type').$type<AccountType>().notNull(), nature: text('nature').$type<'debit' | 'credit'>().notNull(),
  isPostable: boolean('is_postable').notNull().default(true), requiresCostCenter: boolean('requires_cost_center').notNull().default(false),
  requiresParty: boolean('requires_party').notNull().default(false), isCash: boolean('is_cash').notNull().default(false),
  cashFlowCategory: text('cash_flow_category').$type<'operating' | 'investing' | 'financing'>(), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});

export const costCenter = s.table('cost_center', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), parentId: uuid('parent_id'),
  branchId: uuid('branch_id'), isActive: boolean('is_active').notNull().default(true), createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});

export const fiscalYear = s.table('fiscal_year', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), year: integer('year').notNull(), startDate: d('start_date').notNull(), endDate: d('end_date').notNull(),
  status: text('status').$type<'open' | 'closed'>().notNull().default('open'), closingEntryId: uuid('closing_entry_id'), closedAt: ts('closed_at'), closedBy: uuid('closed_by'),
});

export const period = s.table('period', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), fiscalYearId: uuid('fiscal_year_id').notNull(), number: smallint('number').notNull(),
  startDate: d('start_date').notNull(), endDate: d('end_date').notNull(), status: text('status').$type<'open' | 'closed'>().notNull().default('open'),
  closedAt: ts('closed_at'), closedBy: uuid('closed_by'),
});

export const accountRole = s.table('account_role', {
  companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), description: text('description'), isSystem: boolean('is_system').notNull().default(false),
});

export type ScopeType = 'default' | 'product' | 'product_category' | 'tax' | 'party' | 'bank_account' | 'payment_method' | 'warehouse' | 'branch';
export const accountMapping = s.table('account_mapping', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), role: text('role').notNull(), scopeType: text('scope_type').$type<ScopeType>().notNull(),
  scopeId: text('scope_id').notNull().default(''), accountId: uuid('account_id').notNull(), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
});

export const postingRule = s.table('posting_rule', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), eventType: text('event_type').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  description: text('description'), definition: jsonb('definition').$type<RuleDefinition>().notNull(), isActive: boolean('is_active').notNull().default(true),
  isCustom: boolean('is_custom').notNull().default(false), sortOrder: integer('sort_order').notNull().default(0), updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});

export type EntryKind = 'auto' | 'manual' | 'reversal' | 'closing' | 'opening';
export const journalEntry = s.table('journal_entry', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), entryDate: d('entry_date').notNull(), periodId: uuid('period_id'),
  kind: text('kind').$type<EntryKind>().notNull().default('auto'), status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'),
  description: text('description').notNull(), reference: text('reference'), currency: char('currency', { length: 3 }).notNull(), exchangeRate: num('exchange_rate').notNull().default('1'),
  totalDebit: num('total_debit').notNull().default('0'), totalCredit: num('total_credit').notNull().default('0'), branchId: uuid('branch_id'), partyId: uuid('party_id'),
  sourceEntity: text('source_entity'), sourceId: uuid('source_id'), sourceNumber: text('source_number'), sourceEventId: uuid('source_event_id'), sourceEventType: text('source_event_type'),
  postingRuleId: uuid('posting_rule_id'), reversalOf: uuid('reversal_of'), reversedBy: uuid('reversed_by'), postedAt: ts('posted_at'), postedBy: uuid('posted_by'),
  voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});

export const journalLine = s.table('journal_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), entryId: uuid('entry_id').notNull(), lineNo: integer('line_no').notNull(), accountId: uuid('account_id').notNull(),
  description: text('description'), debit: num('debit').notNull().default('0'), credit: num('credit').notNull().default('0'), amountCurrency: num('amount_currency'),
  currency: char('currency', { length: 3 }), partyId: uuid('party_id'), costCenterId: uuid('cost_center_id'), role: text('role'), entryDate: d('entry_date').notNull(),
  posted: boolean('posted').notNull().default(false),
});
