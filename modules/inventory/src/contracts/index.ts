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
  /** finer reason of the source document (e.g. adjustment `opening`), forwarded to accounting */
  detail?: string | null;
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

/** An original (not reversed) move of a source document, with its lot — used to return goods exactly as they left. */
export interface SourceMove extends PostedMove {
  lotCode: string | null;
  lotExpiry: string | null;
  isSerial: boolean;
}

/** qty on hand; reserved by confirmed orders; available = qty − reserved */
export interface StockLevel { productId: string; warehouseId: string; qty: string; reserved: string; available: string }
export interface ReservationLine { productId: string; warehouseId: string; qty: string; sourceLineId?: string | null }
export interface LotMove {
  moveId: string; date: string; productId: string; warehouseId: string; lotCode: string; qty: string; unitCost: string; reason: string;
  sourceEntity: string; sourceId: string; sourceNumber: string | null; reversed: boolean;
}

export interface ProductInfo {
  id: string;
  code: string;
  name: string;
  type: 'stockable' | 'consumable' | 'service' | 'kit';
  categoryId: string | null;
  baseUomId: string;
  baseUomCode: string;
  tracking: 'none' | 'lot' | 'serial';
  trackExpiry: boolean;
  purchaseTaxId: string | null;
  saleTaxId: string | null;
  lastPurchaseCost: string | null;
  /** custom fields (e.g. a localization's product codes) */
  custom: Record<string, unknown>;
  uoms: Array<{ uomId: string; code: string; factor: string; isPurchaseDefault: boolean }>;
}

/** Command + query interface other modules use (resolved with PortRegistryService). */
export interface InventoryPort {
  /** Posts stock moves in the caller's transaction (valuation, lots, balances, kardex). */
  postMoves(input: PostMovesInput): Promise<PostedMove[]>;
  /** Posts the inverse of every move of a source document (same unit costs). */
  reverseSource(sourceEntity: string, sourceId: string, date: string, reason: PostMovesInput['reason'], detail?: string | null): Promise<PostedMove[]>;
  /** Moves of a source document that were not reversed (quantities in base unit, cost per base unit). */
  sourceMoves(sourceEntity: string, sourceId: string): Promise<SourceMove[]>;
  getProducts(ids: string[]): Promise<ProductInfo[]>;
  /** On-hand quantity (base unit) per product and warehouse. */
  stockOf(productIds: string[], warehouseId?: string | null): Promise<StockLevel[]>;
  /**
   * Replaces the whole reservation of a source document (base-unit quantities; an empty list releases it). Idempotent:
   * the source recalculates what it still needs after every delivery, invoice or cancellation.
   */
  setReservations(sourceEntity: string, sourceId: string, lines: ReservationLine[]): Promise<void>;
  /** Every move of a lot (traceability: where it came from, where it went). */
  lotMoves(productId: string, lotCode: string): Promise<LotMove[]>;
  /** Converts a quantity of `uomId` to the product's base unit. */
  toBaseQty(productId: string, uomId: string, qty: string): Promise<string>;
  /** Products by code (case-insensitive), for imports and integrations. */
  productsByCode(codes: string[]): Promise<ProductInfo[]>;
  /** Returns the product with that code, creating it when missing (example data, imports). Unit and taxes by code. */
  ensureProduct(input: EnsureProductInput): Promise<ProductInfo>;
}
export interface EnsureProductInput {
  code: string; name: string; type: 'stockable' | 'consumable' | 'service'; uomCode: string; salePrice?: string | null; saleTaxCode?: string | null; purchaseTaxCode?: string | null;
  tracking?: 'none' | 'lot' | 'serial'; trackExpiry?: boolean; barcode?: string | null;
}

export const InventoryPortToken = definePort<InventoryPort>('inventory.InventoryPort');

export const StockMovementPosted = defineEvent({
  type: 'inventory.movement.posted',
  aggregateType: 'inventory.source',
  schema: z.object({
    sourceEntity: z.string(), sourceId: z.uuid(), sourceNumber: z.string().nullable(), date: z.string(), reason: z.string(), detail: z.string().nullable().optional(),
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
