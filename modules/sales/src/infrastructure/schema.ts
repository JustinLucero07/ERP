import { boolean, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('sales');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);
const tracking = {
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
};
const posting = { postedAt: ts('posted_at'), postedBy: uuid('posted_by'), voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason') };
const totals = { subtotal: num('subtotal').notNull(), taxTotal: num('tax_total').notNull(), total: num('total').notNull() };

export const priceList = s.table('price_list', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), currency: text('currency').notNull(),
  isDefault: boolean('is_default').notNull().default(false), isActive: boolean('is_active').notNull().default(true), validFrom: d('valid_from'), validTo: d('valid_to'),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});
export const priceListItem = s.table('price_list_item', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), priceListId: uuid('price_list_id').notNull(), productId: uuid('product_id').notNull(),
  uomId: uuid('uom_id').notNull(), minQty: num('min_qty').notNull(), price: num('price').notNull(),
});
export const customerProfile = s.table('customer_profile', {
  partyId: uuid('party_id').primaryKey(), companyId: uuid('company_id').notNull(), paymentTermsDays: integer('payment_terms_days').notNull().default(0),
  creditLimit: num('credit_limit'), priceListId: uuid('price_list_id'), notes: text('notes'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
});

export type OrderStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'converted' | 'confirmed' | 'partially_delivered' | 'delivered' | 'invoiced' | 'closed' | 'cancelled';
export const order = s.table('sales_order', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), docKind: text('doc_kind').$type<'quotation' | 'order'>().notNull(), number: text('number'),
  docDate: d('doc_date').notNull(), validUntil: d('valid_until'), customerId: uuid('customer_id').notNull(), branchId: uuid('branch_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(), quotationId: uuid('quotation_id'), priceListId: uuid('price_list_id'), currency: text('currency').notNull(),
  exchangeRate: num('exchange_rate').notNull(), paymentTermsDays: integer('payment_terms_days').notNull().default(0),
  status: text('status').$type<OrderStatus>().notNull().default('draft'), ...totals, discount: num('discount').notNull(), notes: text('notes'),
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}), ...tracking,
});
export const orderLine = s.table('sales_order_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), orderId: uuid('order_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id').notNull(), description: text('description'), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(), unitPrice: num('unit_price').notNull(),
  discountPct: num('discount_pct').notNull(), taxIds: uuid('tax_ids').array().notNull(), subtotal: num('subtotal').notNull(), taxAmount: num('tax_amount').notNull(),
  total: num('total').notNull(), qtyDelivered: num('qty_delivered').notNull().default('0'), qtyInvoiced: num('qty_invoiced').notNull().default('0'),
});

export const delivery = s.table('delivery', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: d('doc_date').notNull(), customerId: uuid('customer_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(), orderId: uuid('order_id'), shipTo: text('ship_to'), carrierName: text('carrier_name'),
  carrierIdNumber: text('carrier_id_number'), vehiclePlate: text('vehicle_plate'), status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'),
  notes: text('notes'), ...posting, ...tracking,
});
export const deliveryLine = s.table('delivery_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), deliveryId: uuid('delivery_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  orderLineId: uuid('order_line_id'), productId: uuid('product_id').notNull(), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(),
  lotCode: text('lot_code'), serials: text('serials').array(), costAmount: num('cost_amount'), qtyInvoiced: num('qty_invoiced').notNull().default('0'),
});

export type PaymentMethod = 'cash' | 'transfer' | 'check' | 'card' | 'credit' | 'other';
export const invoice = s.table('invoice', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), branchId: uuid('branch_id').notNull(), warehouseId: uuid('warehouse_id'),
  docDate: d('doc_date').notNull(), dueDate: d('due_date').notNull(), customerId: uuid('customer_id').notNull(), orderId: uuid('order_id'), currency: text('currency').notNull(),
  exchangeRate: num('exchange_rate').notNull(), paymentTermsDays: integer('payment_terms_days').notNull().default(0),
  paymentMethod: text('payment_method').$type<PaymentMethod>().notNull().default('cash'), ...totals, discount: num('discount').notNull(),
  creditedAmount: num('credited_amount').notNull().default('0'), debitedAmount: num('debited_amount').notNull().default('0'), paidAmount: num('paid_amount').notNull().default('0'), balance: num('balance').notNull().default('0'),
  paymentStatus: text('payment_status').$type<'open' | 'partial' | 'paid'>().notNull().default('open'), costTotal: num('cost_total'),
  status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'), notes: text('notes'),
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}), ...posting, ...tracking,
});
export const invoiceLine = s.table('invoice_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), invoiceId: uuid('invoice_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id'), code: text('code'), description: text('description').notNull(), uomId: uuid('uom_id'), qty: num('qty').notNull(), unitPrice: num('unit_price').notNull(),
  discountPct: num('discount_pct').notNull(), discount: num('discount').notNull(), taxIds: uuid('tax_ids').array().notNull(), subtotal: num('subtotal').notNull(),
  taxAmount: num('tax_amount').notNull(), total: num('total').notNull(), orderLineId: uuid('order_line_id'), deliveryLineId: uuid('delivery_line_id'),
  costAmount: num('cost_amount'), qtyCredited: num('qty_credited').notNull().default('0'),
});
export const invoiceTax = s.table('invoice_tax', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), invoiceId: uuid('invoice_id').notNull(), lineId: uuid('line_id'), taxId: uuid('tax_id').notNull(),
  code: text('code').notNull(), rate: num('rate').notNull(), base: num('base').notNull(), amount: num('amount').notNull(),
});

