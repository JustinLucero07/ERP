import { Injectable } from '@nestjs/common';
import type { InventoryPort, PostMovesInput } from '../contracts/index.js';
import { CatalogService } from './catalog.service.js';
import { StockEngine } from './stock-engine.service.js';

/** Implementation of the public InventoryPort used by purchasing, sales, manufacturing… */
@Injectable()
export class InventoryPortService implements InventoryPort {
  constructor(private readonly engine: StockEngine, private readonly catalog: CatalogService) {}
  postMoves(input: PostMovesInput) { return this.engine.postMoves(input); }
  reverseSource(sourceEntity: string, sourceId: string, date: string, reason: PostMovesInput['reason']) { return this.engine.reverseSource(sourceEntity, sourceId, date, reason); }
  getProducts(ids: string[]) { return this.catalog.productInfo(ids); }
  toBaseQty(productId: string, uomId: string, qty: string) { return this.catalog.toBaseQty(productId, uomId, qty); }
}
