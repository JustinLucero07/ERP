import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { coreTables, DbService, EventBus } from '@erp/core';
import { Decimal, dec, DomainError, newId } from '@erp/kernel';
import { type LotMove, type PostedMove, type PostMovesInput, type SourceMove, type StockLevel, StockBelowMinimum, type StockMoveRequest, StockMovementPosted } from '../contracts/index.js';
import { applyIn, applyOutAverage, applyOutFifo, type Layer, type Valuation } from '../domain/costing.js';
import { costLayer, kitComponent, lot, product, productUom, productWarehouse, reservation, stockBalance, stockMove, valuation } from '../infrastructure/schema.js';
import { InventorySettingsService } from './settings.service.js';

type Product = typeof product.$inferSelect;

interface ResolvedMove {
  product: Product;
  warehouseId: string;
  locationId: string | null;
  qty: Decimal; // base unit, signed
  unitCost: Decimal | null; // per base unit
  lotCode: string | null;
  lotExpiry: string | null;
  lotId: string | null;
  sourceLineId: string | null;
}

/**
 * The only writer of the stock ledger. Every inventory-affecting operation of every module ends here:
 * converts units, explodes kits, assigns lots (FEFO), values the move (average/FIFO), updates balances,
 * writes the immutable kardex row and publishes `inventory.movement.posted`. Runs in the caller's transaction.
 */
@Injectable()
export class StockEngine {
  constructor(private readonly db: DbService, private readonly events: EventBus, private readonly settings: InventorySettingsService) {}

  async postMoves(input: PostMovesInput, opts: { internal?: boolean } = {}): Promise<PostedMove[]> {
    const resolved = await this.resolve(input.moves);
    const posted: PostedMove[] = [];
    const settings = await this.settings.get();
    for (const m of resolved) {
      posted.push(...(await this.postOne(input, m, settings.allowNegativeStock, settings.costingMethod, opts.internal ?? false)));
    }
    if (posted.length) await this.publish(input, posted, opts.internal ?? false);
    return posted;
  }

  /** Inverse of every (not yet reversed) move of a source document, at the original unit cost. */
  async reverseSource(sourceEntity: string, sourceId: string, date: string, reason: PostMovesInput['reason'], detail?: string | null): Promise<PostedMove[]> {
    const originals = await this.db.q.select().from(stockMove)
      .where(and(eq(stockMove.sourceEntity, sourceEntity), eq(stockMove.sourceId, sourceId), isNull(stockMove.reversalOf)))
      .orderBy(asc(stockMove.id));
    const already = await this.db.q.select({ id: stockMove.reversalOf }).from(stockMove)
      .where(inArray(stockMove.reversalOf, originals.map((o) => o.id).length ? originals.map((o) => o.id) : ['00000000-0000-0000-0000-000000000000']));
    const done = new Set(already.map((a) => a.id));
    const settings = await this.settings.get();
    const posted: PostedMove[] = [];
    // reverse outgoing moves first so stock is available for reversing incoming ones in the same document
    const pending = originals.filter((o) => !done.has(o.id)).sort((a, b) => Number(dec(a.qty).isPositive()) - Number(dec(b.qty).isPositive()));
    const input: PostMovesInput = { date, reason, sourceEntity, sourceId, detail: detail ?? null, moves: [] };
    for (const o of pending) {
      const [p] = await this.db.q.select().from(product).where(eq(product.id, o.productId));
      const qty = dec(o.qty).negated();
      const m: ResolvedMove = {
        product: p!, warehouseId: o.warehouseId, locationId: o.locationId, qty, unitCost: dec(o.unitCost), lotCode: null, lotExpiry: null,
        lotId: o.lotId, sourceLineId: o.sourceLineId,
      };
      posted.push(...(await this.postOne(input, m, settings.allowNegativeStock, settings.costingMethod, !o.affectsValuation, o.id)));
    }
    if (posted.length) await this.publish(input, posted, false);
    return posted;
  }

