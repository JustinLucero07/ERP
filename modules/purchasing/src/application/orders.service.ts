import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { coreTables, EntityHooks, EntityRegistry, EventBus, WorkflowService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { PURCHASING_ENTITIES, PurchaseOrderApproved } from '../contracts/index.js';
import { order, orderLine, request, requestLine, type OrderStatus } from '../infrastructure/schema.js';
import { PurchasingCommon } from './common.service.js';

export interface OrderInput {
  supplierId: string;
  warehouseId: string;
  docDate: string;
  expectedDate?: string | null;
  currency?: string;
  paymentTermsDays?: number;
  notes?: string | null;
  custom?: Record<string, unknown>;
  lines: Array<{ productId: string; description?: string | null; uomId: string; qty: string; unitPrice: string; discountPct?: string | null; taxId?: string | null }>;
}

export interface RequestInput {
  docDate: string;
  branchId: string;
  neededBy?: string | null;
  notes?: string | null;
  lines: Array<{ productId: string; uomId: string; qty: string; notes?: string | null }>;
}

const productName = sql<string>`(select p.name from inventory.product p where p.id = ${orderLine.productId})`;
const productCode = sql<string>`(select p.code from inventory.product p where p.id = ${orderLine.productId})`;
const uomCode = sql<string>`(select u.code from inventory.uom u where u.id = ${orderLine.uomId})`;

@Injectable()
export class OrdersService implements OnModuleInit {
  constructor(
    private readonly c: PurchasingCommon,
    private readonly entities: EntityRegistry,
    private readonly hooks: EntityHooks,
    private readonly workflows: WorkflowService,
    private readonly events: EventBus,
  ) {}

  private get db() { return this.c.db; }

  onModuleInit() {
    this.entities.register({
      entity: PURCHASING_ENTITIES.order, moduleCode: 'purchasing', label: 'Orden de compra',
      readPermission: 'purchasing.order.read', writePermission: 'purchasing.order.write',
      fields: [
        { key: 'number', label: 'Número', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'subtotal', label: 'Subtotal', type: 'money' },
        { key: 'currency', label: 'Moneda', type: 'text' }, { key: 'supplierName', label: 'Proveedor', type: 'text' }, { key: 'docDate', label: 'Fecha', type: 'date' },
        { key: 'status', label: 'Estado', type: 'select', options: ['draft', 'approved', 'partially_received', 'received', 'closed', 'cancelled'].map((v) => ({ value: v, label: v })) },
      ],
      load: (id) => this.record(id),
      effects: {
        approve: (id) => this.approve(id),
        cancel: async (id) => { await this.db.q.update(order).set({ status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: this.db.ctx.userId }).where(eq(order.id, id)); },
      },
      title: (r) => `OC ${r.number ?? ''} · ${r.supplierName ?? ''}`,
      link: (id) => `/purchasing/orders?id=${id}`,
    });
    this.entities.register({
      entity: PURCHASING_ENTITIES.request, moduleCode: 'purchasing', label: 'Solicitud de compra',
      readPermission: 'purchasing.request.read', writePermission: 'purchasing.request.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'status', label: 'Estado', type: 'text' }],
      load: async (id) => (await this.db.q.select().from(request).where(eq(request.id, id)))[0] ?? null,
      title: (r) => `Solicitud ${r.number ?? ''}`, link: (id) => `/purchasing/requests?id=${id}`,
    });
  }

  /** Plain data of an order for rules, workflow conditions and print templates. */
  async record(id: string) {
    const [h] = await this.db.q.select({ o: order, supplierName: coreTables.party.legalName, supplierTaxId: coreTables.party.idNumber, warehouseName: coreTables.warehouse.name })
      .from(order).innerJoin(coreTables.party, eq(coreTables.party.id, order.supplierId)).innerJoin(coreTables.warehouse, eq(coreTables.warehouse.id, order.warehouseId))
      .where(eq(order.id, id));
    if (!h) return null;
    const lines = await this.db.q.select({ l: orderLine, productName, productCode, uom: uomCode }).from(orderLine).where(eq(orderLine.orderId, id)).orderBy(asc(orderLine.sortOrder));
    return {
      ...h.o, supplierName: h.supplierName, supplierTaxId: h.supplierTaxId, warehouseName: h.warehouseName,
      lines: lines.map((r) => ({ ...r.l, productName: r.productName, productCode: r.productCode, uom: r.uom, pendingQty: dec(r.l.qty).minus(r.l.qtyReceived).toString() })),
    };
  }

  // ---------- orders ----------
  async list(q: { status?: string; supplierId?: string }) {
    const conds: SQL[] = [eq(order.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(order.status, q.status as OrderStatus));
    if (q.supplierId) conds.push(eq(order.supplierId, q.supplierId));
    const rows = await this.db.q.select({
      id: order.id, number: order.number, docDate: order.docDate, status: order.status, total: order.total, currency: order.currency,
      supplierId: order.supplierId, supplierName: coreTables.party.legalName, expectedDate: order.expectedDate,
    }).from(order).innerJoin(coreTables.party, eq(coreTables.party.id, order.supplierId)).where(and(...conds)).orderBy(desc(order.id)).limit(300);
    const states = await this.workflows.statesOf(PURCHASING_ENTITIES.order, rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, approval: states.get(r.id) ?? null }));
  }

  async get(id: string) {
    const r = await this.record(id);
    if (!r) throw notFound('Orden de compra', id);
    return r;
  }

  async save(id: string | null, input: OrderInput) {
    const supplier = await this.c.assertSupplier(input.supplierId);
    const wh = await this.c.warehouse(input.warehouseId);
    await this.c.assertScope('purchasing.order.write', { branchId: wh.branchId, warehouseId: wh.id });
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const products = await (await this.c.inventory()).getProducts([...new Set(input.lines.map((l) => l.productId))]);
    for (const l of input.lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p) throw new DomainError('VALIDATION', 'Producto inexistente', 'validation', { issues: [{ path: 'lines', message: 'Producto inexistente' }] });
      if (!p.uoms.some((u) => u.uomId === l.uomId)) throw new DomainError('UOM_NOT_ALLOWED', `Unidad no válida para ${p.name}`, 'validation');
    }
    const priced = await this.c.price(input.lines);
    const currency = input.currency ?? supplier.currency ?? (await this.c.company()).baseCurrency;
    const exchangeRate = await this.c.exchangeRate(currency, input.docDate);
    const header = {
      supplierId: input.supplierId, warehouseId: wh.id, branchId: wh.branchId, docDate: input.docDate, expectedDate: input.expectedDate ?? null,
      currency, exchangeRate, paymentTermsDays: input.paymentTermsDays ?? supplier.paymentTermsDays, notes: input.notes ?? null,
      subtotal: priced.totals.subtotal, discount: priced.totals.discount, taxTotal: priced.totals.taxTotal, total: priced.totals.total,
    };
    const docId = id ?? newId();
    if (id) {
      const current = await this.get(id);
      if (current.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan órdenes en borrador', 'business_rule');
      const wf = await this.workflows.status(PURCHASING_ENTITIES.order, id);
      if (wf?.pendingApproval) throw new DomainError('APPROVAL_PENDING', 'La orden está en aprobación; no se puede modificar', 'business_rule');
      const hooks = await this.hooks.beforeSave(PURCHASING_ENTITIES.order, { record: { ...current, ...header }, customInput: input.custom, existingCustom: current.custom, isNew: false });
      await this.db.q.update(order).set({ ...header, custom: hooks.custom, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId, version: sql`${order.version} + 1` }).where(eq(order.id, id));
      await this.db.q.delete(orderLine).where(eq(orderLine.orderId, id));
    } else {
      const hooks = await this.hooks.beforeSave(PURCHASING_ENTITIES.order, { record: { id: docId, ...header }, customInput: input.custom, isNew: true });
      const number = await this.c.nextNumber(PURCHASING_ENTITIES.order);
      await this.db.q.insert(order).values({ id: docId, companyId: this.db.companyId, number, ...header, custom: hooks.custom, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(orderLine).values(input.lines.map((l, i) => ({
      id: newId(), companyId: this.db.companyId, orderId: docId, sortOrder: i, productId: l.productId, description: l.description ?? null, uomId: l.uomId,
      qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct ?? '0', taxId: l.taxId ?? null,
      subtotal: priced.lines[i]!.subtotal, taxAmount: priced.lines[i]!.taxTotal, total: priced.lines[i]!.total,
    })));
    if (!id) await this.hooks.afterCreate(PURCHASING_ENTITIES.order, docId, (await this.record(docId))!);
    return this.get(docId);
  }

  /**
   * Sends the order for approval. With an active workflow the "approve" transition is executed (it may open an
   * approval request depending on the amount); without one, users with purchasing.order.approve approve directly.
   */
  async confirm(id: string, comment?: string) {
    const o = await this.get(id);
    if (o.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La orden ya fue confirmada', 'business_rule');
    await this.c.assertSupplier(o.supplierId, { requireApproved: true });
    const wf = await this.workflows.status(PURCHASING_ENTITIES.order, id);
    if (wf) return this.workflows.transition(PURCHASING_ENTITIES.order, id, 'approve', comment);
    if (!(await this.c.can('purchasing.order.approve'))) throw new DomainError('FORBIDDEN', 'No tiene permiso para aprobar órdenes', 'forbidden');
    await this.approve(id);
    return { status: 'done' as const, state: 'approved', warnings: [] as string[] };
  }

  /** Workflow effect: the order becomes a commitment that can be received. */
  async approve(id: string) {
    const o = await this.get(id);
    if (o.status !== 'draft') return;
    await this.c.assertSupplier(o.supplierId, { requireApproved: true });
    await this.db.q.update(order).set({ status: 'approved', approvedAt: new Date().toISOString(), approvedBy: this.db.ctx.userId }).where(eq(order.id, id));
    await this.events.publish(PurchaseOrderApproved, { aggregateId: id, payload: { orderId: id, number: o.number!, supplierId: o.supplierId, total: dec(o.total).toString(), currency: o.currency } });
  }

  async cancel(id: string, reason: string) {
    const o = await this.get(id);
    if (['cancelled', 'closed', 'received'].includes(o.status)) throw new DomainError('INVALID_STATUS', 'La orden no se puede anular en su estado actual', 'business_rule');
    if (o.lines.some((l) => dec(l.qtyReceived).greaterThan(0))) throw new DomainError('ORDER_HAS_RECEIPTS', 'La orden tiene recepciones; ciérrela en lugar de anularla', 'business_rule');
    await this.db.q.update(order).set({ status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: this.db.ctx.userId, cancelReason: reason }).where(eq(order.id, id));
    return this.get(id);
  }

  /** Closes a partially received order: the remaining quantities will not be received. */
  async close(id: string) {
    const o = await this.get(id);
    if (!['approved', 'partially_received'].includes(o.status)) throw new DomainError('INVALID_STATUS', 'Solo se cierran órdenes aprobadas o parcialmente recibidas', 'business_rule');
    await this.db.q.update(order).set({ status: 'closed', updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(order.id, id));
    return this.get(id);
  }

  /** Recomputes the fulfillment status from received quantities (after receipts or their reversal). */
  async refreshStatus(id: string) {
    const o = await this.get(id);
    if (!['approved', 'partially_received', 'received'].includes(o.status)) return;
    const anyReceived = o.lines.some((l) => dec(l.qtyReceived).greaterThan(0));
    const all = o.lines.every((l) => dec(l.qtyReceived).greaterThanOrEqualTo(l.qty));
    const status: OrderStatus = all ? 'received' : anyReceived ? 'partially_received' : 'approved';
    if (status !== o.status) await this.db.q.update(order).set({ status }).where(eq(order.id, id));
  }

  // ---------- requests ----------
  listRequests() {
    return this.db.q.select().from(request).where(eq(request.companyId, this.db.companyId)).orderBy(desc(request.id)).limit(300);
  }

  async getRequest(id: string) {
    const [h] = await this.db.q.select().from(request).where(eq(request.id, id));
    if (!h) throw notFound('Solicitud', id);
    const lines = await this.db.q.select({
      l: requestLine, productName: sql<string>`(select p.name from inventory.product p where p.id = ${requestLine.productId})`,
      uom: sql<string>`(select u.code from inventory.uom u where u.id = ${requestLine.uomId})`,
    }).from(requestLine).where(eq(requestLine.requestId, id)).orderBy(asc(requestLine.sortOrder));
    return { ...h, lines: lines.map((r) => ({ ...r.l, productName: r.productName, uom: r.uom })) };
  }

  async saveRequest(id: string | null, input: RequestInput) {
    await this.c.assertScope('purchasing.request.write', { branchId: input.branchId });
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const docId = id ?? newId();
    const header = { docDate: input.docDate, branchId: input.branchId, neededBy: input.neededBy ?? null, notes: input.notes ?? null };
    if (id) {
      const r = await this.getRequest(id);
      if (r.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan solicitudes en borrador', 'business_rule');
      await this.db.q.update(request).set({ ...header, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(request.id, id));
      await this.db.q.delete(requestLine).where(eq(requestLine.requestId, id));
    } else {
      const number = await this.c.nextNumber(PURCHASING_ENTITIES.request);
      await this.db.q.insert(request).values({ id: docId, companyId: this.db.companyId, number, ...header, requestedBy: this.db.ctx.userId, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(requestLine).values(input.lines.map((l, i) => ({ id: newId(), companyId: this.db.companyId, requestId: docId, sortOrder: i, productId: l.productId, uomId: l.uomId, qty: l.qty, notes: l.notes ?? null })));
    return this.getRequest(docId);
  }

  async setRequestStatus(id: string, action: 'submit' | 'approve' | 'reject' | 'cancel', comment?: string) {
    const r = await this.getRequest(id);
    const allowed: Record<typeof action, string[]> = { submit: ['draft'], approve: ['submitted'], reject: ['submitted'], cancel: ['draft', 'submitted', 'approved'] };
    if (!allowed[action].includes(r.status)) throw new DomainError('INVALID_STATUS', 'Acción no disponible en el estado actual', 'business_rule');
    if (action === 'approve' || action === 'reject') {
      if (!(await this.c.can('purchasing.request.approve'))) throw new DomainError('FORBIDDEN', 'No tiene permiso para aprobar solicitudes', 'forbidden');
      if (r.requestedBy === this.db.ctx.userId) throw new DomainError('SELF_APPROVAL', 'No puede aprobar su propia solicitud', 'forbidden');
      if (action === 'reject' && !comment?.trim()) throw new DomainError('COMMENT_REQUIRED', 'Indique el motivo del rechazo', 'validation', { issues: [{ path: 'comment', message: 'Obligatorio' }] });
    }
    const status = { submit: 'submitted', approve: 'approved', reject: 'rejected', cancel: 'cancelled' }[action] as typeof r.status;
    await this.db.q.update(request).set({
      status, ...(action === 'approve' || action === 'reject' ? { decidedBy: this.db.ctx.userId, decidedAt: new Date().toISOString(), decisionComment: comment ?? null } : {}),
    }).where(eq(request.id, id));
    return this.getRequest(id);
  }

  /** Converts an approved request into a draft purchase order (prices from the last purchase cost). */
  async requestToOrder(id: string, input: { supplierId: string; warehouseId: string; docDate: string }) {
    const r = await this.getRequest(id);
    if (r.status !== 'approved') throw new DomainError('INVALID_STATUS', 'Solo se convierten solicitudes aprobadas', 'business_rule');
    const products = await (await this.c.inventory()).getProducts(r.lines.map((l) => l.productId));
    const o = await this.save(null, {
      supplierId: input.supplierId, warehouseId: input.warehouseId, docDate: input.docDate, notes: `Desde solicitud ${r.number}`,
      lines: r.lines.map((l) => {
        const p = products.find((x) => x.id === l.productId)!;
        const factor = p.uoms.find((u) => u.uomId === l.uomId)?.factor ?? '1';
        return { productId: l.productId, uomId: l.uomId, qty: dec(l.qty).toString(), unitPrice: dec(p.lastPurchaseCost ?? 0).times(factor).toDecimalPlaces(6).toString(), taxId: p.purchaseTaxId };
      }),
    });
    await this.db.q.update(order).set({ requestId: id }).where(eq(order.id, o.id));
    await this.db.q.update(request).set({ status: 'ordered' }).where(eq(request.id, id));
    return this.get(o.id);
  }
}
