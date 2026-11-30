import { boolean, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('field_services');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);

export const technician = s.table('technician', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), partyId: uuid('party_id').notNull(), code: text('code').notNull(), userId: uuid('user_id'),
  hourlyCost: num('hourly_cost').notNull().default('0'), skills: text('skills').array().notNull().default([]), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});
export const crew = s.table('crew', { id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), isActive: boolean('is_active').notNull().default(true) });
export const crewMember = s.table('crew_member', { companyId: uuid('company_id').notNull(), crewId: uuid('crew_id').notNull(), technicianId: uuid('technician_id').notNull() });
export interface ChecklistItem { key: string; label: string; required: boolean }
export const checklistTemplate = s.table('checklist_template', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  items: jsonb('items').$type<ChecklistItem[]>().notNull().default([]), isActive: boolean('is_active').notNull().default(true),
});
export type ContractStatus = 'draft' | 'active' | 'suspended' | 'ended';
export const contract = s.table('contract', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), customerId: uuid('customer_id').notNull(), siteName: text('site_name').notNull(),
  siteAddress: text('site_address'), serviceProductId: uuid('service_product_id').notNull(), description: text('description'),
  frequencyUnit: text('frequency_unit').$type<'day' | 'week' | 'month'>().notNull(), frequencyEvery: integer('frequency_every').notNull().default(1),
  visitMinutes: integer('visit_minutes').notNull().default(60), preferredTime: text('preferred_time').notNull().default('08:00'), startDate: d('start_date').notNull(), endDate: d('end_date'),
  amount: num('amount').notNull(), billingEveryMonths: integer('billing_every_months').notNull().default(1), nextBillingDate: d('next_billing_date').notNull(), scheduledUntil: d('scheduled_until'),
  defaultCrewId: uuid('default_crew_id'), checklistTemplateId: uuid('checklist_template_id'), warehouseId: uuid('warehouse_id'), status: text('status').$type<ContractStatus>().notNull().default('draft'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});
export const contractArea = s.table('contract_area', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), contractId: uuid('contract_id').notNull(), name: text('name').notNull(), size: num('size'), unit: text('unit'), notes: text('notes'),
});
export interface CheckState extends ChecklistItem { done: boolean; notes?: string | null }
export type WorkOrderStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export const workOrder = s.table('work_order', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), contractId: uuid('contract_id'), customerId: uuid('customer_id').notNull(),
  siteAddress: text('site_address'), description: text('description').notNull(), scheduledStart: ts('scheduled_start').notNull(), scheduledEnd: ts('scheduled_end').notNull(),
  status: text('status').$type<WorkOrderStatus>().notNull().default('scheduled'), checklist: jsonb('checklist').$type<CheckState[]>().notNull().default([]), observations: text('observations'),
  startedAt: ts('started_at'), completedAt: ts('completed_at'), laborHours: num('labor_hours'), signedByName: text('signed_by_name'), signedById: text('signed_by_id'), signature: text('signature'),
  signedAt: ts('signed_at'), warehouseId: uuid('warehouse_id'), suppliesCost: num('supplies_cost').notNull().default('0'), laborCost: num('labor_cost').notNull().default('0'),
  billableAmount: num('billable_amount'), invoiceId: uuid('invoice_id'), cancelReason: text('cancel_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});
export const workOrderTechnician = s.table('work_order_technician', { companyId: uuid('company_id').notNull(), workOrderId: uuid('work_order_id').notNull(), technicianId: uuid('technician_id').notNull() });
export const workOrderSupply = s.table('work_order_supply', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), workOrderId: uuid('work_order_id').notNull(), productId: uuid('product_id').notNull(), qty: num('qty').notNull(), cost: num('cost'),
});
export const contractBilling = s.table('contract_billing', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), contractId: uuid('contract_id').notNull(), periodStart: d('period_start').notNull(), periodEnd: d('period_end').notNull(),
  amount: num('amount').notNull(), invoiceId: uuid('invoice_id').notNull(), invoiceNumber: text('invoice_number'), createdAt: ts('created_at').notNull().defaultNow(),
});