  async sourceMoves(sourceEntity: string, sourceId: string): Promise<SourceMove[]> {
    const rows = await this.db.q.select({ m: stockMove, lotCode: lot.code, lotExpiry: lot.expiryDate, isSerial: lot.isSerial }).from(stockMove)
      .leftJoin(lot, eq(lot.id, stockMove.lotId))
      .where(and(eq(stockMove.sourceEntity, sourceEntity), eq(stockMove.sourceId, sourceId), isNull(stockMove.reversalOf))).orderBy(asc(stockMove.id));
    if (!rows.length) return [];
    const reversed = new Set((await this.db.q.select({ id: stockMove.reversalOf }).from(stockMove)
      .where(inArray(stockMove.reversalOf, rows.map((r) => r.m.id)))).map((r) => r.id));
    return rows.filter((r) => !reversed.has(r.m.id)).map((r) => ({
      id: r.m.id, productId: r.m.productId, warehouseId: r.m.warehouseId, lotId: r.m.lotId, qty: r.m.qty, unitCost: r.m.unitCost, totalCost: r.m.totalCost,
      sourceLineId: r.m.sourceLineId, lotCode: r.lotCode ?? null, lotExpiry: r.lotExpiry ?? null, isSerial: r.isSerial ?? false,
    }));
  }

  async stockOf(productIds: string[], warehouseId?: string | null): Promise<StockLevel[]> {
    if (!productIds.length) return [];
    const conds = [eq(stockBalance.companyId, this.db.companyId), inArray(stockBalance.productId, productIds)];
    if (warehouseId) conds.push(eq(stockBalance.warehouseId, warehouseId));
    const rows = await this.db.q.select({ productId: stockBalance.productId, warehouseId: stockBalance.warehouseId, qty: sql<string>`sum(${stockBalance.qty})` })
      .from(stockBalance).where(and(...conds)).groupBy(stockBalance.productId, stockBalance.warehouseId);
    const rconds = [eq(reservation.companyId, this.db.companyId), inArray(reservation.productId, productIds)];
    if (warehouseId) rconds.push(eq(reservation.warehouseId, warehouseId));
    const res = await this.db.q.select({ productId: reservation.productId, warehouseId: reservation.warehouseId, qty: sql<string>`sum(${reservation.qty})` })
      .from(reservation).where(and(...rconds)).groupBy(reservation.productId, reservation.warehouseId);
    const reservedOf = (p: string, w: string) => dec(res.find((x) => x.productId === p && x.warehouseId === w)?.qty ?? 0);
    const out = rows.map((r) => ({ productId: r.productId, warehouseId: r.warehouseId, qty: dec(r.qty).toString(), reserved: reservedOf(r.productId, r.warehouseId).toString(),
      available: dec(r.qty).minus(reservedOf(r.productId, r.warehouseId)).toString() }));
    // reserved without any stock yet (e.g. ordered before receiving)
    for (const x of res) if (!out.some((o) => o.productId === x.productId && o.warehouseId === x.warehouseId)) out.push({ productId: x.productId, warehouseId: x.warehouseId, qty: '0', reserved: dec(x.qty).toString(), available: dec(x.qty).negated().toString() });
    return out;
  }

  async setReservations(sourceEntity: string, sourceId: string, lines: Array<{ productId: string; warehouseId: string; qty: string; sourceLineId?: string | null }>) {
    await this.db.q.delete(reservation).where(and(eq(reservation.companyId, this.db.companyId), eq(reservation.sourceEntity, sourceEntity), eq(reservation.sourceId, sourceId)));
    const keep = lines.filter((l) => dec(l.qty).gt(0));
    if (keep.length) {
      await this.db.q.insert(reservation).values(keep.map((l) => ({ id: newId(), companyId: this.db.companyId, productId: l.productId, warehouseId: l.warehouseId,
        qty: dec(l.qty).toString(), sourceEntity, sourceId, sourceLineId: l.sourceLineId ?? null })));
    }
  }

  async lotMoves(productId: string, lotCode: string): Promise<LotMove[]> {
    const rows = await this.db.q.select({ m: stockMove, code: lot.code }).from(stockMove).innerJoin(lot, eq(lot.id, stockMove.lotId))
      .where(and(eq(stockMove.companyId, this.db.companyId), eq(stockMove.productId, productId), eq(lot.code, lotCode))).orderBy(asc(stockMove.moveDate), asc(stockMove.id));
    const reversed = new Set(rows.map((r) => r.m.reversalOf).filter((x): x is string => Boolean(x)));
    return rows.filter((r) => !r.m.reversalOf).map((r) => ({
      moveId: r.m.id, date: r.m.moveDate, productId: r.m.productId, warehouseId: r.m.warehouseId, lotCode: r.code, qty: r.m.qty, unitCost: r.m.unitCost, reason: r.m.reason,
      sourceEntity: r.m.sourceEntity, sourceId: r.m.sourceId, sourceNumber: r.m.sourceNumber, reversed: reversed.has(r.m.id),
    }));
  }

