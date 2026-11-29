import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { coreTables, EntityRegistry, EventBus } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { GoodsReceiptPosted, GoodsReceiptVoided, PURCHASING_ENTITIES } from '../contracts/index.js';
import { orderLine, receipt, receiptLine } from '../infrastructure/schema.js';
import { PurchasingCommon } from './common.service.js';
import { OrdersService } from './orders.service.js';

export interface ReceiptInput {
  orderId?: string | null;
  supplierId?: string;
  warehouseId?: string;
  docDate: string;
  supplierDoc?: string | null;
  notes?: string | null;
  lines: Array<{ orderLineId?: string | null; productId?: string; uomId?: string; qty: string; unitCost?: string | null; lotCode?: string | null; lotExpiry?: string | null; serials?: string[] | null }>;
}

@Injectable()
export class ReceiptsService implements OnModuleInit {
  constructor(private readonly c: PurchasingCommon, private readonly orders: OrdersService, private readonly entities: EntityRegistry, private readonly events: EventBus) {}
  private get db() { return this.c.db; }

  onModuleInit() {
    this.entities.register({
      entity: PURCHASING_ENTITIES.receipt, moduleCode: 'purchasing', label: 'Recepción de mercadería',
      readPermission: 'purchasing.receipt.read', writePermission: 'purchasing.receipt.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'docDate', label: 'Fecha', type: 'date' }],
      load: async (id) => this.get(id).catch(() => null), title: (r) => `Recepción ${r.number ?? 'borrador'}`, link: (id) => `/purchasing/receipts?id=${id}`,
    });
  }

  list(q: { status?: string; orderId?: string }) {
    const conds = [eq(receipt.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(receipt.status, q.status as 'draft'));
    if (q.orderId) conds.push(eq(receipt.orderId, q.orderId));
    return this.db.q.select({
      id: receipt.id, number: receipt.number, docDate: receipt.docDate, status: receipt.status, supplierName: coreTables.party.legalName,
      warehouseName: coreTables.warehouse.name, orderId: receipt.orderId, supplierDoc: receipt.supplierDoc,
      total: sql<string>`(select coalesce(sum(l.qty * l.unit_cost), 0) from purchasing.goods_receipt_line l where l.receipt_id = ${receipt.id})`,
    }).from(receipt).innerJoin(coreTables.party, eq(coreTables.party.id, receipt.supplierId)).innerJoin(coreTables.warehouse, eq(coreTables.warehouse.id, receipt.warehouseId))
      .where(and(...conds)).orderBy(desc(receipt.id)).limit(300);
  }

  async get(id: string) {
    const [h] = await this.db.q.select({ r: receipt, supplierName: coreTables.party.legalName, warehouseName: coreTables.warehouse.name }).from(receipt)
      .innerJoin(coreTables.party, eq(coreTables.party.id, receipt.supplierId)).innerJoin(coreTables.warehouse, eq(coreTables.warehouse.id, receipt.warehouseId)).where(eq(receipt.id, id));
    if (!h) throw notFound('Recepción', id);
    const lines = await this.db.q.select({
      l: receiptLine, productName: sql<string>`(select p.name from inventory.product p where p.id = ${receiptLine.productId})`,
      uom: sql<string>`(select u.code from inventory.uom u where u.id = ${receiptLine.uomId})`,
    }).from(receiptLine).where(eq(receiptLine.receiptId, id)).orderBy(asc(receiptLine.sortOrder));
    return { ...h.r, supplierName: h.supplierName, warehouseName: h.warehouseName, lines: lines.map((x) => ({ ...x.l, productName: x.productName, uom: x.uom })) };
  }

  async save(id: string | null, input: ReceiptInput) {
    let supplierId = input.supplierId;
    let warehouseId = input.warehouseId;
    let orderLines: Array<typeof orderLine.$inferSelect> = [];
    let exchangeRate = '1';
    if (input.orderId) {
      const o = await this.orders.get(input.orderId);
      if (!['approved', 'partially_received'].includes(o.status)) throw new DomainError('ORDER_NOT_RECEIVABLE', 'La orden no está aprobada o ya fue recibida', 'business_rule');
      supplierId = o.supplierId;
      warehouseId = input.warehouseId ?? o.warehouseId;
      orderLines = o.lines;
      exchangeRate = o.exchangeRate;
    }
    if (!supplierId || !warehouseId) throw new DomainError('VALIDATION', 'Indique proveedor y bodega', 'validation', { issues: [{ path: 'supplierId', message: 'Obligatorio' }] });
    await this.c.assertSupplier(supplierId);
    const wh = await this.c.warehouse(warehouseId);
    await this.c.assertScope('purchasing.receipt.write', { branchId: wh.branchId, warehouseId: wh.id });
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });

    const lines = input.lines.map((l, i) => {
      if (input.orderId) {
        const ol = orderLines.find((x) => x.id === l.orderLineId);
        if (!ol) throw new DomainError('VALIDATION', 'La línea no pertenece a la orden', 'validation', { issues: [{ path: `lines.${i}.orderLineId`, message: 'Línea inválida' }] });
        // received cost = net unit price of the order converted to the company currency
        const netUnit = dec(ol.subtotal).dividedBy(ol.qty).times(exchangeRate).toDecimalPlaces(6);
        return { ...l, productId: ol.productId, uomId: ol.uomId, unitCost: l.unitCost ?? netUnit.toString() };
      }
      if (!l.productId || !l.uomId || l.unitCost === undefined || l.unitCost === null) {
        throw new DomainError('VALIDATION', 'Sin orden de compra indique producto, unidad y costo', 'validation', { issues: [{ path: `lines.${i}`, message: 'Incompleta' }] });
      }
      return { ...l, productId: l.productId, uomId: l.uomId, unitCost: l.unitCost };
    });