export const debitNote = s.table('debit_note', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), branchId: uuid('branch_id').notNull(), invoiceId: uuid('invoice_id').notNull(),
  customerId: uuid('customer_id').notNull(), docDate: d('doc_date').notNull(), reason: text('reason').notNull(), currency: text('currency').notNull(), ...totals,
  status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'), ...posting, ...tracking,
});
export const debitNoteLine = s.table('debit_note_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), debitNoteId: uuid('debit_note_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  description: text('description').notNull(), amount: num('amount').notNull(), taxIds: uuid('tax_ids').array().notNull(), subtotal: num('subtotal').notNull(),
  taxAmount: num('tax_amount').notNull(), total: num('total').notNull(),
});
export const debitNoteTax = s.table('debit_note_tax', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), debitNoteId: uuid('debit_note_id').notNull(), lineId: uuid('line_id'), taxId: uuid('tax_id').notNull(),
  code: text('code').notNull(), rate: num('rate').notNull(), base: num('base').notNull(), amount: num('amount').notNull(),
});
export const creditNote = s.table('credit_note', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), branchId: uuid('branch_id').notNull(), invoiceId: uuid('invoice_id').notNull(),
  customerId: uuid('customer_id').notNull(), docDate: d('doc_date').notNull(), reason: text('reason').notNull(), returnStock: boolean('return_stock').notNull().default(false),
  warehouseId: uuid('warehouse_id'), currency: text('currency').notNull(), ...totals, applied: num('applied').notNull().default('0'), unapplied: num('unapplied').notNull().default('0'),
  status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'), ...posting, ...tracking,
});
export const creditNoteLine = s.table('credit_note_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), creditNoteId: uuid('credit_note_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  invoiceLineId: uuid('invoice_line_id'), productId: uuid('product_id'), code: text('code'), description: text('description').notNull(), uomId: uuid('uom_id'),
  qty: num('qty').notNull(), unitPrice: num('unit_price').notNull(), discountPct: num('discount_pct').notNull(), discount: num('discount').notNull(),
  taxIds: uuid('tax_ids').array().notNull(), subtotal: num('subtotal').notNull(), taxAmount: num('tax_amount').notNull(), total: num('total').notNull(),
});
export const creditNoteTax = s.table('credit_note_tax', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), creditNoteId: uuid('credit_note_id').notNull(), lineId: uuid('line_id'), taxId: uuid('tax_id').notNull(),
  code: text('code').notNull(), rate: num('rate').notNull(), base: num('base').notNull(), amount: num('amount').notNull(),
});

export const collection = s.table('collection', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), customerId: uuid('customer_id').notNull(), docDate: d('doc_date').notNull(),
  method: text('method').$type<'cash' | 'transfer' | 'check' | 'card' | 'withholding' | 'other'>().notNull(), reference: text('reference'), currency: text('currency').notNull(),
  amount: num('amount').notNull(), allocated: num('allocated').notNull(), unallocated: num('unallocated').notNull(), bankAccountId: uuid('bank_account_id'),
  status: text('status').$type<'posted' | 'voided'>().notNull().default('posted'), notes: text('notes'), ...posting, ...tracking,
});
export const collectionAllocation = s.table('collection_allocation', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), collectionId: uuid('collection_id').notNull(), invoiceId: uuid('invoice_id').notNull(),
  amount: num('amount').notNull(), allocatedAt: d('allocated_at').notNull(), voidedAt: ts('voided_at'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});