  // ---------------------------------------------------------------------------------------------

  private async resolve(requests: StockMoveRequest[]): Promise<ResolvedMove[]> {
    const ids = [...new Set(requests.map((r) => r.productId))];
    if (!ids.length) return [];
    const products = await this.db.q.select().from(product).where(and(inArray(product.id, ids), isNull(product.deletedAt)));
    const byId = new Map(products.map((p) => [p.id, p]));
    const out: ResolvedMove[] = [];
    for (const r of requests) {
      const p = byId.get(r.productId);
      if (!p) throw new DomainError('PRODUCT_NOT_FOUND', 'Producto inexistente', 'validation', { productId: r.productId });
      const factor = await this.factor(p, r.uomId);
      const qty = dec(r.qty).times(factor);
      if (qty.isZero()) continue;
      const unitCost = r.unitCost !== undefined && r.unitCost !== null ? dec(r.unitCost).dividedBy(factor) : null;
      if (p.type === 'service' || p.type === 'consumable') continue; // not stocked
      if (p.type === 'kit') {
        if (qty.isPositive()) throw new DomainError('KIT_INCOMING', `El kit ${p.name} no tiene stock propio; registre sus componentes`, 'business_rule');
        const comps = await this.db.q.select().from(kitComponent).where(eq(kitComponent.kitId, p.id));
        const compProducts = await this.db.q.select().from(product).where(inArray(product.id, comps.map((c) => c.componentId).length ? comps.map((c) => c.componentId) : [p.id]));
        for (const c of comps) {
          const cp = compProducts.find((x) => x.id === c.componentId)!;
          out.push({ product: cp, warehouseId: r.warehouseId, locationId: r.locationId ?? null, qty: qty.times(c.qty), unitCost: null, lotCode: null, lotExpiry: null, lotId: null, sourceLineId: r.sourceLineId ?? null });
        }
        continue;
      }
      if (p.tracking === 'serial') {
        const serials = r.serials ?? [];
        if (qty.isPositive()) {
          if (!qty.isInteger() || serials.length !== qty.toNumber()) {
            throw new DomainError('SERIALS_REQUIRED', `Indique ${qty.toString()} números de serie para ${p.name}`, 'validation');
          }
          for (const s of serials) out.push({ product: p, warehouseId: r.warehouseId, locationId: r.locationId ?? null, qty: dec(1), unitCost, lotCode: s, lotExpiry: r.lotExpiry ?? null, lotId: null, sourceLineId: r.sourceLineId ?? null });
          continue;
        }
        if (serials.length) {
          if (serials.length !== qty.abs().toNumber()) throw new DomainError('SERIALS_REQUIRED', `Indique ${qty.abs().toString()} números de serie`, 'validation');
          for (const s of serials) out.push({ product: p, warehouseId: r.warehouseId, locationId: r.locationId ?? null, qty: dec(-1), unitCost, lotCode: s, lotExpiry: null, lotId: null, sourceLineId: r.sourceLineId ?? null });
          continue;
        }
      }
      out.push({ product: p, warehouseId: r.warehouseId, locationId: r.locationId ?? null, qty, unitCost, lotCode: r.lotCode ?? null, lotExpiry: r.lotExpiry ?? null, lotId: null, sourceLineId: r.sourceLineId ?? null });
    }
    return out;
  }

  private async factor(p: Product, uomId?: string): Promise<Decimal> {
    if (!uomId || uomId === p.baseUomId) return dec(1);
    const [u] = await this.db.q.select().from(productUom).where(and(eq(productUom.productId, p.id), eq(productUom.uomId, uomId)));
    if (!u) throw new DomainError('UOM_NOT_ALLOWED', `La unidad indicada no está configurada para ${p.name}`, 'validation');
    return dec(u.factor);
  }

