import { date, integer, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('real_estate');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);
const tracking = { createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1) };

export type PropertyKind = 'building' | 'project' | 'house' | 'apartment' | 'office' | 'store' | 'land' | 'warehouse' | 'parking';
export type PropertyStatus = 'available' | 'reserved' | 'rented' | 'sold' | 'inactive';
export const property = s.table('property', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), kind: text('kind').$type<PropertyKind>().notNull(),
  parentId: uuid('parent_id'), address: text('address'), area: num('area'), bedrooms: integer('bedrooms'), bathrooms: num('bathrooms'), parkingSpots: integer('parking_spots'),
  cadastralCode: text('cadastral_code'), ownerPartyId: uuid('owner_party_id'), status: text('status').$type<PropertyStatus>().notNull().default('available'),
  listPrice: num('list_price'), rentPrice: num('rent_price'), notes: text('notes'), ...tracking,
});
export type LeaseStatus = 'draft' | 'active' | 'ended' | 'terminated';
export const lease = s.table('lease', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), propertyId: uuid('property_id').notNull(), tenantId: uuid('tenant_id').notNull(),
  renewedFromId: uuid('renewed_from_id'),
  startDate: d('start_date').notNull(), endDate: d('end_date').notNull(), rent: num('rent').notNull(), billingProductId: uuid('billing_product_id').notNull(),
  paymentTermsDays: integer('payment_terms_days').notNull().default(5), depositAmount: num('deposit_amount').notNull().default('0'), depositCollectionId: uuid('deposit_collection_id'),
  depositCollectedAt: d('deposit_collected_at'), increasePct: num('increase_pct').notNull().default('0'), increaseEveryMonths: integer('increase_every_months').notNull().default(12),
  lateFeePct: num('late_fee_pct').notNull().default('0'), lateGraceDays: integer('late_grace_days').notNull().default(0), lateFeeProductId: uuid('late_fee_product_id'),
  status: text('status').$type<LeaseStatus>().notNull().default('draft'), terminatedAt: d('terminated_at'), terminationReason: text('termination_reason'), notes: text('notes'), ...tracking,
});
export type SaleStatus = 'draft' | 'active' | 'paid' | 'cancelled';
export const saleContract = s.table('sale_contract', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), propertyId: uuid('property_id').notNull(), buyerId: uuid('buyer_id').notNull(),
  contractDate: d('contract_date').notNull(), price: num('price').notNull(), downPayment: num('down_payment').notNull().default('0'), installments: integer('installments').notNull().default(0),
  annualRate: num('annual_rate').notNull().default('0'), firstDueDate: d('first_due_date'), everyMonths: integer('every_months').notNull().default(1),
  billingProductId: uuid('billing_product_id').notNull(), interestProductId: uuid('interest_product_id'), paymentTermsDays: integer('payment_terms_days').notNull().default(5),
  lateFeePct: num('late_fee_pct').notNull().default('0'), lateGraceDays: integer('late_grace_days').notNull().default(0), lateFeeProductId: uuid('late_fee_product_id'),
  status: text('status').$type<SaleStatus>().notNull().default('draft'), cancelReason: text('cancel_reason'), notes: text('notes'), ...tracking,
});
export const installment = s.table('installment', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), contractKind: text('contract_kind').$type<'lease' | 'sale'>().notNull(), contractId: uuid('contract_id').notNull(),
  seq: integer('seq').notNull(), dueDate: d('due_date').notNull(), periodStart: d('period_start'), periodEnd: d('period_end'), amount: num('amount').notNull(), principal: num('principal').notNull(),
  interest: num('interest').notNull().default('0'), status: text('status').$type<'pending' | 'invoiced' | 'cancelled'>().notNull().default('pending'), invoiceId: uuid('invoice_id'),
  invoiceNumber: text('invoice_number'), lateFeeInvoiceId: uuid('late_fee_invoice_id'), lateFeeAmount: num('late_fee_amount'),
});
export type MaintenanceStatus = 'open' | 'in_progress' | 'done' | 'cancelled';
export const maintenance = s.table('maintenance_request', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), propertyId: uuid('property_id').notNull(), leaseId: uuid('lease_id'),
  title: text('title').notNull(), description: text('description'), priority: text('priority').$type<'low' | 'medium' | 'high' | 'urgent'>().notNull().default('medium'),
  status: text('status').$type<MaintenanceStatus>().notNull().default('open'), supplierPartyId: uuid('supplier_party_id'), reportedDate: d('reported_date').notNull(),
  completedDate: d('completed_date'), cost: num('cost'), chargeTo: text('charge_to').$type<'tenant' | 'owner' | 'company'>().notNull().default('company'),
  invoiceId: uuid('invoice_id'), invoiceNumber: text('invoice_number'), ...tracking,
});
