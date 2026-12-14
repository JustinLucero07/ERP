import { sql } from 'drizzle-orm';
import { boolean, date, integer, jsonb, numeric, pgSchema, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const inv = pgSchema('inventory');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const num = (n: string) => numeric(n);
const doc = {
  status: text('status').$type<'draft' | 'posted' | 'voided'>().notNull().default('draft'),
  postedAt: ts('posted_at'), postedBy: uuid('posted_by'), voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
};

export const uom = inv.table('uom', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  decimals: smallint('decimals').notNull().default(2), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});

export const category = inv.table('product_category', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  parentId: uuid('parent_id'), createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'), version: integer('version').notNull().default(1),
});

export type ProductType = 'stockable' | 'consumable' | 'service' | 'kit';
export const product = inv.table('product', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(),
  description: text('description'), type: text('type').$type<ProductType>().notNull(), categoryId: uuid('category_id'),
  baseUomId: uuid('base_uom_id').notNull(), tracking: text('tracking').$type<'none' | 'lot' | 'serial'>().notNull().default('none'),
  trackExpiry: boolean('track_expiry').notNull().default(false), barcode: text('barcode'),
  purchaseTaxId: uuid('purchase_tax_id'), saleTaxId: uuid('sale_tax_id'), lastPurchaseCost: num('last_purchase_cost'), salePrice: num('sale_price'),
  variantOf: uuid('variant_of'), attributes: jsonb('attributes').$type<Record<string, string>>().notNull().default({}),
  isActive: boolean('is_active').notNull().default(true), custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'), deletedAt: ts('deleted_at'), deletedBy: uuid('deleted_by'), version: integer('version').notNull().default(1),
});

export const productUom = inv.table('product_uom', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), uomId: uuid('uom_id').notNull(),
  factor: num('factor').notNull(), isPurchaseDefault: boolean('is_purchase_default').notNull().default(false),
});

export const kitComponent = inv.table('kit_component', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), kitId: uuid('kit_id').notNull(), componentId: uuid('component_id').notNull(), qty: num('qty').notNull(),
});

export const productWarehouse = inv.table('product_warehouse', {
  companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), warehouseId: uuid('warehouse_id').notNull(),
  minQty: num('min_qty'), maxQty: num('max_qty'), belowMin: boolean('below_min').notNull().default(false),
});

export const location = inv.table('location', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), warehouseId: uuid('warehouse_id').notNull(), code: text('code').notNull(),
  name: text('name').notNull(), isActive: boolean('is_active').notNull().default(true),
});

export const lot = inv.table('lot', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), code: text('code').notNull(),
  expiryDate: date('expiry_date', { mode: 'string' }), isSerial: boolean('is_serial').notNull().default(false), createdAt: ts('created_at').notNull().defaultNow(),
});

export const valuation = inv.table('product_valuation', {
  productId: uuid('product_id').primaryKey(), companyId: uuid('company_id').notNull(), method: text('method').$type<'average' | 'fifo'>().notNull(),
  qty: num('qty').notNull(), value: num('value').notNull(), avgCost: num('avg_cost').notNull(), lastMoveDate: date('last_move_date', { mode: 'string' }),
});

export const stockMove = inv.table('stock_move', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), moveDate: date('move_date', { mode: 'string' }).notNull(),
  productId: uuid('product_id').notNull(), warehouseId: uuid('warehouse_id').notNull(), locationId: uuid('location_id'), lotId: uuid('lot_id'),
  qty: num('qty').notNull(), unitCost: num('unit_cost').notNull(), totalCost: num('total_cost').notNull(),
  affectsValuation: boolean('affects_valuation').notNull().default(true),
  valuationQtyAfter: num('valuation_qty_after').notNull(), valuationValueAfter: num('valuation_value_after').notNull(),
  reason: text('reason').notNull(), sourceEntity: text('source_entity').notNull(), sourceId: uuid('source_id').notNull(),
  sourceNumber: text('source_number'), sourceLineId: uuid('source_line_id'), reversalOf: uuid('reversal_of'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});

export const costLayer = inv.table('cost_layer', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), moveId: uuid('move_id').notNull(),
  layerDate: date('layer_date', { mode: 'string' }).notNull(), qtyIn: num('qty_in').notNull(), qtyRemaining: num('qty_remaining').notNull(), unitCost: num('unit_cost').notNull(),
});

export const stockBalance = inv.table('stock_balance', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), warehouseId: uuid('warehouse_id').notNull(),
  locationId: uuid('location_id'), lotId: uuid('lot_id'), qty: num('qty').notNull(), reservedQty: num('reserved_qty').notNull(), updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const adjustment = inv.table('adjustment', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: date('doc_date', { mode: 'string' }).notNull(),
  warehouseId: uuid('warehouse_id').notNull(), reason: text('reason').notNull(), notes: text('notes'),
  sourceEntity: text('source_entity'), sourceId: uuid('source_id'), custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}), ...doc,
});
export const adjustmentLine = inv.table('adjustment_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), adjustmentId: uuid('adjustment_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id').notNull(), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(), unitCost: num('unit_cost'),
  lotCode: text('lot_code'), lotExpiry: date('lot_expiry', { mode: 'string' }), serials: text('serials').array(), locationId: uuid('location_id'), notes: text('notes'),
});

export const transfer = inv.table('transfer', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: date('doc_date', { mode: 'string' }).notNull(),
  fromWarehouseId: uuid('from_warehouse_id').notNull(), toWarehouseId: uuid('to_warehouse_id').notNull(), notes: text('notes'), ...doc,
});
export const transferLine = inv.table('transfer_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), transferId: uuid('transfer_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  productId: uuid('product_id').notNull(), uomId: uuid('uom_id').notNull(), qty: num('qty').notNull(), lotCode: text('lot_code'),
});

export const stockCount = inv.table('stock_count', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), docDate: date('doc_date', { mode: 'string' }).notNull(),
  warehouseId: uuid('warehouse_id').notNull(), notes: text('notes'), adjustmentId: uuid('adjustment_id'), ...doc,
});
export const stockCountLine = inv.table('stock_count_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), countId: uuid('count_id').notNull(), productId: uuid('product_id').notNull(),
  lotId: uuid('lot_id'), expectedQty: num('expected_qty').notNull(), countedQty: num('counted_qty'),
});

export const zero = sql`0`;

export const reservation = inv.table('reservation', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), productId: uuid('product_id').notNull(), warehouseId: uuid('warehouse_id').notNull(),
  qty: num('qty').notNull(), sourceEntity: text('source_entity').notNull(), sourceId: uuid('source_id').notNull(), sourceLineId: uuid('source_line_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