  /** Splits an outgoing move without lot across the lots with stock: first to expire, first out (FEFO). */
  private async allocateLots(m: ResolvedMove, allowNegative: boolean): Promise<Array<{ lotId: string; qty: Decimal }>> {
    const rows = await this.db.q.select({ lotId: stockBalance.lotId, qty: stockBalance.qty, expiry: lot.expiryDate })
      .from(stockBalance).innerJoin(lot, eq(lot.id, stockBalance.lotId))
      .where(and(eq(stockBalance.productId, m.product.id), eq(stockBalance.warehouseId, m.warehouseId), gt(stockBalance.qty, '0')))
      .orderBy(sql`${lot.expiryDate} asc nulls last`, asc(lot.createdAt));
    let pending = m.qty.abs();
    const out: Array<{ lotId: string; qty: Decimal }> = [];
    for (const r of rows) {
      if (pending.isZero()) break;
      const take = Decimal.min(pending, dec(r.qty));
      out.push({ lotId: r.lotId!, qty: take });
      pending = pending.minus(take);
    }
    if (pending.greaterThan(0) && !allowNegative) {
      throw new DomainError('INSUFFICIENT_STOCK', `Stock insuficiente de ${m.product.name} en la bodega (faltan ${pending.toString()})`, 'business_rule', { productId: m.product.id });
    }
    if (pending.greaterThan(0)) throw new DomainError('LOT_REQUIRED', `Indique el lote de ${m.product.name}`, 'validation');
    return out;
  }

  private async lotFor(m: ResolvedMove): Promise<string | null> {
    if (m.product.tracking === 'none') return null;
    if (m.lotId) return m.lotId;
    if (!m.lotCode) {
      if (m.qty.isPositive()) throw new DomainError('LOT_REQUIRED', `Indique el lote de ${m.product.name}`, 'validation', { productId: m.product.id });
      return null; // outgoing without lot: FEFO
    }
    const [existing] = await this.db.q.select().from(lot).where(and(eq(lot.productId, m.product.id), eq(lot.code, m.lotCode)));
    if (existing) {
      if (m.qty.isPositive() && m.product.tracking === 'serial') {
        const [bal] = await this.db.q.select({ qty: sql<string>`coalesce(sum(${stockBalance.qty}), 0)` }).from(stockBalance).where(eq(stockBalance.lotId, existing.id));
        if (dec(bal?.qty ?? 0).greaterThan(0)) throw new DomainError('SERIAL_IN_STOCK', `La serie ${m.lotCode} ya está en stock`, 'business_rule');
      }
      return existing.id;
    }
    if (m.qty.isNegative()) throw new DomainError('LOT_NOT_FOUND', `No existe el lote ${m.lotCode} de ${m.product.name}`, 'validation');
    if (m.product.trackExpiry && !m.lotExpiry) throw new DomainError('EXPIRY_REQUIRED', `Indique la fecha de caducidad del lote ${m.lotCode}`, 'validation');
    const id = newId();
    await this.db.q.insert(lot).values({ id, companyId: this.db.companyId, productId: m.product.id, code: m.lotCode, expiryDate: m.lotExpiry, isSerial: m.product.tracking === 'serial' });
    return id;
  }

  private async lockValuation(p: Product, method: 'average' | 'fifo') {
    await this.db.q.insert(valuation).values({ productId: p.id, companyId: this.db.companyId, method, qty: '0', value: '0', avgCost: '0' }).onConflictDoNothing();
    const [v] = await this.db.q.select().from(valuation).where(eq(valuation.productId, p.id)).for('update');
    return v!;
  }

