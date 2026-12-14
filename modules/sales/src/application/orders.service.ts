import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { coreTables, EntityHooks, EntityRegistry, EventBus, MailService, TemplatesService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { DeliveryPosted, DeliveryVoided, SALES_ENTITIES, SalesOrderConfirmed } from '../contracts/index.js';
import { delivery, deliveryLine, order, orderLine, type OrderStatus } from '../infrastructure/schema.js';
import { SalesCommon } from './common.service.js';
import { INVOICE_CSS, QUOTATION_TEMPLATE } from './setup.handlers.js';

export interface OrderInput {
  docKind: 'quotation' | 'order';
  customerId: string;
  warehouseId: string;
  docDate: string;
  validUntil?: string | null;
  currency?: string;
  paymentTermsDays?: number;
  notes?: string | null;
  custom?: Record<string, unknown>;
  lines: Array<{ productId: string; description?: string | null; uomId: string; qty: string; unitPrice?: string | null; discountPct?: string | null; taxIds?: string[] | null }>;
}
export interface DeliveryInput {
  orderId?: string | null;
  customerId?: string;
  warehouseId?: string;
  docDate: string;
  shipTo?: string | null;
  carrierName?: string | null;
  carrierIdNumber?: string | null;
  vehiclePlate?: string | null;
  notes?: string | null;
  lines: Array<{ orderLineId?: string | null; productId?: string; uomId?: string; qty: string; lotCode?: string | null; serials?: string[] | null }>;
}

const pname = (col: unknown) => sql<string>`(select p.name from inventory.product p where p.id = ${col})`;
const pcode = (col: unknown) => sql<string>`(select p.code from inventory.product p where p.id = ${col})`;
const ucode = (col: unknown) => sql<string>`(select u.code from inventory.uom u where u.id = ${col})`;

@Injectable()
export class SalesOrdersService implements OnModuleInit {
  constructor(private readonly c: SalesCommon, private readonly entities: EntityRegistry, private readonly hooks: EntityHooks, private readonly events: EventBus,
    private readonly templates: TemplatesService, private readonly mail: MailService) {}
  private get db() { return this.c.db; }

  onModuleInit() {
    for (const [entity, label, kind] of [[SALES_ENTITIES.quotation, 'Cotización', 'quotation'], [SALES_ENTITIES.order, 'Pedido de venta', 'order']] as const) {
      this.entities.register({
        entity, moduleCode: 'sales', label, readPermission: 'sales.order.read', writePermission: 'sales.order.write',
        fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'customerName', label: 'Cliente', type: 'text' }],
        load: async (id) => { const r = await this.record(id); return r && r.docKind === kind ? r : null; },
        title: (r) => `${label} ${r.number ?? ''} · ${r.customerName ?? ''}`, link: (id) => `/sales/${kind === 'quotation' ? 'quotations' : 'orders'}?id=${id}`,
      });
    }
    this.entities.register({
      entity: SALES_ENTITIES.delivery, moduleCode: 'sales', label: 'Despacho', readPermission: 'sales.delivery.read', writePermission: 'sales.delivery.post',
      fields: [{ key: 'number', label: 'Número', type: 'text' }],
      load: async (id) => this.getDelivery(id).catch(() => null), title: (r) => `Despacho ${r.number ?? ''}`, link: (id) => `/sales/deliveries?id=${id}`,
    });
  }

  async record(id: string) {
    const [h] = await this.db.q.select({ o: order, customerName: coreTables.party.legalName, customerIdNumber: coreTables.party.idNumber, warehouseName: coreTables.warehouse.name })
      .from(order).innerJoin(coreTables.party, eq(coreTables.party.id, order.customerId)).innerJoin(coreTables.warehouse, eq(coreTables.warehouse.id, order.warehouseId)).where(eq(order.id, id));
    if (!h) return null;
    const lines = await this.db.q.select({ l: orderLine, productName: pname(orderLine.productId), productCode: pcode(orderLine.productId), uom: ucode(orderLine.uomId) })
      .from(orderLine).where(eq(orderLine.orderId, id)).orderBy(asc(orderLine.sortOrder));
    return {
      ...h.o, customerName: h.customerName, customerIdNumber: h.customerIdNumber, warehouseName: h.warehouseName,
      lines: lines.map((r) => ({ ...r.l, productName: r.productName, productCode: r.productCode, uom: r.uom,
        pendingDelivery: dec(r.l.qty).minus(r.l.qtyDelivered).toString(), pendingInvoice: dec(r.l.qty).minus(r.l.qtyInvoiced).toString() })),
    };
  }

  async list(q: { docKind: 'quotation' | 'order'; status?: string; customerId?: string }) {
    const conds: SQL[] = [eq(order.companyId, this.db.companyId), eq(order.docKind, q.docKind)];
    if (q.status) conds.push(eq(order.status, q.status as OrderStatus));
    if (q.customerId) conds.push(eq(order.customerId, q.customerId));
    return this.db.q.select({ id: order.id, number: order.number, docDate: order.docDate, validUntil: order.validUntil, status: order.status, total: order.total,
      currency: order.currency, customerId: order.customerId, customerName: coreTables.party.legalName })
      .from(order).innerJoin(coreTables.party, eq(coreTables.party.id, order.customerId)).where(and(...conds)).orderBy(desc(order.id)).limit(300);
  }

  async get(id: string) {
    const r = await this.record(id);
    if (!r) throw notFound('Documento de venta', id);
    return r;
  }

  async save(id: string | null, input: OrderInput) {
    const customer = await this.c.assertCustomer(input.customerId);
    const wh = await this.c.warehouse(input.warehouseId);
    await this.c.assertScope('sales.order.write', { branchId: wh.branchId, warehouseId: wh.id });
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const products = await (await this.c.inventory()).getProducts([...new Set(input.lines.map((l) => l.productId))]);
    const lines = [];
    for (const l of input.lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p) throw new DomainError('VALIDATION', 'Producto inexistente', 'validation', { issues: [{ path: 'lines', message: 'Producto inexistente' }] });
      if (!p.uoms.some((u) => u.uomId === l.uomId)) throw new DomainError('UOM_NOT_ALLOWED', `Unidad no válida para ${p.name}`, 'validation');
      const unitPrice = l.unitPrice ?? (await this.c.resolvePrice(input.customerId, l.productId, l.uomId, l.qty)).price;
      lines.push({ ...l, unitPrice, taxIds: l.taxIds ?? (p.saleTaxId ? [p.saleTaxId] : []) });
    }
    const priced = await this.c.price(lines);
    const currency = input.currency ?? (await this.c.company()).baseCurrency;
    const header = {
      docKind: input.docKind, customerId: input.customerId, warehouseId: wh.id, branchId: wh.branchId, docDate: input.docDate, validUntil: input.validUntil ?? null,
      currency, exchangeRate: await this.c.exchangeRate(currency, input.docDate), paymentTermsDays: input.paymentTermsDays ?? customer.paymentTermsDays,
      priceListId: customer.priceListId, notes: input.notes ?? null,
      subtotal: priced.totals.subtotal, discount: priced.totals.discount, taxTotal: priced.totals.taxTotal, total: priced.totals.total,
    };
    const entity = input.docKind === 'quotation' ? SALES_ENTITIES.quotation : SALES_ENTITIES.order;
    const docId = id ?? newId();
    if (id) {
      const cur = await this.get(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan documentos en borrador', 'business_rule');
      const hooks = await this.hooks.beforeSave(entity, { record: { ...cur, ...header }, customInput: input.custom, existingCustom: cur.custom, isNew: false });
      await this.db.q.update(order).set({ ...header, custom: hooks.custom, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId, version: sql`${order.version} + 1` }).where(eq(order.id, id));
      await this.db.q.delete(orderLine).where(eq(orderLine.orderId, id));
    } else {
      const hooks = await this.hooks.beforeSave(entity, { record: { id: docId, ...header }, customInput: input.custom, isNew: true });
      const number = await this.c.nextNumber(entity);
      await this.db.q.insert(order).values({ id: docId, companyId: this.db.companyId, number, ...header, custom: hooks.custom, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(orderLine).values(lines.map((l, i) => ({
      id: newId(), companyId: this.db.companyId, orderId: docId, sortOrder: i, productId: l.productId, description: l.description ?? null, uomId: l.uomId, qty: l.qty,
      unitPrice: l.unitPrice, discountPct: l.discountPct ?? '0', taxIds: l.taxIds, subtotal: priced.lines[i]!.subtotal, taxAmount: priced.lines[i]!.taxTotal, total: priced.lines[i]!.total,
    })));
    if (!id) await this.hooks.afterCreate(entity, docId, (await this.record(docId))!);
    return this.get(docId);
  }

  /** Quotation lifecycle: send → accept/reject → convert into a new order. */
  async quotationAction(id: string, action: 'send' | 'accept' | 'reject' | 'convert') {
    const q = await this.get(id);
    if (q.docKind !== 'quotation') throw new DomainError('NOT_QUOTATION', 'El documento no es una cotización', 'validation');
    const from: Record<typeof action, string[]> = { send: ['draft'], accept: ['draft', 'sent'], reject: ['draft', 'sent'], convert: ['draft', 'sent', 'accepted'] };
    if (!from[action].includes(q.status)) throw new DomainError('INVALID_STATUS', 'Acción no disponible en el estado actual', 'business_rule');
    if (action !== 'convert') {
      await this.db.q.update(order).set({ status: ({ send: 'sent', accept: 'accepted', reject: 'rejected' } as const)[action] }).where(eq(order.id, id));
      return this.get(id);
    }
    if (q.validUntil && q.validUntil < (await this.c.today())) throw new DomainError('QUOTATION_EXPIRED', 'La cotización está vencida', 'business_rule');
    const o = await this.save(null, {
      docKind: 'order', customerId: q.customerId, warehouseId: q.warehouseId, docDate: await this.c.today(), currency: q.currency, paymentTermsDays: q.paymentTermsDays,
      notes: q.notes, lines: q.lines.map((l) => ({ productId: l.productId, description: l.description, uomId: l.uomId, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, taxIds: l.taxIds })),
    });
    await this.db.q.update(order).set({ quotationId: id }).where(eq(order.id, o.id));
    await this.db.q.update(order).set({ status: 'converted' }).where(eq(order.id, id));
    return this.get(o.id);
  }

  /** E-mails the quotation as PDF to the customer (or another address) and marks it as sent. */
  async emailQuotation(id: string, to?: string | null, message?: string | null) {
    const q = await this.get(id);
    if (q.docKind !== 'quotation') throw new DomainError('NOT_QUOTATION', 'El documento no es una cotización', 'validation');
    if (['rejected', 'converted', 'cancelled'].includes(q.status)) throw new DomainError('INVALID_STATUS', 'La cotización ya no está vigente', 'business_rule');
    const recipient = to?.trim() || (await this.c.customerEmail(q.customerId));
    if (!recipient) throw new DomainError('VALIDATION', 'El cliente no tiene correo; escriba uno', 'validation', { issues: [{ path: 'to', message: 'Requerido' }] });
    let tpl = await this.templates.defaultFor(SALES_ENTITIES.quotation);
    tpl ??= await this.templates.create({ entity: SALES_ENTITIES.quotation, code: 'COTIZACION', name: 'Cotización', content: QUOTATION_TEMPLATE, css: INVOICE_CSS, isDefault: true });
    const pdf = await this.templates.renderPdf(tpl, id);
    const company = await this.c.company();
    await this.mail.send({
      to: recipient, subject: `Cotización ${q.number} — ${company.tradeName ?? company.legalName}`,
      text: `${message?.trim() ? `${message.trim()}\n\n` : `Estimado(a) ${q.customerName}:\n\nAdjuntamos la cotización ${q.number}`}${q.validUntil ? ` (válida hasta ${q.validUntil})` : ''}.\n\n${company.legalName}`,
      attachments: [{ filename: `cotizacion-${q.number}.pdf`, content: pdf, contentType: 'application/pdf' }],
    });
    if (q.status === 'draft') await this.db.q.update(order).set({ status: 'sent' }).where(eq(order.id, id));
    return { sentTo: recipient, quotation: await this.get(id) };
  }

  async confirm(id: string) {
    const o = await this.get(id);
    if (o.docKind !== 'order' || o.status !== 'draft') throw new DomainError('INVALID_STATUS', 'Solo se confirman pedidos en borrador', 'business_rule');
    await this.c.checkCredit(o.customerId, o.total, o.paymentTermsDays > 0);
    await this.db.q.update(order).set({ status: 'confirmed', updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(order.id, id));
    await this.events.publish(SalesOrderConfirmed, { aggregateId: id, payload: { orderId: id, number: o.number!, customerId: o.customerId, total: dec(o.total).toString() } });
    const shortages = await this.syncReservation(id);
    return { ...(await this.get(id)), shortages };
  }

  /**
   * Keeps the stock reserved for the order equal to what is still to be delivered (stockable products only, base unit).
   * Returns the products whose available stock in the warehouse does not cover the reservation.
   */
  private async syncReservation(id: string): Promise<Array<{ productId: string; name: string; missing: string }>> {
    const o = await this.get(id);
    const inv = await this.c.inventory();
    const open = ['confirmed', 'partially_delivered', 'delivered'].includes(o.status);
    const products = await inv.getProducts([...new Set(o.lines.map((l) => l.productId))]);
    const lines: Array<{ productId: string; warehouseId: string; qty: string; sourceLineId: string }> = [];
    if (open) {
      for (const l of o.lines) {
        const p = products.find((x) => x.id === l.productId);
        if (!p || p.type !== 'stockable') continue;
        const done = dec(l.qtyDelivered).greaterThan(l.qtyInvoiced) ? dec(l.qtyDelivered) : dec(l.qtyInvoiced);
        const pending = dec(l.qty).minus(done);
        if (pending.lte(0)) continue;
        lines.push({ productId: l.productId, warehouseId: o.warehouseId, qty: await inv.toBaseQty(l.productId, l.uomId, pending.toString()), sourceLineId: l.id });
      }
    }
    await inv.setReservations(SALES_ENTITIES.order, id, lines);
    if (!lines.length) return [];
    const stock = await inv.stockOf([...new Set(lines.map((l) => l.productId))], o.warehouseId);
    return stock.filter((s) => dec(s.available).lt(0)).map((s) => ({ productId: s.productId, name: products.find((p) => p.id === s.productId)?.name ?? '', missing: dec(s.available).negated().toString() }));
  }

  async cancel(id: string) {
    const o = await this.get(id);
    if (o.lines.some((l) => dec(l.qtyDelivered).greaterThan(0) || dec(l.qtyInvoiced).greaterThan(0))) throw new DomainError('ORDER_IN_PROGRESS', 'El pedido ya tiene despachos o facturas', 'business_rule');
    await this.db.q.update(order).set({ status: 'cancelled' }).where(eq(order.id, id));
    await this.syncReservation(id);
    return this.get(id);
  }

  /** Fulfillment status from delivered / invoiced quantities. */
  async refreshStatus(id: string) {
    const o = await this.get(id);
    if (!['confirmed', 'partially_delivered', 'delivered', 'invoiced'].includes(o.status)) return;
    const invoiced = o.lines.every((l) => dec(l.qtyInvoiced).greaterThanOrEqualTo(l.qty));
    const delivered = o.lines.every((l) => dec(l.qtyDelivered).greaterThanOrEqualTo(l.qty));
    const some = o.lines.some((l) => dec(l.qtyDelivered).greaterThan(0));
    const status: OrderStatus = invoiced ? 'invoiced' : delivered ? 'delivered' : some ? 'partially_delivered' : 'confirmed';
    if (status !== o.status) await this.db.q.update(order).set({ status }).where(eq(order.id, id));
    await this.syncReservation(id);
  }

  // ---------- deliveries ----------
  listDeliveries() {
    return this.db.q.select({ id: delivery.id, number: delivery.number, docDate: delivery.docDate, status: delivery.status, customerName: coreTables.party.legalName, orderId: delivery.orderId, warehouseName: coreTables.warehouse.name })
      .from(delivery).innerJoin(coreTables.party, eq(coreTables.party.id, delivery.customerId)).innerJoin(coreTables.warehouse, eq(coreTables.warehouse.id, delivery.warehouseId))
      .where(eq(delivery.companyId, this.db.companyId)).orderBy(desc(delivery.id)).limit(300);
  }

  async getDelivery(id: string) {
    const [h] = await this.db.q.select({ d: delivery, customerName: coreTables.party.legalName }).from(delivery).innerJoin(coreTables.party, eq(coreTables.party.id, delivery.customerId)).where(eq(delivery.id, id));
    if (!h) throw notFound('Despacho', id);
    const lines = await this.db.q.select({ l: deliveryLine, productName: pname(deliveryLine.productId), uom: ucode(deliveryLine.uomId) }).from(deliveryLine).where(eq(deliveryLine.deliveryId, id)).orderBy(asc(deliveryLine.sortOrder));
    return { ...h.d, customerName: h.customerName, lines: lines.map((r) => ({ ...r.l, productName: r.productName, uom: r.uom })) };
  }

  /** Creates and posts a delivery: stock leaves the warehouse at its cost; the order advances. */
  async deliver(input: DeliveryInput) {
    let customerId = input.customerId;
    let warehouseId = input.warehouseId;
    let orderLines: Awaited<ReturnType<typeof this.get>>['lines'] = [];
    if (input.orderId) {
      const o = await this.get(input.orderId);
      if (!['confirmed', 'partially_delivered'].includes(o.status)) throw new DomainError('ORDER_NOT_DELIVERABLE', 'El pedido no está confirmado o ya fue despachado', 'business_rule');
      customerId = o.customerId; warehouseId = input.warehouseId ?? o.warehouseId; orderLines = o.lines;
    }
    if (!customerId || !warehouseId) throw new DomainError('VALIDATION', 'Indique cliente y bodega', 'validation', { issues: [{ path: 'customerId', message: 'Obligatorio' }] });
    await this.c.assertCustomer(customerId);
    const wh = await this.c.warehouse(warehouseId);
    await this.c.assertScope('sales.delivery.post', { branchId: wh.branchId, warehouseId: wh.id });
    const lines = input.lines.map((l) => {
      if (!input.orderId) {
        if (!l.productId || !l.uomId) throw new DomainError('VALIDATION', 'Indique producto y unidad', 'validation');
        return { ...l, productId: l.productId, uomId: l.uomId };
      }
      const ol = orderLines.find((x) => x.id === l.orderLineId);
      if (!ol) throw new DomainError('VALIDATION', 'La línea no pertenece al pedido', 'validation');
      if (dec(l.qty).greaterThan(ol.pendingDelivery)) throw new DomainError('OVER_DELIVERED', `${ol.productName}: se despachan ${dec(l.qty).toString()} pero quedan ${dec(ol.pendingDelivery).toString()}`, 'business_rule');
      return { ...l, productId: ol.productId, uomId: ol.uomId };
    });
    const id = newId();
    const number = await this.c.nextNumber(SALES_ENTITIES.delivery);
    await this.db.q.insert(delivery).values({
      id, companyId: this.db.companyId, docDate: input.docDate, customerId, warehouseId, orderId: input.orderId ?? null, shipTo: input.shipTo ?? null,
      carrierName: input.carrierName ?? null, carrierIdNumber: input.carrierIdNumber ?? null, vehiclePlate: input.vehiclePlate ?? null, notes: input.notes ?? null,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    const lineIds = lines.map(() => newId());
    await this.db.q.insert(deliveryLine).values(lines.map((l, i) => ({
      id: lineIds[i]!, companyId: this.db.companyId, deliveryId: id, sortOrder: i, orderLineId: l.orderLineId ?? null, productId: l.productId, uomId: l.uomId, qty: l.qty,
      lotCode: l.lotCode ?? null, serials: l.serials ?? null,
    })));
    const moves = await (await this.c.inventory()).postMoves({
      date: input.docDate, reason: 'delivery', sourceEntity: SALES_ENTITIES.delivery, sourceId: id, sourceNumber: number,
      moves: lines.map((l, i) => ({ productId: l.productId, warehouseId: wh.id, qty: dec(l.qty).negated().toString(), uomId: l.uomId, lotCode: l.lotCode, serials: l.serials, sourceLineId: lineIds[i] })),
    });
    for (const [i, l] of lines.entries()) {
      const cost = moves.filter((m) => m.sourceLineId === lineIds[i]).reduce((a, m) => a.plus(dec(m.totalCost).abs()), dec(0));
      await this.db.q.update(deliveryLine).set({ costAmount: cost.toString() }).where(eq(deliveryLine.id, lineIds[i]!));
      if (l.orderLineId) await this.db.q.update(orderLine).set({ qtyDelivered: sql`${orderLine.qtyDelivered} + ${l.qty}` }).where(eq(orderLine.id, l.orderLineId));
    }
    await this.db.q.update(delivery).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(delivery.id, id));
    if (input.orderId) await this.refreshStatus(input.orderId);
    const costTotal = moves.reduce((a, m) => a.plus(dec(m.totalCost).abs()), dec(0)).toString();
    await this.events.publish(DeliveryPosted, { aggregateId: id, payload: { deliveryId: id, number, customerId, orderId: input.orderId ?? null, costTotal } });
    return this.getDelivery(id);
  }

  async voidDelivery(id: string, reason: string) {
    const d = await this.getDelivery(id);
    if (d.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan despachos contabilizados', 'business_rule');
    if (d.lines.some((l) => dec(l.qtyInvoiced).greaterThan(0))) throw new DomainError('DELIVERY_INVOICED', 'El despacho ya fue facturado; anule primero la factura', 'business_rule');
    const today = await this.c.today();
    await (await this.c.inventory()).reverseSource(SALES_ENTITIES.delivery, id, today > d.docDate ? today : d.docDate, 'delivery_void');
    for (const l of d.lines.filter((x) => x.orderLineId)) await this.db.q.update(orderLine).set({ qtyDelivered: sql`${orderLine.qtyDelivered} - ${l.qty}` }).where(eq(orderLine.id, l.orderLineId!));
    await this.db.q.update(delivery).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(delivery.id, id));
    if (d.orderId) await this.refreshStatus(d.orderId);
    await this.events.publish(DeliveryVoided, { aggregateId: id, payload: { deliveryId: id, number: d.number!, reason } });
    return this.getDelivery(id);
  }
}
