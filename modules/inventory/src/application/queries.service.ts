import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, PermissionService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { lot, product, reservation, stockBalance, stockMove, uom, valuation } from '../infrastructure/schema.js';

@Injectable()
export class InventoryQueriesService {
  constructor(private readonly db: DbService, private readonly permissions: PermissionService) {}

  /** Stock by product / warehouse / lot (rows with quantity), limited to the warehouses the user can see. */
  async stock(q: { warehouseId?: string; productId?: string; q?: string }) {
    const scope = await this.permissions.scope('inventory.stock.read');
    const conds: SQL[] = [eq(stockBalance.companyId, this.db.companyId), ne(stockBalance.qty, '0')];
    if (q.warehouseId) conds.push(eq(stockBalance.warehouseId, q.warehouseId));
    if (q.productId) conds.push(eq(stockBalance.productId, q.productId));
    if (q.q) conds.push(sql`(${product.name} ilike ${`%${q.q}%`} or ${product.code} ilike ${`%${q.q}%`})`);
    if (!scope.all) {
      conds.push(sql`(${coreTables.warehouse.branchId} = any(${sql.param(scope.branchIds)}::uuid[]) or ${stockBalance.warehouseId} = any(${sql.param(scope.warehouseIds)}::uuid[]))`);
    }
    const canSeeCost = await this.permissions.can('inventory.valuation.read');
    const rows = await this.db.q.select({
      id: stockBalance.id, productId: stockBalance.productId, productCode: product.code, productName: product.name, uom: uom.code,
      warehouseId: stockBalance.warehouseId, warehouseName: coreTables.warehouse.name, lotId: stockBalance.lotId, lotCode: lot.code,
      expiryDate: lot.expiryDate, qty: stockBalance.qty, reservedQty: stockBalance.reservedQty, avgCost: valuation.avgCost,
    }).from(stockBalance)
      .innerJoin(product, eq(product.id, stockBalance.productId)).innerJoin(uom, eq(uom.id, product.baseUomId))
      .innerJoin(coreTables.warehouse, eq(coreTables.warehouse.id, stockBalance.warehouseId))
      .leftJoin(lot, eq(lot.id, stockBalance.lotId)).leftJoin(valuation, eq(valuation.productId, stockBalance.productId))
      .where(and(...conds)).orderBy(asc(product.code), asc(coreTables.warehouse.code), sql`${lot.expiryDate} asc nulls last`).limit(2000);
    // reserved by confirmed orders: per product and warehouse, shown on the first row of each pair (lots share it)
    const res = rows.length ? await this.db.q.select({ productId: reservation.productId, warehouseId: reservation.warehouseId, qty: sql<string>`sum(${reservation.qty})` })
      .from(reservation).where(and(eq(reservation.companyId, this.db.companyId), inArray(reservation.productId, [...new Set(rows.map((r) => r.productId))])))
      .groupBy(reservation.productId, reservation.warehouseId) : [];
    const seen = new Set<string>();
    return rows.map((r) => {
      const key = `${r.productId}|${r.warehouseId}`;
      const reserved = seen.has(key) ? '0' : res.find((x) => x.productId === r.productId && x.warehouseId === r.warehouseId)?.qty ?? '0';
      seen.add(key);
      const out = { ...r, reservedQty: reserved };
      return canSeeCost ? out : { ...out, avgCost: null };
    });
  }

  /**
   * Valued kardex of a product. Company level (valuation) or for one warehouse (quantities only change there;
   * the running quantity is computed with a window function).
   */
  async kardex(productId: string, q: { warehouseId?: string; from?: string; to?: string }) {
    const [p] = await this.db.q.select({ id: product.id, name: product.name, code: product.code, uom: uom.code }).from(product)
      .innerJoin(uom, eq(uom.id, product.baseUomId)).where(and(eq(product.id, productId), isNull(product.deletedAt)));
    if (!p) throw new DomainError('NOT_FOUND', 'Producto no encontrado', 'not_found');
    if (q.warehouseId) {
      const [w] = await this.db.q.select({ branchId: coreTables.warehouse.branchId }).from(coreTables.warehouse).where(eq(coreTables.warehouse.id, q.warehouseId));
      await this.permissions.assertCan('inventory.stock.read', { branchId: w?.branchId, warehouseId: q.warehouseId });
    } else {
      await this.permissions.assertCan('inventory.valuation.read');
    }
    const { rows } = await this.db.q.execute<Record<string, unknown>>(sql`
      with moves as (
        select m.*, w.name as warehouse_name, l.code as lot_code,
               sum(m.qty) over (order by m.move_date, m.id) as running_qty
          from inventory.stock_move m
          join core.warehouse w on w.id = m.warehouse_id
          left join inventory.lot l on l.id = m.lot_id
         where m.product_id = ${productId}
           ${q.warehouseId ? sql`and m.warehouse_id = ${q.warehouseId}` : sql`and m.affects_valuation`}
      )
      select * from moves
       where (${q.from ?? null}::date is null or move_date >= ${q.from ?? null}::date)
         and (${q.to ?? null}::date is null or move_date <= ${q.to ?? null}::date)
       order by move_date, id`);
    const canSeeCost = await this.permissions.can('inventory.valuation.read');
    return {
      product: p,
      scope: q.warehouseId ? 'warehouse' : 'company',
      moves: rows.map((r) => ({
        id: r.id, date: r.move_date, reason: r.reason, sourceEntity: r.source_entity, sourceId: r.source_id, sourceNumber: r.source_number,
        warehouse: r.warehouse_name, lot: r.lot_code, qty: r.qty, balanceQty: q.warehouseId ? r.running_qty : r.valuation_qty_after,
        unitCost: canSeeCost ? r.unit_cost : null, totalCost: canSeeCost ? r.total_cost : null,
        balanceValue: canSeeCost && !q.warehouseId ? r.valuation_value_after : null, isReversal: r.reversal_of !== null,
      })),
    };
  }

  /** Inventory valuation at company level: quantity, average cost and value per product. */
  async valuationReport() {
    const rows = await this.db.q.select({
      productId: product.id, code: product.code, name: product.name, uom: uom.code, method: valuation.method,
      qty: valuation.qty, avgCost: valuation.avgCost, value: valuation.value, lastMoveDate: valuation.lastMoveDate,
    }).from(valuation).innerJoin(product, eq(product.id, valuation.productId)).innerJoin(uom, eq(uom.id, product.baseUomId))
      .where(eq(valuation.companyId, this.db.companyId)).orderBy(asc(product.code));
    const total = rows.reduce((a, r) => a + Number(r.value), 0);
    return { items: rows, totalValue: total.toFixed(2) };
  }

  /** Moves of a source document (used by documents' detail views). */
  movesOf(sourceEntity: string, sourceId: string) {
    return this.db.q.select({ m: stockMove, productName: product.name, lotCode: lot.code }).from(stockMove)
      .innerJoin(product, eq(product.id, stockMove.productId)).leftJoin(lot, eq(lot.id, stockMove.lotId))
      .where(and(eq(stockMove.sourceEntity, sourceEntity), eq(stockMove.sourceId, sourceId))).orderBy(asc(stockMove.id));
  }
}