  private async postOne(input: PostMovesInput, m: ResolvedMove, allowNegative: boolean, method: 'average' | 'fifo', internal: boolean, reversalOf?: string): Promise<PostedMove[]> {
    // outgoing moves of lot-tracked products without an explicit lot are split by FEFO
    let lotId = await this.lotFor(m);
    if (m.product.tracking !== 'none' && !lotId && m.qty.isNegative()) {
      const out: PostedMove[] = [];
      for (const a of await this.allocateLots(m, allowNegative)) {
        out.push(...(await this.postOne(input, { ...m, qty: a.qty.negated(), lotId: a.lotId }, allowNegative, method, internal, reversalOf)));
      }
      return out;
    }
    const v = await this.lockValuation(m.product, method);
    if (v.lastMoveDate && input.date < v.lastMoveDate) {
      throw new DomainError('BACKDATED_MOVE', `${m.product.name} tiene movimientos posteriores (${v.lastMoveDate}); use una fecha igual o posterior`, 'business_rule', { lastMoveDate: v.lastMoveDate });
    }
    const current: Valuation = { qty: dec(v.qty), value: dec(v.value), avgCost: dec(v.avgCost) };
    let next = current;
    let unitCost: Decimal;
    let totalCost: Decimal;

    if (internal) {
      // transfers between warehouses: quantities move, company valuation does not change
      unitCost = current.avgCost;
      totalCost = m.qty.times(unitCost).toDecimalPlaces(6);
    } else if (m.qty.isPositive()) {
      unitCost = m.unitCost ?? current.avgCost;
      const r = applyIn(current, m.qty, unitCost);
      next = r.valuation;
      totalCost = r.totalCost;
    } else if (reversalOf && m.unitCost) {
      // reversing an incoming move removes exactly the value it added
      unitCost = m.unitCost;
      totalCost = m.qty.abs().times(unitCost).toDecimalPlaces(6).negated();
      const qty = current.qty.plus(m.qty);
      if (qty.isNegative() && !allowNegative) throw new DomainError('INSUFFICIENT_STOCK', `No se puede revertir: el stock de ${m.product.name} ya fue consumido`, 'business_rule');
      const value = current.value.plus(totalCost);
      next = { qty, value: qty.isZero() ? dec(0) : value, avgCost: qty.greaterThan(0) ? value.dividedBy(qty).toDecimalPlaces(6) : current.avgCost };
      if (v.method === 'fifo') await this.consumeLayerOf(reversalOf, m.qty.abs());
    } else if (v.method === 'fifo') {
      const layers = await this.db.q.select().from(costLayer).where(and(eq(costLayer.productId, m.product.id), gt(costLayer.qtyRemaining, '0')))
        .orderBy(asc(costLayer.layerDate), asc(costLayer.id)).for('update');
      const r = applyOutFifo(current, layers.map((l): Layer => ({ id: l.id, qtyRemaining: dec(l.qtyRemaining), unitCost: dec(l.unitCost) })), m.qty.abs());
      for (const c of r.consumed) {
        await this.db.q.update(costLayer).set({ qtyRemaining: sql`${costLayer.qtyRemaining} - ${c.qty.toString()}` }).where(eq(costLayer.id, c.layerId));
      }
      next = r.valuation;
      unitCost = r.unitCost;
      totalCost = r.totalCost.negated();
    } else {
      const r = applyOutAverage(current, m.qty.abs(), allowNegative);
      next = r.valuation;
      unitCost = r.unitCost;
      totalCost = r.totalCost.negated();
    }

    // balance per warehouse / location / lot
    const { rows } = await this.db.q.execute<{ qty: string }>(sql`
      insert into inventory.stock_balance (id, company_id, product_id, warehouse_id, location_id, lot_id, qty)
      values (${newId()}, ${this.db.companyId}, ${m.product.id}, ${m.warehouseId}, ${m.locationId}, ${lotId}, ${m.qty.toString()})
      on conflict on constraint stock_balance_key do update set qty = inventory.stock_balance.qty + excluded.qty, updated_at = now()
      returning qty`);
    if (dec(rows[0]!.qty).isNegative() && (!allowNegative || lotId)) {
      throw new DomainError('INSUFFICIENT_STOCK', `Stock insuficiente de ${m.product.name} en la bodega${lotId ? ' para ese lote' : ''}`, 'business_rule', { productId: m.product.id, warehouseId: m.warehouseId });
    }

    await this.db.q.update(valuation).set({ qty: next.qty.toString(), value: next.value.toString(), avgCost: next.avgCost.toString(), lastMoveDate: input.date })
      .where(eq(valuation.productId, m.product.id));
    const id = newId();
    await this.db.q.insert(stockMove).values({
      id, companyId: this.db.companyId, moveDate: input.date, productId: m.product.id, warehouseId: m.warehouseId, locationId: m.locationId, lotId,
      qty: m.qty.toString(), unitCost: unitCost.toDecimalPlaces(6).toString(), totalCost: totalCost.toString(), affectsValuation: !internal,
      valuationQtyAfter: next.qty.toString(), valuationValueAfter: next.value.toString(), reason: input.reason, sourceEntity: input.sourceEntity,
      sourceId: input.sourceId, sourceNumber: input.sourceNumber ?? null, sourceLineId: m.sourceLineId, reversalOf: reversalOf ?? null, createdBy: this.db.ctx.userId,
    });
    if (!internal && m.qty.isPositive() && v.method === 'fifo') {
      await this.db.q.insert(costLayer).values({ id: newId(), companyId: this.db.companyId, productId: m.product.id, moveId: id, layerDate: input.date, qtyIn: m.qty.toString(), qtyRemaining: m.qty.toString(), unitCost: unitCost.toString() });
    }
    if (m.qty.isPositive() && !internal && !reversalOf && m.unitCost) {
      await this.db.q.update(product).set({ lastPurchaseCost: unitCost.toDecimalPlaces(6).toString() }).where(eq(product.id, m.product.id));
    }
    await this.checkMinimum(m.product, m.warehouseId);
    return [{ id, productId: m.product.id, warehouseId: m.warehouseId, lotId, qty: m.qty.toString(), unitCost: unitCost.toDecimalPlaces(6).toString(), totalCost: totalCost.toString(), sourceLineId: m.sourceLineId }];
  }

