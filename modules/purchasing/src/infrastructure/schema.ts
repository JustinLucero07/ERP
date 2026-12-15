import { date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const pur = pgSchema('purchasing');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const num = (n: string) => numeric(n);
const tracking = {
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
};
const posting = { postedAt: ts('posted_at'), postedBy: uuid('posted_by'), voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason') };

export const supplierProfile = pur.table('supplier_profile', {
  partyId: uuid('party_id').primaryKey(), companyId: uuid('company_id').notNull(), paymentTermsDays: integer('payment_terms_days').notNull().default(0),
  currency: text('currency'), notes: text('notes'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
});

export type RequestStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'ordered' | 'cancelled';
export const request = pur.table('purchase_request', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: d('doc_date').notNull(),
  branchId: uuid('branch_id').notNull(), requestedBy: uuid('requested_by'), neededBy: d('needed_by'),
  status: text('status').$type<RequestStatus>().notNull().default('draft'), notes: text('notes'),
  decidedBy: uuid('decided_by'), decidedAt: ts('decided_at'), decisionComment: text('decision_comment'),
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}), ...tracking,
});
export const requestLine = pur.table('purchase_request_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), requestId: uuid('request_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id').notNull(), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(), notes: text('notes'),
});

export type OrderStatus = 'draft' | 'approved' | 'partially_received' | 'received' | 'closed' | 'cancelled';
export const order = pur.table('purchase_order', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: d('doc_date').notNull(),
  supplierId: uuid('supplier_id').notNull(), branchId: uuid('branch_id').notNull(), warehouseId: uuid('warehouse_id').notNull(),
  requestId: uuid('request_id'), expectedDate: d('expected_date'), currency: text('currency').notNull(), exchangeRate: num('exchange_rate').notNull(),
  paymentTermsDays: integer('payment_terms_days').notNull().default(0), status: text('status').$type<OrderStatus>().notNull().default('draft'),
  subtotal: num('subtotal').notNull(), discount: num('discount').notNull(), taxTotal: num('tax_total').notNull(), total: num('total').notNull(),
  notes: text('notes'), approvedAt: ts('approved_at'), approvedBy: uuid('approved_by'), cancelledAt: ts('cancelled_at'), cancelledBy: uuid('cancelled_by'),
  cancelReason: text('cancel_reason'), custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}), ...tracking,
});
export const orderLine = pur.table('purchase_order_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), orderId: uuid('order_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id').notNull(), description: text('description'), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(),
  unitPrice: num('unit_price').notNull(), discountPct: num('discount_pct').notNull(), taxId: uuid('tax_id'),
  subtotal: num('subtotal').notNull(), taxAmount: num('tax_amount').notNull(), total: num('total').notNull(),
  qtyReceived: num('qty_received').notNull().default('0'), qtyInvoiced: num('qty_invoiced').notNull().default('0'),
});

export const receipt = pur.table('goods_receipt', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: d('doc_date').notNull(),
  supplierId: uuid('supplier_id').notNull(), warehouseId: uuid('warehouse_id').notNull(), orderId: uuid('order_id'), supplierDoc: text('supplier_doc'),
  status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'), notes: text('notes'), ...posting, ...tracking,
});
export const receiptLine = pur.table('goods_receipt_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), receiptId: uuid('receipt_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  orderLineId: uuid('order_line_id'), productId: uuid('product_id').notNull(), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(),
  unitCost: num('unit_cost').notNull(), lotCode: text('lot_code'), lotExpiry: d('lot_expiry'), serials: text('serials').array(),
  qtyInvoiced: num('qty_invoiced').notNull().default('0'),
});

export const invoice = pur.table('supplier_invoice', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), supplierId: uuid('supplier_id').notNull(),
  branchId: uuid('branch_id').notNull(), supplierNumber: text('supplier_number').notNull(), authorization: text('auth_number'),
  docDate: d('doc_date').notNull(), dueDate: d('due_date').notNull(), currency: text('currency').notNull(), exchangeRate: num('exchange_rate').notNull(),
  orderId: uuid('order_id'), subtotal: num('subtotal').notNull(), discount: num('discount').notNull(), taxTotal: num('tax_total').notNull(), total: num('total').notNull(),
  paidAmount: num('paid_amount').notNull(), balance: num('balance').notNull(), paymentStatus: text('payment_status').$type<'open' | 'partial' | 'paid'>().notNull(),
  docKind: text('doc_kind').$type<'invoice' | 'purchase_settlement'>().notNull().default('invoice'),
  withholdingNumber: text('withholding_number'), withholdingTotal: num('withholding_total').notNull().default('0'),
  status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'), notes: text('notes'),
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}), ...posting, ...tracking,
});
export const invoiceLine = pur.table('supplier_invoice_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), invoiceId: uuid('invoice_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id'), description: text('description').notNull(), uomId: uuid('uom_id'), qty: num('qty').notNull(), unitPrice: num('unit_price').notNull(),
  discountPct: num('discount_pct').notNull(), taxId: uuid('tax_id'), subtotal: num('subtotal').notNull(), taxAmount: num('tax_amount').notNull(), total: num('total').notNull(),
  receiptLineId: uuid('receipt_line_id'), orderLineId: uuid('order_line_id'), supplierCode: text('supplier_code'),
});
export const supplierItemMap = pur.table('supplier_item_map', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), supplierId: uuid('supplier_id').notNull(), supplierCode: text('supplier_code').notNull(),
  productId: uuid('product_id').notNull(), updatedAt: ts('updated_at').notNull().defaultNow(),
});
export const invoiceTax = pur.table('supplier_invoice_tax', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), invoiceId: uuid('invoice_id').notNull(), taxId: uuid('tax_id').notNull(),
  code: text('code').notNull(), rate: num('rate').notNull(), base: num('base').notNull(), amount: num('amount').notNull(),
});

export const payment = pur.table('supplier_payment', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), supplierId: uuid('supplier_id').notNull(),
  docDate: d('doc_date').notNull(), method: text('method').$type<'cash' | 'transfer' | 'check' | 'card' | 'other'>().notNull(), reference: text('reference'),
  currency: text('currency').notNull(), amount: num('amount').notNull(), allocated: num('allocated').notNull(), unallocated: num('unallocated').notNull(), bankAccountId: uuid('bank_account_id'),
  status: text('status').$type<'posted' | 'voided'>().notNull().default('posted'), notes: text('notes'), ...posting, ...tracking,
});
export const allocation = pur.table('payment_allocation', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), paymentId: uuid('payment_id').notNull(), invoiceId: uuid('invoice_id').notNull(),
  amount: num('amount').notNull(), allocatedAt: d('allocated_at').notNull(), voidedAt: ts('voided_at'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});

export const invoiceWithholding = pur.table('supplier_invoice_withholding', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), invoiceId: uuid('invoice_id').notNull(), taxId: uuid('tax_id').notNull(),
  code: text('code').notNull(), kind: text('kind').notNull(), rate: num('rate').notNull(), base: num('base').notNull(), amount: num('amount').notNull(),
});
