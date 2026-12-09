import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { coreTables, EntityHooks, EntityRegistry, EventBus } from '@erp/core';
import { dec, Decimal, DomainError, newId, notFound } from '@erp/kernel';
import { CreditNoteIssued, DebitNoteIssued, DebitNoteVoided, SALES_ENTITIES, SalesInvoiceIssued, SalesInvoiceVoided } from '../contracts/index.js';
import { creditNote, creditNoteLine, creditNoteTax, debitNote, debitNoteLine, debitNoteTax, deliveryLine, invoice, invoiceLine, invoiceTax, orderLine, type PaymentMethod } from '../infrastructure/schema.js';
import { SalesCommon } from './common.service.js';
import { SalesOrdersService } from './orders.service.js';

export interface InvoiceInput {
  customerId: string;
  branchId: string;
  warehouseId?: string | null;
  docDate: string;
  paymentMethod?: PaymentMethod;
  paymentTermsDays?: number;
  currency?: string;
  orderId?: string | null;
  notes?: string | null;
  custom?: Record<string, unknown>;
  lines: Array<{ productId?: string | null; description?: string | null; uomId?: string | null; qty: string; unitPrice?: string | null; discountPct?: string | null; taxIds?: string[] | null; orderLineId?: string | null; deliveryLineId?: string | null }>;
}
export interface DebitNoteInput {
  invoiceId: string;
  docDate: string;
  reason: string;
  /** taxIds default to the VAT of the invoice (a charge follows the tax treatment of the sale it modifies) */
  lines: Array<{ description: string; amount: string; taxIds?: string[] | null }>;
}
export interface CreditNoteInput {
  invoiceId: string;
  docDate: string;
  reason: string;
  returnStock?: boolean;
  lines: Array<{ invoiceLineId: string; qty: string; unitPrice?: string | null }>;
}

@Injectable()
export class SalesInvoicesService implements OnModuleInit {
  constructor(private readonly c: SalesCommon, private readonly orders: SalesOrdersService, private readonly entities: EntityRegistry, private readonly hooks: EntityHooks, private readonly events: EventBus) {}
  private get db() { return this.c.db; }

