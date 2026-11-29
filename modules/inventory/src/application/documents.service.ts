import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DbService, EntityRegistry, NumberingService, PermissionService } from '@erp/core';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { INVENTORY_ENTITIES } from '../contracts/index.js';
import { adjustment, adjustmentLine, lot, product, stockBalance, stockCount, stockCountLine, transfer, transferLine, valuation } from '../infrastructure/schema.js';
import { StockEngine } from './stock-engine.service.js';

export interface AdjustmentInput {
  docDate: string;
  warehouseId: string;
  reason: 'opening' | 'adjustment' | 'damage' | 'expiry' | 'count' | 'other';
  notes?: string | null;
  lines: Array<{ productId: string; uomId: string; qty: string; unitCost?: string | null; lotCode?: string | null; lotExpiry?: string | null; serials?: string[] | null; locationId?: string | null; notes?: string | null }>;
}
export interface TransferInput {
  docDate: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  notes?: string | null;
  lines: Array<{ productId: string; uomId: string; qty: string; lotCode?: string | null }>;
}

type DocTable = typeof adjustment | typeof transfer | typeof stockCount;

@Injectable()
export class InventoryDocumentsService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly engine: StockEngine,
    private readonly numbering: NumberingService,
    private readonly permissions: PermissionService,
    private readonly entities: EntityRegistry,
  ) {}

  onModuleInit() {
    const reg = (entity: string, label: string, table: DocTable, link: string, perm: string) => this.entities.register({
      entity, moduleCode: 'inventory', label, readPermission: `inventory.${perm}.read`, writePermission: `inventory.${perm}.write`,
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'docDate', label: 'Fecha', type: 'date' }, { key: 'status', label: 'Estado', type: 'text' }],
      load: async (id) => (await this.db.q.select().from(table).where(eq(table.id, id)))[0] ?? null,
      title: (r) => String(r.number ?? 'Borrador'), link: (id) => `${link}?id=${id}`,
    });
    reg(INVENTORY_ENTITIES.adjustment, 'Ajuste de inventario', adjustment, '/inventory/adjustments', 'adjustment');
    reg(INVENTORY_ENTITIES.transfer, 'Transferencia', transfer, '/inventory/transfers', 'transfer');
    reg(INVENTORY_ENTITIES.count, 'Toma física', stockCount, '/inventory/counts', 'count');
  }

  // ---------- adjustments ----------
  listAdjustments() {
    return this.db.q.select().from(adjustment).where(eq(adjustment.companyId, this.db.companyId)).orderBy(desc(adjustment.id)).limit(200);
  }

  async getAdjustment(id: string) {
    const [h] = await this.db.q.select().from(adjustment).where(eq(adjustment.id, id));
    if (!h) throw notFound('Ajuste', id);
    const lines = await this.db.q.select({ l: adjustmentLine, productName: product.name, productCode: product.code }).from(adjustmentLine)
      .innerJoin(product, eq(product.id, adjustmentLine.productId)).where(eq(adjustmentLine.adjustmentId, id)).orderBy(asc(adjustmentLine.sortOrder));
    return { ...h, lines: lines.map((r) => ({ ...r.l, productName: r.productName, productCode: r.productCode })) };
  }

  async saveAdjustment(id: string | null, input: AdjustmentInput) {
    await this.assertWarehouse('inventory.adjustment.write', input.warehouseId);
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const docId = id ?? newId();
    if (id) {
      await this.draft(adjustment, id);
      await this.db.q.update(adjustment).set({ docDate: input.docDate, warehouseId: input.warehouseId, reason: input.reason, notes: input.notes ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId, version: sql`${adjustment.version} + 1` }).where(eq(adjustment.id, id));
      await this.db.q.delete(adjustmentLine).where(eq(adjustmentLine.adjustmentId, id));
    } else {
      await this.db.q.insert(adjustment).values({ id: docId, companyId: this.db.companyId, docDate: input.docDate, warehouseId: input.warehouseId, reason: input.reason, notes: input.notes ?? null, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(adjustmentLine).values(input.lines.map((l, i) => ({
      id: newId(), companyId: this.db.companyId, adjustmentId: docId, sortOrder: i, productId: l.productId, uomId: l.uomId, qty: l.qty,
      unitCost: l.unitCost ?? null, lotCode: l.lotCode ?? null, lotExpiry: l.lotExpiry ?? null, serials: l.serials ?? null, locationId: l.locationId ?? null, notes: l.notes ?? null,
    })));
    return this.getAdjustment(docId);
  }

  async postAdjustment(id: string) {
    const doc = await this.getAdjustment(id);
    await this.assertWarehouse('inventory.adjustment.post', doc.warehouseId);
    if (doc.status !== 'draft') throw new DomainError('NOT_DRAFT', 'El documento ya fue contabilizado', 'business_rule');
    const number = await this.nextNumber(INVENTORY_ENTITIES.adjustment);
    await this.engine.postMoves({
      date: doc.docDate, reason: doc.reason === 'count' ? 'count' : 'adjustment', detail: doc.reason, sourceEntity: INVENTORY_ENTITIES.adjustment, sourceId: id, sourceNumber: number,
      moves: doc.lines.map((l) => ({
        productId: l.productId, warehouseId: doc.warehouseId, qty: l.qty, uomId: l.uomId, unitCost: l.unitCost ?? undefined, lotCode: l.lotCode,
        lotExpiry: l.lotExpiry, serials: l.serials, locationId: l.locationId, sourceLineId: l.id,
      })),
    });
    await this.markPosted(adjustment, id, number);
    return this.getAdjustment(id);
  }

  async voidAdjustment(id: string, reason: string) {
    const doc = await this.getAdjustment(id);
    await this.assertWarehouse('inventory.adjustment.post', doc.warehouseId);
    if (doc.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan documentos contabilizados', 'business_rule');
    await this.engine.reverseSource(INVENTORY_ENTITIES.adjustment, id, await this.today(doc.docDate), 'adjustment', doc.reason);
    await this.markVoided(adjustment, id, reason);
    return this.getAdjustment(id);
  }

  // ---------- transfers ----------
  listTransfers() {
    return this.db.q.select().from(transfer).where(eq(transfer.companyId, this.db.companyId)).orderBy(desc(transfer.id)).limit(200);
  }

  async getTransfer(id: string) {
    const [h] = await this.db.q.select().from(transfer).where(eq(transfer.id, id));
    if (!h) throw notFound('Transferencia', id);
    const lines = await this.db.q.select({ l: transferLine, productName: product.name, productCode: product.code }).from(transferLine)
      .innerJoin(product, eq(product.id, transferLine.productId)).where(eq(transferLine.transferId, id)).orderBy(asc(transferLine.sortOrder));
    return { ...h, lines: lines.map((r) => ({ ...r.l, productName: r.productName, productCode: r.productCode })) };
  }

  async saveTransfer(id: string | null, input: TransferInput) {
    if (input.fromWarehouseId === input.toWarehouseId) throw new DomainError('VALIDATION', 'Elija bodegas distintas', 'validation', { issues: [{ path: 'toWarehouseId', message: 'Debe ser distinta al origen' }] });
    await this.assertWarehouse('inventory.transfer.write', input.fromWarehouseId);
    await this.engine.warehouseBranch(input.toWarehouseId);
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const docId = id ?? newId();
    if (id) {
      await this.draft(transfer, id);
      await this.db.q.update(transfer).set({ docDate: input.docDate, fromWarehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, notes: input.notes ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(transfer.id, id));
      await this.db.q.delete(transferLine).where(eq(transferLine.transferId, id));
    } else {
      await this.db.q.insert(transfer).values({ id: docId, companyId: this.db.companyId, docDate: input.docDate, fromWarehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, notes: input.notes ?? null, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(transferLine).values(input.lines.map((l, i) => ({ id: newId(), companyId: this.db.companyId, transferId: docId, sortOrder: i, productId: l.productId, uomId: l.uomId, qty: l.qty, lotCode: l.lotCode ?? null })));
    return this.getTransfer(docId);
  }

  async postTransfer(id: string) {
    const doc = await this.getTransfer(id);
    await this.assertWarehouse('inventory.transfer.post', doc.fromWarehouseId);
    if (doc.status !== 'draft') throw new DomainError('NOT_DRAFT', 'El documento ya fue contabilizado', 'business_rule');
    const number = await this.nextNumber(INVENTORY_ENTITIES.transfer);
    const out = await this.engine.postMoves({
      date: doc.docDate, reason: 'transfer', sourceEntity: INVENTORY_ENTITIES.transfer, sourceId: id, sourceNumber: number,
      moves: doc.lines.map((l) => ({ productId: l.productId, warehouseId: doc.fromWarehouseId, qty: dec(l.qty).negated().toString(), uomId: l.uomId, lotCode: l.lotCode, sourceLineId: l.id })),
    }, { internal: true });
    // what left (with the lots FEFO actually picked) enters the destination
    const lotCodes = new Map<string, string>();
    for (const m of out) if (m.lotId && !lotCodes.has(m.lotId)) lotCodes.set(m.lotId, (await this.db.q.select({ code: lot.code }).from(lot).where(eq(lot.id, m.lotId)))[0]!.code);
    await this.engine.postMoves({
      date: doc.docDate, reason: 'transfer', sourceEntity: INVENTORY_ENTITIES.transfer, sourceId: id, sourceNumber: number,
      moves: out.map((m) => ({ productId: m.productId, warehouseId: doc.toWarehouseId, qty: dec(m.qty).negated().toString(), lotCode: m.lotId ? lotCodes.get(m.lotId) : null, sourceLineId: m.sourceLineId })),
    }, { internal: true });
    await this.markPosted(transfer, id, number);
    return this.getTransfer(id);
  }

  async voidTransfer(id: string, reason: string) {
    const doc = await this.getTransfer(id);
    await this.assertWarehouse('inventory.transfer.post', doc.fromWarehouseId);
    if (doc.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan documentos contabilizados', 'business_rule');
    await this.engine.reverseSource(INVENTORY_ENTITIES.transfer, id, await this.today(doc.docDate), 'transfer');
    await this.markVoided(transfer, id, reason);
    return this.getTransfer(id);
  }

  // ---------- physical counts ----------
  listCounts() {
    return this.db.q.select().from(stockCount).where(eq(stockCount.companyId, this.db.companyId)).orderBy(desc(stockCount.id)).limit(200);
  }

  async getCount(id: string) {
    const [h] = await this.db.q.select().from(stockCount).where(eq(stockCount.id, id));
    if (!h) throw notFound('Toma física', id);
    const lines = await this.db.q.select({ l: stockCountLine, productName: product.name, productCode: product.code, lotCode: lot.code }).from(stockCountLine)
      .innerJoin(product, eq(product.id, stockCountLine.productId)).leftJoin(lot, eq(lot.id, stockCountLine.lotId))
      .where(eq(stockCountLine.countId, id)).orderBy(asc(product.code));
    return { ...h, lines: lines.map((r) => ({ ...r.l, productName: r.productName, productCode: r.productCode, lotCode: r.lotCode })) };
  }

  /** Opens a count with a snapshot of the expected quantity of every stocked product/lot of the warehouse. */
  async createCount(input: { docDate: string; warehouseId: string; notes?: string | null; productIds?: string[] }) {
    await this.assertWarehouse('inventory.count.write', input.warehouseId);
    const id = newId();
    await this.db.q.insert(stockCount).values({ id, companyId: this.db.companyId, docDate: input.docDate, warehouseId: input.warehouseId, notes: input.notes ?? null, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    const balances = await this.db.q.select({ productId: stockBalance.productId, lotId: stockBalance.lotId, qty: sql<string>`sum(${stockBalance.qty})` })
      .from(stockBalance).innerJoin(product, eq(product.id, stockBalance.productId))
      .where(and(eq(stockBalance.warehouseId, input.warehouseId), eq(product.type, 'stockable'), ...(input.productIds?.length ? [sql`${stockBalance.productId} = any(${sql.param(input.productIds)}::uuid[])`] : [])))
      .groupBy(stockBalance.productId, stockBalance.lotId);
    const rows = balances.filter((b) => !dec(b.qty).isZero() || input.productIds?.length);
    if (rows.length) await this.db.q.insert(stockCountLine).values(rows.map((b) => ({ id: newId(), companyId: this.db.companyId, countId: id, productId: b.productId, lotId: b.lotId, expectedQty: b.qty })));
    return this.getCount(id);
  }

  async setCounted(id: string, lines: Array<{ lineId: string; countedQty: string | null }>) {
    const doc = await this.getCount(id);
    await this.assertWarehouse('inventory.count.write', doc.warehouseId);
    for (const l of lines) {
      await this.db.q.update(stockCountLine).set({ countedQty: l.countedQty }).where(and(eq(stockCountLine.id, l.lineId), eq(stockCountLine.countId, id)));
    }
    return this.getCount(id);
  }

  /** Posts the differences (counted − expected) as an adjustment valued at current average cost. */
  async postCount(id: string) {
    const doc = await this.getCount(id);
    await this.assertWarehouse('inventory.count.post', doc.warehouseId);
    if (doc.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La toma física ya fue contabilizada', 'business_rule');
    const pending = doc.lines.filter((l) => l.countedQty === null);
    if (pending.length) throw new DomainError('COUNT_INCOMPLETE', `Faltan ${pending.length} líneas por contar`, 'business_rule');
    const diffs = doc.lines.map((l) => ({ ...l, diff: dec(l.countedQty!).minus(l.expectedQty) })).filter((l) => !l.diff.isZero());
    const number = await this.nextNumber(INVENTORY_ENTITIES.count);
    let adjustmentId: string | null = null;
    if (diffs.length) {
      const products = await this.db.q.select({ id: product.id, baseUomId: product.baseUomId, avg: valuation.avgCost }).from(product)
        .leftJoin(valuation, eq(valuation.productId, product.id)).where(sql`${product.id} = any(${sql.param(diffs.map((d) => d.productId))}::uuid[])`);
      const adj = await this.saveAdjustment(null, {
        docDate: doc.docDate, warehouseId: doc.warehouseId, reason: 'count', notes: `Toma física ${number}`,
        lines: diffs.map((d) => {
          const p = products.find((x) => x.id === d.productId)!;
          return { productId: d.productId, uomId: p.baseUomId, qty: d.diff.toString(), unitCost: d.diff.isPositive() ? (p.avg ?? '0') : null, lotCode: d.lotCode };
        }),
      });
      await this.db.q.update(adjustment).set({ sourceEntity: INVENTORY_ENTITIES.count, sourceId: id }).where(eq(adjustment.id, adj.id));
      await this.postAdjustment(adj.id);
      adjustmentId = adj.id;
    }
    await this.db.q.update(stockCount).set({ status: 'posted', number, adjustmentId, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(stockCount.id, id));
    return this.getCount(id);
  }

  // ---------------------------------------------------------------------------------------------

  private async assertWarehouse(permission: string, warehouseId: string) {
    const branchId = await this.engine.warehouseBranch(warehouseId);
    await this.permissions.assertCan(permission, { branchId, warehouseId });
  }

  private async draft(table: DocTable, id: string) {
    const [row] = await this.db.q.select({ status: table.status }).from(table).where(eq(table.id, id));
    if (!row) throw notFound('Documento', id);
    if (row.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan documentos en borrador', 'business_rule');
  }

  private async nextNumber(entity: string) {
    const type = await this.numbering.typeForEntity(entity);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de este documento en Personalización › Documentos', 'business_rule');
    return (await this.numbering.next(type.id)).number;
  }

  private async markPosted(table: DocTable, id: string, number: string) {
    await this.db.q.update(table).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId } as never).where(eq(table.id, id));
  }

  private async markVoided(table: DocTable, id: string, reason: string) {
    await this.db.q.update(table).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason } as never).where(eq(table.id, id));
  }

  /** Reversals are dated today (company time zone) but never before the document. */
  private async today(docDate: string) {
    const t = todayIn('America/Guayaquil');
    return t > docDate ? t : docDate;
  }
}