  private async consumeLayerOf(moveId: string, qty: Decimal) {
    const [layer] = await this.db.q.select().from(costLayer).where(eq(costLayer.moveId, moveId)).for('update');
    if (!layer || dec(layer.qtyRemaining).lessThan(qty)) {
      throw new DomainError('LAYER_CONSUMED', 'No se puede revertir: la mercadería de esa entrada ya salió (FIFO)', 'business_rule');
    }
    await this.db.q.update(costLayer).set({ qtyRemaining: dec(layer.qtyRemaining).minus(qty).toString() }).where(eq(costLayer.id, layer.id));
  }

  /** Publishes `inventory.stock.below_minimum` once when a warehouse crosses below the product's minimum. */
  private async checkMinimum(p: Product, warehouseId: string) {
    const [pw] = await this.db.q.select().from(productWarehouse).where(and(eq(productWarehouse.productId, p.id), eq(productWarehouse.warehouseId, warehouseId)));
    if (!pw?.minQty) return;
    const [tot] = await this.db.q.select({ qty: sql<string>`coalesce(sum(${stockBalance.qty}), 0)` }).from(stockBalance)
      .where(and(eq(stockBalance.productId, p.id), eq(stockBalance.warehouseId, warehouseId)));
    const below = dec(tot?.qty ?? 0).lessThan(pw.minQty);
    if (below === pw.belowMin) return;
    await this.db.q.update(productWarehouse).set({ belowMin: below }).where(and(eq(productWarehouse.productId, p.id), eq(productWarehouse.warehouseId, warehouseId)));
    if (below) {
      await this.events.publish(StockBelowMinimum, { aggregateId: p.id, payload: { productId: p.id, productName: p.name, warehouseId, qty: dec(tot?.qty ?? 0).toString(), minQty: dec(pw.minQty).toString() } });
    }
  }

  private async publish(input: PostMovesInput, posted: PostedMove[], internal: boolean) {
    const total = posted.reduce((a, p) => a.plus(p.totalCost), dec(0));
    await this.events.publish(StockMovementPosted, {
      aggregateId: input.sourceId,
      payload: {
        sourceEntity: input.sourceEntity, sourceId: input.sourceId, sourceNumber: input.sourceNumber ?? null, date: input.date, reason: input.reason, detail: input.detail ?? null,
        moves: posted.map((p) => ({ moveId: p.id, productId: p.productId, warehouseId: p.warehouseId, qty: p.qty, unitCost: p.unitCost, totalCost: p.totalCost, affectsValuation: !internal })),
        totalCost: total.toString(),
      },
    });
  }

  /** Validates a warehouse of the active company and returns its branch (for scope checks). */
  async warehouseBranch(warehouseId: string): Promise<string> {
    const [w] = await this.db.q.select({ branchId: coreTables.warehouse.branchId }).from(coreTables.warehouse)
      .where(and(eq(coreTables.warehouse.id, warehouseId), isNull(coreTables.warehouse.deletedAt)));
    if (!w) throw new DomainError('INVALID_WAREHOUSE', 'Bodega inexistente', 'validation');
    return w.branchId;
  }
}
