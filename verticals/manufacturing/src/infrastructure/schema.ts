import { boolean, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('manufacturing');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);

export const bom = s.table('bom', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  version: integer('version').notNull().default(1), baseQty: num('base_qty').notNull(), expectedYieldPct: num('expected_yield_pct').notNull().default('100'),
  laborCost: num('labor_cost').notNull().default('0'), overheadPct: num('overhead_pct').notNull().default('0'), overheadPerUnit: num('overhead_per_unit').notNull().default('0'),
  shelfLifeDays: integer('shelf_life_days'), instructions: text('instructions'), isDefault: boolean('is_default').notNull().default(true), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  versionLock: integer('version_lock').notNull().default(1),
});
export const bomLine = s.table('bom_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), bomId: uuid('bom_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  componentId: uuid('component_id').notNull(), kind: text('kind').$type<'material' | 'packaging'>().notNull().default('material'), mode: text('mode').$type<'qty' | 'pct'>().notNull().default('qty'),
  qty: num('qty').notNull(), scrapPct: num('scrap_pct').notNull().default('0'), notes: text('notes'),
});
export const qualitySpec = s.table('quality_spec', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), parameter: text('parameter').notNull(), unit: text('unit'),
  minValue: num('min_value'), maxValue: num('max_value'), target: num('target'), method: text('method'), required: boolean('required').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0), isActive: boolean('is_active').notNull().default(true),
});
export type OrderStatus = 'draft' | 'released' | 'posted' | 'cancelled';
export const productionOrder = s.table('production_order', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), productId: uuid('product_id').notNull(), bomId: uuid('bom_id').notNull(),
  plannedQty: num('planned_qty').notNull(), sourceWarehouseId: uuid('source_warehouse_id').notNull(), outputWarehouseId: uuid('output_warehouse_id').notNull(),
  plannedDate: d('planned_date').notNull(), status: text('status').$type<OrderStatus | 'voided'>().notNull().default('draft'), lotCode: text('lot_code'), lotExpiry: d('lot_expiry'),
  actualQty: num('actual_qty'), materialsCost: num('materials_cost'), laborCost: num('labor_cost'), overheadCost: num('overhead_cost'), totalCost: num('total_cost'), unitCost: num('unit_cost'),
  yieldPct: num('yield_pct'), qcStatus: text('qc_status').$type<'pending' | 'passed' | 'failed' | 'waived'>().notNull().default('pending'), qcWaiverReason: text('qc_waiver_reason'),
  completedDate: d('completed_date'), notes: text('notes'), releasedAt: ts('released_at'), releasedBy: uuid('released_by'), postedAt: ts('posted_at'), postedBy: uuid('posted_by'),
  voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});
export const orderLine = s.table('production_order_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), orderId: uuid('order_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  componentId: uuid('component_id').notNull(), kind: text('kind').notNull(), theoreticalQty: num('theoretical_qty').notNull(), plannedQty: num('planned_qty').notNull(),
  actualQty: num('actual_qty'), cost: num('cost'), lots: jsonb('lots').$type<Array<{ lotCode: string; qty: string; cost: string }>>().notNull().default([]),
});
export const qualityResult = s.table('quality_result', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), orderId: uuid('order_id').notNull(), specId: uuid('spec_id').notNull(), parameter: text('parameter').notNull(),
  value: num('value').notNull(), passed: boolean('passed').notNull(), measuredAt: ts('measured_at').notNull().defaultNow(), measuredBy: uuid('measured_by'),
});
export const registration = s.table('product_registration', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), number: text('number').notNull(), authority: text('authority').notNull(),
  issuedDate: d('issued_date'), expiryDate: d('expiry_date').notNull(), notes: text('notes'), createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(),
});