  onModuleInit() {
    this.entities.register({
      entity: SALES_ENTITIES.invoice, moduleCode: 'sales', label: 'Factura de venta', readPermission: 'sales.invoice.read', writePermission: 'sales.invoice.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'customerName', label: 'Cliente', type: 'text' },
        { key: 'paymentMethod', label: 'Forma de pago', type: 'select', options: ['cash', 'transfer', 'check', 'card', 'credit', 'other'].map((v) => ({ value: v, label: v })) }],
      load: async (id) => this.getInvoice(id).catch(() => null), title: (r) => `Factura ${r.number ?? 'borrador'} · ${r.customerName ?? ''}`, link: (id) => `/sales/invoices?id=${id}`,
    });
    this.entities.register({
      entity: SALES_ENTITIES.debitNote, moduleCode: 'sales', label: 'Nota de débito', readPermission: 'sales.invoice.read', writePermission: 'sales.invoice.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'reason', label: 'Motivo', type: 'text' }],
      load: async (id) => this.getDebitNote(id).catch(() => null), title: (r) => `Nota de débito ${r.number ?? ''}`, link: (id) => `/sales/debit-notes?id=${id}`,
    });
    this.entities.register({
      entity: SALES_ENTITIES.creditNote, moduleCode: 'sales', label: 'Nota de crédito', readPermission: 'sales.invoice.read', writePermission: 'sales.invoice.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }],
      load: async (id) => this.getCreditNote(id).catch(() => null), title: (r) => `Nota de crédito ${r.number ?? ''}`, link: (id) => `/sales/credit-notes?id=${id}`,
    });
  }

  // ---------- invoices ----------
  listInvoices(q: { status?: string; customerId?: string; open?: boolean }) {
    const conds: SQL[] = [eq(invoice.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(invoice.status, q.status as 'draft'));
    if (q.customerId) conds.push(eq(invoice.customerId, q.customerId));
    if (q.open) conds.push(and(eq(invoice.status, 'posted'), gt(invoice.balance, '0'))!);
    return this.db.q.select({ id: invoice.id, number: invoice.number, docDate: invoice.docDate, dueDate: invoice.dueDate, status: invoice.status, total: invoice.total,
      balance: invoice.balance, paymentStatus: invoice.paymentStatus, paymentMethod: invoice.paymentMethod, currency: invoice.currency, customerId: invoice.customerId, customerName: coreTables.party.legalName })
      .from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.customerId)).where(and(...conds)).orderBy(desc(invoice.id)).limit(300);
  }

  async getInvoice(id: string) {
    const [h] = await this.db.q.select({ i: invoice, customerName: coreTables.party.legalName, customerIdNumber: coreTables.party.idNumber }).from(invoice)
      .innerJoin(coreTables.party, eq(coreTables.party.id, invoice.customerId)).where(eq(invoice.id, id));
    if (!h) throw notFound('Factura', id);
    const lines = await this.db.q.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, id)).orderBy(asc(invoiceLine.sortOrder));
    const taxes = await this.db.q.select().from(invoiceTax).where(eq(invoiceTax.invoiceId, id));
    return { ...h.i, customerName: h.customerName, customerIdNumber: h.customerIdNumber, lines, taxes: taxes.filter((t) => !t.lineId), lineTaxes: taxes.filter((t) => t.lineId) };
  }

  /** Draft invoice prefilled from an order: delivered-but-not-invoiced quantities, or all pending if nothing was delivered. */
  async draftFromOrder(orderId: string, docDate: string) {
    const o = await this.orders.get(orderId);
    if (!['confirmed', 'partially_delivered', 'delivered'].includes(o.status)) throw new DomainError('ORDER_NOT_INVOICEABLE', 'El pedido no está confirmado o ya fue facturado', 'business_rule');
    const delivered = await this.db.q.select().from(deliveryLine)
      .where(and(inArray(deliveryLine.orderLineId, o.lines.map((l) => l.id)), sql`${deliveryLine.qty} > ${deliveryLine.qtyInvoiced}`,
        sql`exists (select 1 from sales.delivery d where d.id = ${deliveryLine.deliveryId} and d.status = 'posted')`));
    const lines = delivered.length
      ? delivered.map((d) => { const ol = o.lines.find((l) => l.id === d.orderLineId)!; return { productId: ol.productId, description: ol.description ?? ol.productName, uomId: ol.uomId, qty: dec(d.qty).minus(d.qtyInvoiced).toString(), unitPrice: ol.unitPrice, discountPct: ol.discountPct, taxIds: ol.taxIds, orderLineId: ol.id, deliveryLineId: d.id }; })
      : o.lines.filter((l) => dec(l.pendingInvoice).greaterThan(0)).map((ol) => ({ productId: ol.productId, description: ol.description ?? ol.productName, uomId: ol.uomId, qty: ol.pendingInvoice, unitPrice: ol.unitPrice, discountPct: ol.discountPct, taxIds: ol.taxIds, orderLineId: ol.id }));
    if (!lines.length) throw new DomainError('NOTHING_TO_INVOICE', 'El pedido no tiene saldo por facturar', 'business_rule');
    return this.saveInvoice(null, { customerId: o.customerId, branchId: o.branchId, warehouseId: o.warehouseId, docDate, orderId, paymentTermsDays: o.paymentTermsDays,
      paymentMethod: o.paymentTermsDays > 0 ? 'credit' : 'cash', currency: o.currency, lines });
  }

  async saveInvoice(id: string | null, input: InvoiceInput) {
    const customer = await this.c.assertCustomer(input.customerId);
    await this.c.assertScope('sales.invoice.write', { branchId: input.branchId });
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const productIds = [...new Set(input.lines.map((l) => l.productId).filter((x): x is string => Boolean(x)))];
    const products = productIds.length ? await (await this.c.inventory()).getProducts(productIds) : [];
    const lines = [];
    for (const l of input.lines) {
      const p = products.find((x) => x.id === l.productId);
      if (l.productId && !p) throw new DomainError('VALIDATION', 'Producto inexistente', 'validation');
      const uomId = l.uomId ?? p?.baseUomId ?? null;
      const unitPrice = l.unitPrice ?? (p && uomId ? (await this.c.resolvePrice(input.customerId, p.id, uomId, l.qty)).price : '0');
      lines.push({ ...l, uomId, unitPrice, code: p?.code ?? null, description: l.description ?? p?.name ?? 'Servicio', taxIds: l.taxIds ?? (p?.saleTaxId ? [p.saleTaxId] : []) });
    }
    if (lines.some((l) => l.productId && products.find((p) => p.id === l.productId)!.type !== 'service' && !l.deliveryLineId) && !input.warehouseId) {
      throw new DomainError('VALIDATION', 'Indique la bodega de la que sale la mercadería', 'validation', { issues: [{ path: 'warehouseId', message: 'Obligatorio' }] });
    }
    const priced = await this.c.price(lines);
    const currency = input.currency ?? (await this.c.company()).baseCurrency;
    const terms = input.paymentTermsDays ?? customer.paymentTermsDays;
    const header = {
      customerId: input.customerId, branchId: input.branchId, warehouseId: input.warehouseId ?? null, docDate: input.docDate, dueDate: this.c.addDays(input.docDate, terms),
      paymentTermsDays: terms, paymentMethod: input.paymentMethod ?? (terms > 0 ? 'credit' as const : 'cash' as const), currency,
      exchangeRate: await this.c.exchangeRate(currency, input.docDate), orderId: input.orderId ?? null, notes: input.notes ?? null,
      subtotal: priced.totals.subtotal, discount: priced.totals.discount, taxTotal: priced.totals.taxTotal, total: priced.totals.total, balance: priced.totals.total,
    };
    const docId = id ?? newId();
    if (id) {
      const cur = await this.getInvoice(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan facturas en borrador', 'business_rule');
      const hooks = await this.hooks.beforeSave(SALES_ENTITIES.invoice, { record: { ...cur, ...header }, customInput: input.custom, existingCustom: cur.custom, isNew: false });
      await this.db.q.update(invoice).set({ ...header, custom: hooks.custom, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(invoice.id, id));
      await this.db.q.delete(invoiceTax).where(eq(invoiceTax.invoiceId, id));
      await this.db.q.delete(invoiceLine).where(eq(invoiceLine.invoiceId, id));
    } else {
      const hooks = await this.hooks.beforeSave(SALES_ENTITIES.invoice, { record: { id: docId, ...header }, customInput: input.custom, isNew: true });
      await this.db.q.insert(invoice).values({ id: docId, companyId: this.db.companyId, ...header, custom: hooks.custom, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    const lineIds = lines.map(() => newId());
    await this.db.q.insert(invoiceLine).values(lines.map((l, i) => ({
      id: lineIds[i]!, companyId: this.db.companyId, invoiceId: docId, sortOrder: i, productId: l.productId ?? null, code: l.code, description: l.description, uomId: l.uomId,
      qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct ?? '0', discount: priced.lines[i]!.discount, taxIds: l.taxIds, subtotal: priced.lines[i]!.subtotal,
      taxAmount: priced.lines[i]!.taxTotal, total: priced.lines[i]!.total, orderLineId: l.orderLineId ?? null, deliveryLineId: l.deliveryLineId ?? null,
    })));
    const taxRows = [
      ...priced.lines.flatMap((r, i) => r.taxes.map((t) => ({ ...t, lineId: lineIds[i]! }))),
      ...priced.totals.taxes.map((t) => ({ ...t, lineId: null })),
    ];
    if (taxRows.length) await this.db.q.insert(invoiceTax).values(taxRows.map((t) => ({ id: newId(), companyId: this.db.companyId, invoiceId: docId, lineId: t.lineId, taxId: t.taxId, code: t.code, rate: t.rate, base: t.base, amount: t.amount })));
    return this.getInvoice(docId);
  }

  /**
   * Issues the invoice in ONE transaction: fiscal number from the branch series, credit control, stock out for
   * goods not delivered before (cost of sales captured), order and delivery quantities, receivable opened and
   * `sales.invoice.issued` published (the localization signs and sends it to the tax authority asynchronously).
   */
  async issue(id: string) {
    const inv = await this.getInvoice(id);
    await this.c.assertScope('sales.invoice.post', { branchId: inv.branchId });
    if (inv.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La factura ya fue emitida', 'business_rule');
    await this.c.checkCredit(inv.customerId, inv.total, inv.paymentMethod === 'credit');
    const number = await this.c.nextNumber(SALES_ENTITIES.invoice, inv.branchId, inv.docDate);

    // goods not delivered before leave the warehouse now
    const products = await (await this.c.inventory()).getProducts(inv.lines.map((l) => l.productId).filter((x): x is string => Boolean(x)));
    const toMove = inv.lines.filter((l) => l.productId && !l.deliveryLineId && products.find((p) => p.id === l.productId)?.type !== 'service');
    const moves = toMove.length ? await (await this.c.inventory()).postMoves({
      date: inv.docDate, reason: 'delivery', sourceEntity: SALES_ENTITIES.invoice, sourceId: id, sourceNumber: number,
      moves: toMove.map((l) => ({ productId: l.productId!, warehouseId: inv.warehouseId!, qty: dec(l.qty).negated().toString(), uomId: l.uomId ?? undefined, sourceLineId: l.id })),
    }) : [];
    let costTotal = dec(0);
    for (const l of inv.lines) {
      let cost = dec(0);
      if (l.deliveryLineId) {
        const [dl] = await this.db.q.select().from(deliveryLine).where(eq(deliveryLine.id, l.deliveryLineId)).for('update');
        if (!dl || dec(l.qty).greaterThan(dec(dl.qty).minus(dl.qtyInvoiced))) throw new DomainError('OVER_INVOICED', `${l.description}: se factura más de lo despachado`, 'business_rule');
        cost = dec(dl.costAmount ?? 0).times(l.qty).dividedBy(dl.qty).toDecimalPlaces(6);
        await this.db.q.update(deliveryLine).set({ qtyInvoiced: sql`${deliveryLine.qtyInvoiced} + ${l.qty}` }).where(eq(deliveryLine.id, dl.id));
      } else {
        cost = moves.filter((m) => m.sourceLineId === l.id).reduce((a, m) => a.plus(dec(m.totalCost).abs()), dec(0));
      }
      if (l.orderLineId) await this.db.q.update(orderLine).set({ qtyInvoiced: sql`${orderLine.qtyInvoiced} + ${l.qty}` }).where(eq(orderLine.id, l.orderLineId));
      if (l.productId) await this.db.q.update(invoiceLine).set({ costAmount: cost.toString() }).where(eq(invoiceLine.id, l.id));
      costTotal = costTotal.plus(cost);
    }
    await this.db.q.update(invoice).set({ status: 'posted', number, costTotal: costTotal.toString(), balance: inv.total, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(invoice.id, id));
    if (inv.orderId) await this.orders.refreshStatus(inv.orderId);

    const snapshot = await this.c.snapshot({
      kind: 'invoice', documentId: id, number, date: inv.docDate, dueDate: inv.dueDate, currency: inv.currency, branchId: inv.branchId, customerId: inv.customerId,
      subtotal: inv.subtotal, discount: inv.discount, taxTotal: inv.taxTotal, total: inv.total, paymentMethod: inv.paymentMethod, paymentTermsDays: inv.paymentTermsDays,
      lines: inv.lines, lineTaxes: [...inv.lineTaxes, ...inv.taxes], modifies: null, reason: null,
    });
    await this.events.publish(SalesInvoiceIssued, { aggregateId: id, payload: { invoiceId: id, customerId: inv.customerId, costTotal: costTotal.toString(), snapshot } });
    return this.getInvoice(id);
  }

  async voidInvoice(id: string, reason: string) {
    const inv = await this.getInvoice(id);
    await this.c.assertScope('sales.invoice.post', { branchId: inv.branchId });
    if (inv.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan facturas emitidas', 'business_rule');
    if (dec(inv.paidAmount).greaterThan(0) || dec(inv.creditedAmount).greaterThan(0) || dec(inv.debitedAmount).greaterThan(0)) {
      throw new DomainError('INVOICE_HAS_MOVEMENTS', 'La factura tiene cobros, notas de crédito o de débito; anúlelos primero', 'business_rule');
    }
    const today = await this.c.today();
    await (await this.c.inventory()).reverseSource(SALES_ENTITIES.invoice, id, today > inv.docDate ? today : inv.docDate, 'delivery_void');
    for (const l of inv.lines) {
      if (l.deliveryLineId) await this.db.q.update(deliveryLine).set({ qtyInvoiced: sql`${deliveryLine.qtyInvoiced} - ${l.qty}` }).where(eq(deliveryLine.id, l.deliveryLineId));
      if (l.orderLineId) await this.db.q.update(orderLine).set({ qtyInvoiced: sql`${orderLine.qtyInvoiced} - ${l.qty}` }).where(eq(orderLine.id, l.orderLineId));
    }
    await this.db.q.update(invoice).set({ status: 'voided', balance: '0', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(invoice.id, id));
    if (inv.orderId) await this.orders.refreshStatus(inv.orderId);
    await this.events.publish(SalesInvoiceVoided, { aggregateId: id, payload: { invoiceId: id, number: inv.number!, reason } });
    return this.getInvoice(id);
  }

  // ---------- debit notes ----------
  listDebitNotes(q: { invoiceId?: string } = {}) {
    const conds: SQL[] = [eq(debitNote.companyId, this.db.companyId)];
    if (q.invoiceId) conds.push(eq(debitNote.invoiceId, q.invoiceId));
    return this.db.q.select({ id: debitNote.id, number: debitNote.number, docDate: debitNote.docDate, status: debitNote.status, total: debitNote.total, reason: debitNote.reason,
      invoiceId: debitNote.invoiceId, invoiceNumber: invoice.number, customerName: coreTables.party.legalName })
      .from(debitNote).innerJoin(coreTables.party, eq(coreTables.party.id, debitNote.customerId)).innerJoin(invoice, eq(invoice.id, debitNote.invoiceId))
      .where(and(...conds)).orderBy(desc(debitNote.id)).limit(300);
  }

  async getDebitNote(id: string) {
    const [h] = await this.db.q.select({ n: debitNote, customerName: coreTables.party.legalName, invoiceNumber: invoice.number }).from(debitNote)
      .innerJoin(coreTables.party, eq(coreTables.party.id, debitNote.customerId)).innerJoin(invoice, eq(invoice.id, debitNote.invoiceId)).where(eq(debitNote.id, id));
    if (!h) throw notFound('Nota de débito', id);
    const lines = await this.db.q.select().from(debitNoteLine).where(eq(debitNoteLine.debitNoteId, id)).orderBy(asc(debitNoteLine.sortOrder));
    const taxes = await this.db.q.select().from(debitNoteTax).where(eq(debitNoteTax.debitNoteId, id));
    return { ...h.n, customerName: h.customerName, invoiceNumber: h.invoiceNumber, lines, taxes: taxes.filter((t) => !t.lineId), lineTaxes: taxes.filter((t) => t.lineId) };
  }

  /**
   * Issues a debit note on an invoice (interest for late payment, collection costs, price corrections). It raises the
   * invoice balance, so it is collected and aged together with the invoice it modifies.
   */
  async issueDebitNote(input: DebitNoteInput) {
    const inv = await this.getInvoice(input.invoiceId);
    await this.c.assertScope('sales.invoice.post', { branchId: inv.branchId });
    if (inv.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se emiten notas de débito sobre facturas emitidas', 'business_rule');
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos un cargo', 'validation');
    if (input.docDate < inv.docDate) throw new DomainError('VALIDATION', 'La nota de débito no puede ser anterior a la factura', 'validation', { issues: [{ path: 'docDate', message: 'Anterior a la factura' }] });
    const invoiceVat = [...new Set(inv.lines.flatMap((l) => l.taxIds))];
    const priced = await this.c.price(input.lines.map((l) => ({ qty: '1', unitPrice: l.amount, discountPct: '0', taxIds: l.taxIds ?? invoiceVat.slice(0, 1) })));
    const id = newId();
    await this.ensureNumbering(SALES_ENTITIES.debitNote);
    const number = await this.c.nextNumber(SALES_ENTITIES.debitNote, inv.branchId, input.docDate);
    const total = dec(priced.totals.total);
    await this.db.q.insert(debitNote).values({
      id, companyId: this.db.companyId, branchId: inv.branchId, invoiceId: inv.id, customerId: inv.customerId, docDate: input.docDate, reason: input.reason, currency: inv.currency,
      subtotal: priced.totals.subtotal, taxTotal: priced.totals.taxTotal, total: priced.totals.total, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    const lineIds = input.lines.map(() => newId());
    await this.db.q.insert(debitNoteLine).values(input.lines.map((l, i) => ({
      id: lineIds[i]!, companyId: this.db.companyId, debitNoteId: id, sortOrder: i, description: l.description, amount: l.amount,
      taxIds: l.taxIds ?? invoiceVat.slice(0, 1), subtotal: priced.lines[i]!.subtotal, taxAmount: priced.lines[i]!.taxTotal, total: priced.lines[i]!.total,
    })));
    const taxRows = [...priced.lines.flatMap((r, i) => r.taxes.map((t) => ({ ...t, lineId: lineIds[i]! as string | null }))), ...priced.totals.taxes.map((t) => ({ ...t, lineId: null }))];
    if (taxRows.length) await this.db.q.insert(debitNoteTax).values(taxRows.map((t) => ({ id: newId(), companyId: this.db.companyId, debitNoteId: id, lineId: t.lineId, taxId: t.taxId, code: t.code, rate: t.rate, base: t.base, amount: t.amount })));
    await this.moveInvoiceBalance(inv.id, total);
    await this.db.q.update(debitNote).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(debitNote.id, id));

    const dn = await this.getDebitNote(id);
    const snapshot = await this.c.snapshot({
      kind: 'debit_note', documentId: id, number, date: input.docDate, dueDate: inv.dueDate, currency: inv.currency, branchId: inv.branchId, customerId: inv.customerId,
      subtotal: dn.subtotal, discount: '0', taxTotal: dn.taxTotal, total: dn.total, paymentMethod: inv.paymentMethod, paymentTermsDays: inv.paymentTermsDays,
      lines: dn.lines.map((l) => ({ id: l.id, productId: null, code: null, description: l.description, qty: '1', unitPrice: l.amount, discount: '0', subtotal: l.subtotal })),
      lineTaxes: [...dn.lineTaxes, ...dn.taxes], modifies: { documentId: inv.id, number: inv.number!, date: inv.docDate }, reason: input.reason,
    });
    await this.events.publish(DebitNoteIssued, { aggregateId: id, payload: { debitNoteId: id, invoiceId: inv.id, customerId: inv.customerId, snapshot } });
    return dn;
  }

  /** Voids a debit note while its charge is still unpaid (the invoice balance must cover it). */
  async voidDebitNote(id: string, reason: string) {
    const dn = await this.getDebitNote(id);
    await this.c.assertScope('sales.invoice.post', { branchId: dn.branchId });
    if (dn.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan notas de débito emitidas', 'business_rule');
    const inv = await this.getInvoice(dn.invoiceId);
    if (dec(inv.balance).lessThan(dn.total)) throw new DomainError('DEBIT_NOTE_COLLECTED', 'La nota de débito ya fue cobrada; anule primero el cobro', 'business_rule');
    await this.moveInvoiceBalance(inv.id, dec(dn.total).negated());
    await this.db.q.update(debitNote).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(debitNote.id, id));
    await this.events.publish(DebitNoteVoided, { aggregateId: id, payload: { debitNoteId: id, invoiceId: inv.id, number: dn.number!, reason } });
    return this.getDebitNote(id);
  }

  private async moveInvoiceBalance(invoiceId: string, delta: Decimal) {
    const inv = await this.getInvoice(invoiceId);
    const debited = dec(inv.debitedAmount).plus(delta);
    const balance = dec(inv.balance).plus(delta);
    const settled = dec(inv.paidAmount).plus(inv.creditedAmount);
    await this.db.q.update(invoice).set({ debitedAmount: debited.toString(), balance: balance.toString(),
      paymentStatus: balance.lessThanOrEqualTo(0) ? 'paid' : settled.greaterThan(0) ? 'partial' : 'open' }).where(eq(invoice.id, invoiceId));
  }

  /** Fiscal series per branch for documents added after the company was created (idempotent). */
  private async ensureNumbering(entity: string) {
    if (await this.c.numbering.typeForEntity(entity)) return;
    const t = await this.c.numbering.createType({ entity, code: 'VEN-ND', name: 'Nota de débito' });
    const branches = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.companyId, this.db.companyId));
    for (const b of branches.filter((x) => !x.deletedAt)) {
      await this.c.numbering.createSeries(t.id, { code: `${b.code}-001`, branchId: b.id, emissionPoint: '001', pattern: '{branch}-{point}-{seq:9}', isDefault: true, gapless: true });
    }
  }

  // ---------- credit notes ----------
  listCreditNotes() {
    return this.db.q.select({ id: creditNote.id, number: creditNote.number, docDate: creditNote.docDate, status: creditNote.status, total: creditNote.total, reason: creditNote.reason,
      invoiceId: creditNote.invoiceId, customerName: coreTables.party.legalName, unapplied: creditNote.unapplied })
      .from(creditNote).innerJoin(coreTables.party, eq(coreTables.party.id, creditNote.customerId)).where(eq(creditNote.companyId, this.db.companyId)).orderBy(desc(creditNote.id)).limit(300);
  }

  async getCreditNote(id: string) {
    const [h] = await this.db.q.select({ n: creditNote, customerName: coreTables.party.legalName, invoiceNumber: invoice.number }).from(creditNote)
      .innerJoin(coreTables.party, eq(coreTables.party.id, creditNote.customerId)).innerJoin(invoice, eq(invoice.id, creditNote.invoiceId)).where(eq(creditNote.id, id));
    if (!h) throw notFound('Nota de crédito', id);
    const lines = await this.db.q.select().from(creditNoteLine).where(eq(creditNoteLine.creditNoteId, id)).orderBy(asc(creditNoteLine.sortOrder));
    const taxes = await this.db.q.select().from(creditNoteTax).where(eq(creditNoteTax.creditNoteId, id));
    return { ...h.n, customerName: h.customerName, invoiceNumber: h.invoiceNumber, lines, taxes: taxes.filter((t) => !t.lineId), lineTaxes: taxes.filter((t) => t.lineId) };
  }

  /**
   * Issues a credit note against an invoice (returns, discounts, corrections). It lowers the invoice balance; whatever
   * exceeds the balance stays as a customer credit. Optionally returns the goods to stock at their original cost.
   */
  async issueCreditNote(input: CreditNoteInput) {
    const inv = await this.getInvoice(input.invoiceId);
    await this.c.assertScope('sales.invoice.post', { branchId: inv.branchId });
    if (inv.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se emiten notas de crédito sobre facturas emitidas', 'business_rule');
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation');
    const lines = input.lines.map((l) => {
      const il = inv.lines.find((x) => x.id === l.invoiceLineId);
      if (!il) throw new DomainError('VALIDATION', 'La línea no pertenece a la factura', 'validation');
      if (dec(l.qty).greaterThan(dec(il.qty).minus(il.qtyCredited))) throw new DomainError('OVER_CREDITED', `${il.description}: la cantidad supera lo facturado pendiente de devolución`, 'business_rule');
      return { il, qty: l.qty, unitPrice: l.unitPrice ?? il.unitPrice };
    });
    const priced = await this.c.price(lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discountPct: l.il.discountPct, taxIds: l.il.taxIds })));
    const id = newId();
    const number = await this.c.nextNumber(SALES_ENTITIES.creditNote, inv.branchId, input.docDate);
    const total = dec(priced.totals.total);
    const applied = total.greaterThan(inv.balance) ? dec(inv.balance) : total;
    await this.db.q.insert(creditNote).values({
      id, companyId: this.db.companyId, branchId: inv.branchId, invoiceId: inv.id, customerId: inv.customerId, docDate: input.docDate, reason: input.reason,
      returnStock: input.returnStock ?? false, warehouseId: inv.warehouseId, currency: inv.currency, subtotal: priced.totals.subtotal, taxTotal: priced.totals.taxTotal,
      total: priced.totals.total, applied: applied.toString(), unapplied: total.minus(applied).toString(), createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    const lineIds = lines.map(() => newId());
    await this.db.q.insert(creditNoteLine).values(lines.map((l, i) => ({
      id: lineIds[i]!, companyId: this.db.companyId, creditNoteId: id, sortOrder: i, invoiceLineId: l.il.id, productId: l.il.productId, code: l.il.code, description: l.il.description,
      uomId: l.il.uomId, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.il.discountPct, discount: priced.lines[i]!.discount, taxIds: l.il.taxIds,
      subtotal: priced.lines[i]!.subtotal, taxAmount: priced.lines[i]!.taxTotal, total: priced.lines[i]!.total,
    })));
    const taxRows = [...priced.lines.flatMap((r, i) => r.taxes.map((t) => ({ ...t, lineId: lineIds[i]! as string | null }))), ...priced.totals.taxes.map((t) => ({ ...t, lineId: null }))];
    if (taxRows.length) await this.db.q.insert(creditNoteTax).values(taxRows.map((t) => ({ id: newId(), companyId: this.db.companyId, creditNoteId: id, lineId: t.lineId, taxId: t.taxId, code: t.code, rate: t.rate, base: t.base, amount: t.amount })));

    let returnedCost = dec(0);
    if (input.returnStock) {
      const toReturn = lines.filter((l) => l.il.productId && l.il.costAmount !== null && dec(l.il.costAmount).greaterThan(0));
      if (toReturn.length) {
        if (!inv.warehouseId) throw new DomainError('VALIDATION', 'La factura no tiene bodega para la devolución', 'validation');
        const moves = await this.returnMoves(inv.id, toReturn.map((l) => ({ ...l, creditLineId: lineIds[lines.indexOf(l)]! })), inv.warehouseId);
        const posted = await (await this.c.inventory()).postMoves({ date: input.docDate, reason: 'delivery_void', sourceEntity: SALES_ENTITIES.creditNote, sourceId: id, sourceNumber: number, moves });
        returnedCost = posted.reduce((a, m) => a.plus(m.totalCost), dec(0));
      }
    }
    for (const l of lines) await this.db.q.update(invoiceLine).set({ qtyCredited: sql`${invoiceLine.qtyCredited} + ${l.qty}` }).where(eq(invoiceLine.id, l.il.id));
    const credited = dec(inv.creditedAmount).plus(total);
    const balance = dec(inv.balance).minus(applied);
    await this.db.q.update(invoice).set({ creditedAmount: credited.toString(), balance: balance.toString(), paymentStatus: balance.isZero() ? 'paid' : dec(inv.paidAmount).plus(credited).greaterThan(0) ? 'partial' : 'open' }).where(eq(invoice.id, inv.id));
    await this.db.q.update(creditNote).set({ status: 'posted', number, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(creditNote.id, id));

    const cn = await this.getCreditNote(id);
    const snapshot = await this.c.snapshot({
      kind: 'credit_note', documentId: id, number, date: input.docDate, dueDate: null, currency: inv.currency, branchId: inv.branchId, customerId: inv.customerId,
      subtotal: cn.subtotal, discount: cn.lines.reduce((a, l) => a.plus(l.discount), dec(0)).toString(), taxTotal: cn.taxTotal, total: cn.total,
      paymentMethod: inv.paymentMethod, paymentTermsDays: 0, lines: cn.lines, lineTaxes: [...cn.lineTaxes, ...cn.taxes],
      modifies: { documentId: inv.id, number: inv.number!, date: inv.docDate }, reason: input.reason,
    });
    await this.events.publish(CreditNoteIssued, { aggregateId: id, payload: { creditNoteId: id, invoiceId: inv.id, customerId: inv.customerId, returnedCost: returnedCost.toString(), snapshot } });
    return cn;
  }

  /**
   * Stock moves that put returned goods back exactly as they left: same lots / serials and the cost of the original
   * outgoing move (from the invoice itself or from the delivery it billed). Untracked goods use the line's average cost.
   */
  private async returnMoves(invoiceId: string, lines: Array<{ il: { id: string; productId: string | null; uomId: string | null; qty: string; costAmount: string | null; deliveryLineId: string | null }; qty: string; creditLineId: string }>, warehouseId: string) {
    const inventory = await this.c.inventory();
    const products = await inventory.getProducts(lines.map((l) => l.il.productId!));
    const fromInvoice = await inventory.sourceMoves(SALES_ENTITIES.invoice, invoiceId);
    const deliveryIds = [...new Set((await Promise.all(lines.filter((l) => l.il.deliveryLineId).map(async (l) =>
      (await this.db.q.select({ d: deliveryLine.deliveryId }).from(deliveryLine).where(eq(deliveryLine.id, l.il.deliveryLineId!)))[0]?.d))).filter((x): x is string => Boolean(x)))];
    const fromDeliveries = (await Promise.all(deliveryIds.map((d) => inventory.sourceMoves(SALES_ENTITIES.delivery, d)))).flat();
    const out = [];
    for (const l of lines) {
      const p = products.find((x) => x.id === l.il.productId)!;
      if (p.tracking === 'none') {
        out.push({ productId: p.id, warehouseId, qty: l.qty, uomId: l.il.uomId ?? undefined, unitCost: dec(l.il.costAmount!).dividedBy(l.il.qty).toDecimalPlaces(6).toString(), sourceLineId: l.creditLineId });
        continue;
      }
      const origin = [...fromInvoice.filter((m) => m.sourceLineId === l.il.id), ...fromDeliveries.filter((m) => m.sourceLineId === l.il.deliveryLineId)]
        .filter((m) => dec(m.qty).isNegative() && m.lotCode).reverse();
      let left = dec(l.il.uomId ? await inventory.toBaseQty(p.id, l.il.uomId, l.qty) : l.qty);
      if (p.tracking === 'serial') {
        const serials = origin.slice(0, left.toNumber()).map((m) => m.lotCode!);
        if (serials.length < left.toNumber()) throw new DomainError('RETURN_SERIALS', `${p.name}: no se encontraron las series despachadas para devolver`, 'business_rule');
        out.push({ productId: p.id, warehouseId, qty: left.toString(), serials, unitCost: origin[0]!.unitCost, sourceLineId: l.creditLineId });
        continue;
      }
      for (const m of origin) {
        if (left.lte(0)) break;
        const take = Decimal.min(left, dec(m.qty).abs());
        out.push({ productId: p.id, warehouseId, qty: take.toString(), lotCode: m.lotCode, lotExpiry: m.lotExpiry, unitCost: m.unitCost, sourceLineId: l.creditLineId });
        left = left.minus(take);
      }
      if (left.gt(0)) throw new DomainError('RETURN_LOTS', `${p.name}: la cantidad a devolver supera lo despachado por lotes`, 'business_rule');
    }
    return out;
  }
}
