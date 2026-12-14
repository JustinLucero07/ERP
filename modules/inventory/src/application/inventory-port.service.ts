import { Injectable } from '@nestjs/common';
import { FinanceService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import type { EnsureProductInput, InventoryPort, PostMovesInput } from '../contracts/index.js';
import { CatalogService } from './catalog.service.js';
import { StockEngine } from './stock-engine.service.js';

/** Implementation of the public InventoryPort used by purchasing, sales, manufacturing… */
@Injectable()
export class InventoryPortService implements InventoryPort {
  constructor(private readonly engine: StockEngine, private readonly catalog: CatalogService, private readonly finance: FinanceService) {}
  postMoves(input: PostMovesInput) { return this.engine.postMoves(input); }
  reverseSource(sourceEntity: string, sourceId: string, date: string, reason: PostMovesInput['reason'], detail?: string | null) { return this.engine.reverseSource(sourceEntity, sourceId, date, reason, detail); }
  sourceMoves(sourceEntity: string, sourceId: string) { return this.engine.sourceMoves(sourceEntity, sourceId); }
  stockOf(productIds: string[], warehouseId?: string | null) { return this.engine.stockOf(productIds, warehouseId); }
  setReservations(sourceEntity: string, sourceId: string, lines: Array<{ productId: string; warehouseId: string; qty: string; sourceLineId?: string | null }>) {
    return this.engine.setReservations(sourceEntity, sourceId, lines);
  }
  lotMoves(productId: string, lotCode: string) { return this.engine.lotMoves(productId, lotCode); }
  getProducts(ids: string[]) { return this.catalog.productInfo(ids); }
  toBaseQty(productId: string, uomId: string, qty: string) { return this.catalog.toBaseQty(productId, uomId, qty); }
  async productsByCode(codes: string[]) {
    if (!codes.length) return [];
    const ids = await this.catalog.idsByCode(codes);
    return this.catalog.productInfo(ids);
  }
  async ensureProduct(input: EnsureProductInput) {
    const [found] = await this.productsByCode([input.code]);
    if (found) return found;
    const uom = (await this.catalog.listUoms()).find((u) => u.code.toLowerCase() === input.uomCode.toLowerCase());
    if (!uom) throw new DomainError('VALIDATION', `Unidad desconocida: ${input.uomCode}`, 'validation');
    const taxes = await this.finance.listTaxes({ kind: 'vat' });
    const tax = (code?: string | null) => (code ? taxes.find((t) => t.code === code)?.id ?? null : null);
    const p = await this.catalog.createProduct({ code: input.code, name: input.name, type: input.type, baseUomId: uom.id, salePrice: input.salePrice ?? null,
      saleTaxId: tax(input.saleTaxCode), purchaseTaxId: tax(input.purchaseTaxCode), tracking: input.tracking ?? 'none', trackExpiry: input.trackExpiry ?? false, barcode: input.barcode ?? null });
    return (await this.catalog.productInfo([p.id]))[0]!;
  }
}