    const docId = id ?? newId();
    const header = { docDate: input.docDate, supplierId, warehouseId, orderId: input.orderId ?? null, supplierDoc: input.supplierDoc ?? null, notes: input.notes ?? null };
    if (id) {
      const r = await this.get(id);
      if (r.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan recepciones en borrador', 'business_rule');
      await this.db.q.update(receipt).set({ ...header, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(receipt.id, id));
      await this.db.q.delete(receiptLine).where(eq(receiptLine.receiptId, id));
    } else {
      await this.db.q.insert(receipt).values({ id: docId, companyId: this.db.companyId, ...header, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(receiptLine).values(lines.map((l, i) => ({
      id: newId(), companyId: this.db.companyId, receiptId: docId, sortOrder: i, orderLineId: l.orderLineId ?? null, productId: l.productId, uomId: l.uomId,
      qty: l.qty, unitCost: l.unitCost, lotCode: l.lotCode ?? null, lotExpiry: l.lotExpiry ?? null, serials: l.serials ?? null,
    })));
    return this.get(docId);
  }

  /** Posts the receipt: stock enters the warehouse (via the inventory port) and the order advances. */
  async post(id: string) {
    const r = await this.get(id);
    await this.c.assertScope('purchasing.receipt.post', { warehouseId: r.warehouseId, branchId: (await this.c.warehouse(r.warehouseId)).branchId });
    if (r.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La recepción ya fue contabilizada', 'business_rule');
    if (r.orderId) {
      const o = await this.orders.get(r.orderId);
      if (!['approved', 'partially_received'].includes(o.status)) throw new DomainError('ORDER_NOT_RECEIVABLE', 'La orden no está aprobada o ya fue cerrada', 'business_rule');
      for (const l of r.lines) {
        const ol = o.lines.find((x) => x.id === l.orderLineId)!;
        const pending = dec(ol.qty).minus(ol.qtyReceived);
        if (dec(l.qty).greaterThan(pending)) throw new DomainError('OVER_RECEIVED', `${ol.productName}: se reciben ${dec(l.qty).toString()} pero solo quedan ${pending.toString()} pendientes`, 'business_rule');
      }
    }
    const number = await this.c.nextNumber(PURCHASING_ENTITIES.receipt);
    const moves = await (await this.c.inventory()).postMoves({
      date: r.docDate, reason: 'receipt', sourceEntity: PURCHASING_ENTITIES.receipt, sourceId: id, sourceNumber: number,
      moves: r.lines.map((l) => ({ productId: l.productId, warehouseId: r.warehouseId, qty: l.qty, uomId: l.uomId, unitCost: l.unitCost, lotCode: l.lotCode, lotExpiry: l.lotExpiry, serials: l.serials, sourceLineId: l.id })),
    });
    for (const l of r.lines.filter((x) => x.orderLineId)) {
      await this.db.q.update(orderLine).set({ qtyReceived: sql`${orderLine.qtyReceived} + ${l.qty}` }).where(eq(orderLine.id, l.orderLineId!));
    }
    await this.db.q.update(receipt).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(receipt.id, id));
    if (r.orderId) await this.orders.refreshStatus(r.orderId);
    const totalCost = moves.reduce((a, m) => a.plus(m.totalCost), dec(0)).toString();
    await this.events.publish(GoodsReceiptPosted, { aggregateId: id, payload: { receiptId: id, number, supplierId: r.supplierId, orderId: r.orderId, warehouseId: r.warehouseId, totalCost } });
    return this.get(id);
  }

  async void(id: string, reason: string) {
    const r = await this.get(id);
    await this.c.assertScope('purchasing.receipt.post', { warehouseId: r.warehouseId, branchId: (await this.c.warehouse(r.warehouseId)).branchId });
    if (r.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan recepciones contabilizadas', 'business_rule');
    if (r.lines.some((l) => dec(l.qtyInvoiced).greaterThan(0))) throw new DomainError('RECEIPT_INVOICED', 'La recepción ya fue facturada; anule primero la factura', 'business_rule');
    const today = await this.c.today();
    await (await this.c.inventory()).reverseSource(PURCHASING_ENTITIES.receipt, id, today > r.docDate ? today : r.docDate, 'receipt_void');
    for (const l of r.lines.filter((x) => x.orderLineId)) {
      await this.db.q.update(orderLine).set({ qtyReceived: sql`${orderLine.qtyReceived} - ${l.qty}` }).where(eq(orderLine.id, l.orderLineId!));
    }
    await this.db.q.update(receipt).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(receipt.id, id));
    if (r.orderId) await this.orders.refreshStatus(r.orderId);
    await this.events.publish(GoodsReceiptVoided, { aggregateId: id, payload: { receiptId: id, number: r.number!, reason } });
    return this.get(id);
  }
}
