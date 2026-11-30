import { boolean, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { CommissionDetail, PlanRule } from '../domain/commission.js';

export const s = pgSchema('distribution');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);

export const commissionPlan = s.table('commission_plan', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  basis: text('basis').$type<'invoiced' | 'collected'>().notNull().default('invoiced'), defaultRate: num('default_rate').notNull().default('0'),
  rules: jsonb('rules').$type<PlanRule[]>().notNull().default([]), isActive: boolean('is_active').notNull().default(true),
});
export const seller = s.table('seller', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), partyId: uuid('party_id').notNull(), userId: uuid('user_id'), code: text('code').notNull(),
  commissionPlanId: uuid('commission_plan_id'), warehouseId: uuid('warehouse_id'), cashAccountId: uuid('cash_account_id'), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});
export const terminal = s.table('pos_terminal', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), branchId: uuid('branch_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(), cashAccountId: uuid('cash_account_id').notNull(), cardAccountId: uuid('card_account_id'), transferAccountId: uuid('transfer_account_id'),
  defaultCustomerId: uuid('default_customer_id').notNull(), isActive: boolean('is_active').notNull().default(true),
});
export interface SessionTotals { sales: number; total: string; byMethod: Record<string, string>; change: string }
export const session = s.table('pos_session', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), terminalId: uuid('terminal_id').notNull(), userId: uuid('user_id').notNull(), openedAt: ts('opened_at').notNull().defaultNow(),
  openingAmount: num('opening_amount').notNull().default('0'), closedAt: ts('closed_at'), countedAmount: num('counted_amount'), expectedCash: num('expected_cash'), difference: num('difference'),
  totals: jsonb('totals').$type<Partial<SessionTotals>>().notNull().default({}), status: text('status').$type<'open' | 'closed'>().notNull().default('open'), notes: text('notes'),
});
export interface Payment { method: 'cash' | 'card' | 'transfer' | 'other'; amount: string; reference?: string | null }
export const posSale = s.table('pos_sale', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), sessionId: uuid('session_id').notNull(), invoiceId: uuid('invoice_id').notNull(), invoiceNumber: text('invoice_number'),
  customerId: uuid('customer_id').notNull(), sellerId: uuid('seller_id'), total: num('total').notNull(), payments: jsonb('payments').$type<Payment[]>().notNull(),
  changeAmount: num('change_amount').notNull().default('0'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});
export const route = s.table('route', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), sellerId: uuid('seller_id').notNull(),
  weekdays: integer('weekdays').array().notNull().default([]), warehouseId: uuid('warehouse_id'), isActive: boolean('is_active').notNull().default(true),
});
export const routeCustomer = s.table('route_customer', {
  companyId: uuid('company_id').notNull(), routeId: uuid('route_id').notNull(), customerId: uuid('customer_id').notNull(), seq: integer('seq').notNull(), notes: text('notes'),
});
export type VisitStatus = 'sold' | 'no_sale' | 'collected' | 'closed';
export const visit = s.table('route_visit', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), routeId: uuid('route_id').notNull(), sellerId: uuid('seller_id').notNull(), customerId: uuid('customer_id').notNull(),
  visitDate: d('visit_date').notNull(), status: text('status').$type<VisitStatus>().notNull(), noSaleReason: text('no_sale_reason'), invoiceId: uuid('invoice_id'), invoiceNumber: text('invoice_number'),
  amount: num('amount'), collected: num('collected'), latitude: num('latitude'), longitude: num('longitude'), notes: text('notes'), createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
});
export const attribution = s.table('sale_attribution', {
  invoiceId: uuid('invoice_id').primaryKey(), companyId: uuid('company_id').notNull(), sellerId: uuid('seller_id').notNull(), source: text('source').$type<'pos' | 'route' | 'manual'>().notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});
export const commissionRun = s.table('commission_run', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), periodFrom: d('period_from').notNull(), periodTo: d('period_to').notNull(),
  status: text('status').$type<'draft' | 'approved' | 'voided'>().notNull().default('draft'), total: num('total').notNull().default('0'), approvedAt: ts('approved_at'), approvedBy: uuid('approved_by'),
  voidReason: text('void_reason'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});
export const commissionLine = s.table('commission_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), runId: uuid('run_id').notNull(), sellerId: uuid('seller_id').notNull(), basis: text('basis').notNull(),
  baseAmount: num('base_amount').notNull(), commission: num('commission').notNull(), detail: jsonb('detail').$type<CommissionDetail[]>().notNull().default([]),
});
