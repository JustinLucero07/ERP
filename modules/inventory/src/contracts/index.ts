import { z } from 'zod';
import { definePort, defineEvent } from '@erp/module-sdk';

/** Public API of the inventory module. Other modules import ONLY this file. */

export interface StockMoveRequest {
  productId: string;
  warehouseId: string;
  /** quantity in `uomId` (or base unit if omitted); positive = in, negative = out */
  qty: string;
  uomId?: string;
  /** cost per `uomId` unit; required for incoming moves (receipts), ignored for outgoing ones */
  unitCost?: string;
  locationId?: string | null;
  lotCode?: string | null;
  lotExpiry?: string | null;
  serials?: string[] | null;
  sourceLineId?: string | null;
}

export interface PostMovesInput {
  date: string;
  reason: 'receipt' | 'receipt_void' | 'delivery' | 'delivery_void' | 'production' | 'consumption' | 'adjustment' | 'transfer' | 'count' | 'other';
  sourceEntity: string;
  sourceId: string;
  sourceNumber?: string | null;
  moves: StockMoveRequest[];
}

export interface PostedMove {
  id: string;
  productId: string;
  warehouseId: string;
  lotId: string | null;
  qty: string;
  unitCost: string;
  totalCost: string;
  sourceLineId: string | null;
}

export interface ProductInfo {
  id: string;
  code: string;
  name: string;
  type: 'stockable' | 'consumable' | 'service' | 'kit';
  baseUomId: string;
  baseUomCode: string;
  tracking: 'none' | 'lot' | 'serial';
  trackExpiry: boolean;
  purchaseTaxId: string | null;
  saleTaxId: string | null;
  lastPurchaseCost: string | null;
  uoms: Array<{ uomId: string; code: string; factor: string; isPurchaseDefault: boolean }>;
}

/** Command + query interface other modules use (resolved with PortRegistryService). */
export interface InventoryPort {
  /** Posts stock moves in the caller's transaction (valuation, lots, balances, kardex). */
  postMoves(input: PostMovesInput): Promise<PostedMove[]>;
  /** Posts the inverse of every move of a source document (same unit costs). */
  reverseSource(sourceEntity: string, sourceId: string, date: string, reason: PostMovesInput['reason']): Promise<PostedMove[]>;
  getProducts(ids: string[]): Promise<ProductInfo[]>;
  /** Converts a quantity of `uomId` to the product's base unit. */
  toBaseQty(productId: string, uomId: string, qty: string): Promise<string>;
}

export const InventoryPortToken = definePort<InventoryPort>('inventory.InventoryPort');

export const StockMovementPosted = defineEvent({
  type: 'inventory.movement.posted',
  aggregateType: 'inventory.source',
  schema: z.object({
    sourceEntity: z.string(), sourceId: z.uuid(), sourceNumber: z.string().nullable(), date: z.string(), reason: z.string(),
    moves: z.array(z.object({ moveId: z.uuid(), productId: z.uuid(), warehouseId: z.uuid(), qty: z.string(), unitCost: z.string(), totalCost: z.string(), affectsValuation: z.boolean() })),
    totalCost: z.string(),
  }),
});

export const StockBelowMinimum = defineEvent({
  type: 'inventory.stock.below_minimum',
  aggregateType: 'inventory.product',
  schema: z.object({ productId: z.uuid(), productName: z.string(), warehouseId: z.uuid(), qty: z.string(), minQty: z.string() }),
});

export const INVENTORY_ENTITIES = { product: 'inventory.product', adjustment: 'inventory.adjustment', transfer: 'inventory.transfer', count: 'inventory.stock_count' } as const;
