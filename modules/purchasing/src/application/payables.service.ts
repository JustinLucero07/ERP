import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { coreTables, EntityHooks, EntityRegistry, EventBus } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { PURCHASING_ENTITIES, PurchaseSettlementIssued, SupplierInvoicePosted, SupplierInvoiceVoided, SupplierPaymentPosted, SupplierPaymentVoided, WithholdingIssued } from '../contracts/index.js';
import { AGING_BUCKETS, agingBucket, paymentStatus, threeWayMatch, validateAllocations } from '../domain/payables.js';
import { allocation, invoice, invoiceLine, invoiceTax, invoiceWithholding, orderLine, payment, receiptLine, supplierItemMap } from '../infrastructure/schema.js';
import { PurchasingCommon } from './common.service.js';

export interface InvoiceInput {
  /** purchase_settlement: liquidación de compra issued by the company to a seller without RUC (numbered on posting) */
  docKind?: 'invoice' | 'purchase_settlement';
  supplierId: string;
  branchId: string;
  /** the supplier's document number; ignored for a purchase settlement (the company numbers it) */
  supplierNumber?: string | null;
  authorization?: string | null;
  docDate: string;
  dueDate?: string | null;
  currency?: string;
  orderId?: string | null;
  notes?: string | null;
  custom?: Record<string, unknown>;
  lines: Array<{ productId?: string | null; description: string; uomId?: string | null; qty: string; unitPrice: string; discountPct?: string | null; taxId?: string | null; receiptLineId?: string | null; orderLineId?: string | null; supplierCode?: string | null }>;
  /** withholding taxes applied by the buyer; base defaults to the subtotal (income) or the VAT amount (VAT withholding) */
  withholdings?: Array<{ taxId: string; base?: string | null }>;
}

export interface PaymentInput {
  supplierId: string;
  docDate: string;
  method: 'cash' | 'transfer' | 'check' | 'card' | 'other';
  reference?: string | null;
  amount: string;
  currency?: string;
  notes?: string | null;
  bankAccountId?: string | null;
  allocations: Array<{ invoiceId: string; amount: string }>;
}

@Injectable()
export class PayablesService implements OnModuleInit {
  constructor(private readonly c: PurchasingCommon, private readonly entities: EntityRegistry, private readonly hooks: EntityHooks, private readonly events: EventBus) {}
  private get db() { return this.c.db; }

  onModuleInit() {
    this.entities.register({
      entity: PURCHASING_ENTITIES.invoice, moduleCode: 'purchasing', label: 'Factura de proveedor',
      readPermission: 'purchasing.invoice.read', writePermission: 'purchasing.invoice.write',
      fields: [{ key: 'supplierNumber', label: 'Número del proveedor', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'dueDate', label: 'Vencimiento', type: 'date' }],
      load: async (id) => this.getInvoice(id).catch(() => null), title: (r) => `Factura ${r.supplierNumber}`, link: (id) => `/purchasing/invoices?id=${id}`,
    });
    this.entities.register({
      entity: PURCHASING_ENTITIES.withholding, moduleCode: 'purchasing', label: 'Comprobante de retención',
      readPermission: 'purchasing.invoice.read', writePermission: 'purchasing.invoice.write',
      fields: [{ key: 'withholdingNumber', label: 'Número', type: 'text' }, { key: 'withholdingTotal', label: 'Total retenido', type: 'money' }],
      load: async (id) => this.getInvoice(id).catch(() => null), title: (r) => `Retención ${r.withholdingNumber ?? ''}`, link: (id) => `/purchasing/invoices?id=${id}`,
    });
    this.entities.register({
      entity: PURCHASING_ENTITIES.purchaseSettlement, moduleCode: 'purchasing', label: 'Liquidación de compra',
      readPermission: 'purchasing.invoice.read', writePermission: 'purchasing.invoice.write',
      fields: [{ key: 'supplierNumber', label: 'Número', type: 'text' }, { key: 'total', label: 'Total', type: 'money' }],
      load: async (id) => this.getInvoice(id).catch(() => null), title: (r) => `Liquidación de compra ${r.supplierNumber}`, link: (id) => `/purchasing/invoices?id=${id}`,
    });
    this.entities.register({
      entity: PURCHASING_ENTITIES.payment, moduleCode: 'purchasing', label: 'Pago a proveedor',
      readPermission: 'purchasing.payment.read', writePermission: 'purchasing.payment.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'amount', label: 'Monto', type: 'money' }],
      load: async (id) => this.getPayment(id).catch(() => null), title: (r) => `Pago ${r.number}`, link: (id) => `/purchasing/payments?id=${id}`,
    });
  }

  // ---------- invoices ----------
  listInvoices(q: { status?: string; supplierId?: string; open?: boolean }) {
    const conds: SQL[] = [eq(invoice.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(invoice.status, q.status as 'draft'));
    if (q.supplierId) conds.push(eq(invoice.supplierId, q.supplierId));
    if (q.open) conds.push(and(eq(invoice.status, 'posted'), gt(invoice.balance, '0'))!);
    return this.db.q.select({
      id: invoice.id, number: invoice.number, supplierNumber: invoice.supplierNumber, docDate: invoice.docDate, dueDate: invoice.dueDate, status: invoice.status,
      total: invoice.total, balance: invoice.balance, paymentStatus: invoice.paymentStatus, currency: invoice.currency, supplierId: invoice.supplierId, supplierName: coreTables.party.legalName,
    }).from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.supplierId)).where(and(...conds)).orderBy(desc(invoice.id)).limit(300);
  }

  async getInvoice(id: string) {
    const [h] = await this.db.q.select({ i: invoice, supplierName: coreTables.party.legalName }).from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.supplierId)).where(eq(invoice.id, id));
    if (!h) throw notFound('Factura', id);
    const lines = await this.db.q.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, id)).orderBy(asc(invoiceLine.sortOrder));
    const taxes = await this.db.q.select().from(invoiceTax).where(eq(invoiceTax.invoiceId, id));
    const withholdings = await this.db.q.select().from(invoiceWithholding).where(eq(invoiceWithholding.invoiceId, id));
    const payments = await this.db.q.select({ id: payment.id, number: payment.number, docDate: payment.docDate, amount: allocation.amount, voided: allocation.voidedAt })
      .from(allocation).innerJoin(payment, eq(payment.id, allocation.paymentId)).where(eq(allocation.invoiceId, id));
    return { ...h.i, supplierName: h.supplierName, lines, taxes, withholdings, payments };
  }

  /** Draft invoice prefilled from posted receipts (only quantities not yet invoiced, at order prices). */
  async draftFromReceipts(input: { receiptIds: string[]; supplierNumber: string; docDate: string; authorization?: string | null }) {
    const rows = await this.db.q.select({ rl: receiptLine, ol: orderLine, receiptStatus: sql<string>`(select r.status from purchasing.goods_receipt r where r.id = ${receiptLine.receiptId})`,
      supplierId: sql<string>`(select r.supplier_id from purchasing.goods_receipt r where r.id = ${receiptLine.receiptId})`,
      warehouseId: sql<string>`(select r.warehouse_id from purchasing.goods_receipt r where r.id = ${receiptLine.receiptId})`,
      orderId: sql<string | null>`(select r.order_id from purchasing.goods_receipt r where r.id = ${receiptLine.receiptId})`,
      productName: sql<string>`(select p.name from inventory.product p where p.id = ${receiptLine.productId})` })
      .from(receiptLine).leftJoin(orderLine, eq(orderLine.id, receiptLine.orderLineId)).where(inArray(receiptLine.receiptId, input.receiptIds));
    if (!rows.length || rows.some((r) => r.receiptStatus !== 'posted')) throw new DomainError('INVALID_RECEIPTS', 'Seleccione recepciones contabilizadas', 'validation');
    const suppliers = new Set(rows.map((r) => r.supplierId));
    if (suppliers.size > 1) throw new DomainError('MIXED_SUPPLIERS', 'Las recepciones son de distintos proveedores', 'validation');
    const wh = await this.c.warehouse(rows[0]!.warehouseId);
    const products = await (await this.c.inventory()).getProducts([...new Set(rows.map((r) => r.rl.productId))]);
    const lines = rows.map((r) => ({ ...r, pending: dec(r.rl.qty).minus(r.rl.qtyInvoiced) })).filter((r) => r.pending.greaterThan(0)).map((r) => ({
      productId: r.rl.productId, description: r.productName, uomId: r.rl.uomId, qty: r.pending.toString(),
      unitPrice: r.ol ? dec(r.ol.unitPrice).toString() : dec(r.rl.unitCost).toString(), discountPct: r.ol ? dec(r.ol.discountPct).toString() : '0',
      taxId: r.ol?.taxId ?? products.find((p) => p.id === r.rl.productId)?.purchaseTaxId ?? null, receiptLineId: r.rl.id, orderLineId: r.rl.orderLineId,
    }));
    if (!lines.length) throw new DomainError('NOTHING_TO_INVOICE', 'Las recepciones ya están facturadas', 'business_rule');
    return this.saveInvoice(null, {
      supplierId: rows[0]!.supplierId, branchId: wh.branchId, supplierNumber: input.supplierNumber, authorization: input.authorization, docDate: input.docDate,
      orderId: rows[0]!.orderId, lines,
    });
  }

  async saveInvoice(id: string | null, input: InvoiceInput) {
    const supplier = await this.c.assertSupplier(input.supplierId);
    await this.c.assertScope('purchasing.invoice.write', { branchId: input.branchId });
    if (!input.lines.length) throw new DomainError('VALIDATION', 'Agregue al menos una línea', 'validation', { issues: [{ path: 'lines', message: 'Sin líneas' }] });
    const docKind = input.docKind ?? 'invoice';
    const docId = id ?? newId();
    if (docKind === 'purchase_settlement' && !['national_id', 'passport', 'foreign_id'].includes(supplier.party.idType)) {
      throw new DomainError('SETTLEMENT_SUPPLIER', 'La liquidación de compra se emite a personas sin RUC (cédula o pasaporte); un proveedor con RUC debe entregar su factura', 'business_rule',
        { issues: [{ path: 'supplierId', message: 'Proveedor con RUC' }] });
    }
    if (docKind === 'invoice' && !input.supplierNumber?.trim()) {
      throw new DomainError('VALIDATION', 'Indique el número de la factura del proveedor', 'validation', { issues: [{ path: 'supplierNumber', message: 'Requerido' }] });
    }
    const priced = await this.c.price(input.lines);
    const currency = input.currency ?? supplier.currency ?? (await this.c.company()).baseCurrency;
    const header = {
      docKind, supplierId: input.supplierId, branchId: input.branchId,
      // a settlement gets its number when posted; until then a unique placeholder keeps the (supplier, number) index happy
      supplierNumber: docKind === 'purchase_settlement' ? `LC-BORRADOR-${docId.slice(-12)}` : input.supplierNumber!.trim(),
      authorization: docKind === 'purchase_settlement' ? null : input.authorization ?? null,
      docDate: input.docDate, dueDate: input.dueDate ?? this.c.addDays(input.docDate, supplier.paymentTermsDays), currency,
      exchangeRate: await this.c.exchangeRate(currency, input.docDate), orderId: input.orderId ?? null, notes: input.notes ?? null,
      subtotal: priced.totals.subtotal, discount: priced.totals.discount, taxTotal: priced.totals.taxTotal, total: priced.totals.total,
      paidAmount: '0', balance: priced.totals.total, paymentStatus: 'open' as const,
    };
    if (id) {
      const cur = await this.getInvoice(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan facturas en borrador', 'business_rule');
      const hooks = await this.hooks.beforeSave(PURCHASING_ENTITIES.invoice, { record: { ...cur, ...header }, customInput: input.custom, existingCustom: cur.custom, isNew: false });
      await this.db.q.update(invoice).set({ ...header, custom: hooks.custom, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(invoice.id, id));
      await this.db.q.delete(invoiceLine).where(eq(invoiceLine.invoiceId, id));
      await this.db.q.delete(invoiceTax).where(eq(invoiceTax.invoiceId, id));
    } else {
      const hooks = await this.hooks.beforeSave(PURCHASING_ENTITIES.invoice, { record: { id: docId, ...header }, customInput: input.custom, isNew: true });
      await this.db.q.insert(invoice).values({ id: docId, companyId: this.db.companyId, ...header, custom: hooks.custom, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.db.q.insert(invoiceLine).values(input.lines.map((l, i) => ({
      id: newId(), companyId: this.db.companyId, invoiceId: docId, sortOrder: i, productId: l.productId ?? null, description: l.description, uomId: l.uomId ?? null,
      qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct ?? '0', taxId: l.taxId ?? null, subtotal: priced.lines[i]!.subtotal,
      taxAmount: priced.lines[i]!.taxTotal, total: priced.lines[i]!.total, receiptLineId: l.receiptLineId ?? null, orderLineId: l.orderLineId ?? null,
      supplierCode: l.supplierCode ?? null,
    })));
    if (priced.totals.taxes.length) {
      await this.db.q.insert(invoiceTax).values(priced.totals.taxes.map((t) => ({ id: newId(), companyId: this.db.companyId, invoiceId: docId, taxId: t.taxId, code: t.code, rate: t.rate, base: t.base, amount: t.amount })));
    }
    if (id) await this.db.q.delete(invoiceWithholding).where(eq(invoiceWithholding.invoiceId, id));
    if (input.withholdings?.length) {
      const whTaxes = await this.db.q.select().from(coreTables.tax).where(inArray(coreTables.tax.id, input.withholdings.map((w) => w.taxId)));
      const vatAmount = priced.totals.taxes.reduce((a, t) => a.plus(t.amount), dec(0));
      const rows = input.withholdings.map((w) => {
        const t = whTaxes.find((x) => x.id === w.taxId);
        if (!t || !['withholding_income', 'withholding_vat'].includes(t.kind)) throw new DomainError('VALIDATION', 'Retención inválida', 'validation', { issues: [{ path: 'withholdings', message: 'Impuesto de retención inválido' }] });
        const base = dec(w.base ?? (t.kind === 'withholding_vat' ? vatAmount : priced.totals.subtotal));
        return { id: newId(), companyId: this.db.companyId, invoiceId: docId, taxId: t.id, code: t.code, kind: t.kind, rate: t.rate, base: base.toFixed(2), amount: base.times(t.rate).dividedBy(100).toDecimalPlaces(2).toFixed(2) };
      });
      await this.db.q.insert(invoiceWithholding).values(rows);
      const whTotal = rows.reduce((a, r) => a.plus(r.amount), dec(0));
      if (whTotal.greaterThan(priced.totals.total)) throw new DomainError('WITHHOLDING_EXCEEDS', 'Las retenciones superan el total de la factura', 'validation');
      await this.db.q.update(invoice).set({ withholdingTotal: whTotal.toString(), balance: dec(priced.totals.total).minus(whTotal).toString() }).where(eq(invoice.id, docId));
    } else {
      await this.db.q.update(invoice).set({ withholdingTotal: '0' }).where(eq(invoice.id, docId));
    }
    return this.getInvoice(docId);
  }

  /** Posts the invoice: 3-way match against receipts, payable balance opened. Returns match warnings. */
  async postInvoice(id: string) {
    const inv = await this.getInvoice(id);
    await this.c.assertScope('purchasing.invoice.post', { branchId: inv.branchId });
    if (inv.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La factura ya fue contabilizada', 'business_rule');
    const linked = inv.lines.filter((l) => l.receiptLineId);
    const receiptLines = linked.length ? await this.db.q.select().from(receiptLine).where(inArray(receiptLine.id, linked.map((l) => l.receiptLineId!))).for('update') : [];
    const warnings = threeWayMatch(linked.map((l) => {
      const rl = receiptLines.find((x) => x.id === l.receiptLineId)!;
      if (l.uomId && l.uomId !== rl.uomId) throw new DomainError('UOM_MISMATCH', `${l.description}: use la misma unidad de la recepción`, 'validation');
      const netUnit = dec(l.subtotal).dividedBy(l.qty).times(inv.exchangeRate);
      return { description: l.description, invoicedQty: l.qty, unitPrice: netUnit, receivedQty: rl.qty, alreadyInvoicedQty: rl.qtyInvoiced, receiptUnitCost: rl.unitCost };
    }));
    // remember "supplier code → product" for the next invoices of this supplier (from electronic invoices)
    for (const l of inv.lines.filter((x) => x.productId && x.supplierCode)) {
      await this.db.q.insert(supplierItemMap).values({ id: newId(), companyId: this.db.companyId, supplierId: inv.supplierId, supplierCode: l.supplierCode!, productId: l.productId! })
        .onConflictDoUpdate({ target: [supplierItemMap.companyId, supplierItemMap.supplierId, supplierItemMap.supplierCode], set: { productId: l.productId!, updatedAt: new Date().toISOString() } });
    }
    for (const l of linked) {
      await this.db.q.update(receiptLine).set({ qtyInvoiced: sql`${receiptLine.qtyInvoiced} + ${l.qty}` }).where(eq(receiptLine.id, l.receiptLineId!));
    }
    for (const l of inv.lines.filter((x) => x.orderLineId)) {
      await this.db.q.update(orderLine).set({ qtyInvoiced: sql`${orderLine.qtyInvoiced} + ${l.qty}` }).where(eq(orderLine.id, l.orderLineId!));
    }
    const number = await this.c.nextNumber(PURCHASING_ENTITIES.invoice);
    if (inv.docKind === 'purchase_settlement') {
      await this.c.ensureFiscalSeries(PURCHASING_ENTITIES.purchaseSettlement, 'PUR-LC', 'Liquidación de compra');
      const settlementNumber = await this.c.nextNumber(PURCHASING_ENTITIES.purchaseSettlement, inv.branchId, inv.docDate);
      await this.db.q.update(invoice).set({ supplierNumber: settlementNumber }).where(eq(invoice.id, id));
      inv.supplierNumber = settlementNumber;
    }
    const withholdingNumber = inv.withholdings.length ? await this.c.nextNumber(PURCHASING_ENTITIES.withholding, inv.branchId, inv.docDate) : null;
    await this.db.q.update(invoice).set({ status: 'posted', number, withholdingNumber, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(invoice.id, id));
    await this.events.publish(SupplierInvoicePosted, {
      aggregateId: id,
      payload: {
        invoiceId: id, number, supplierId: inv.supplierId, supplierNumber: inv.supplierNumber, docDate: inv.docDate, dueDate: inv.dueDate,
        currency: inv.currency, exchangeRate: dec(inv.exchangeRate).toString(), subtotal: dec(inv.subtotal).toString(), taxTotal: dec(inv.taxTotal).toString(), total: dec(inv.total).toString(),
        taxes: inv.taxes.map((t) => ({ taxId: t.taxId, code: t.code, rate: dec(t.rate).toString(), base: dec(t.base).toString(), amount: dec(t.amount).toString() })),
        lines: inv.lines.map((l) => {
          const rl = receiptLines.find((x) => x.id === l.receiptLineId);
          return { productId: l.productId, receiptLineId: l.receiptLineId, subtotal: dec(l.subtotal).toString(), receivedCost: rl ? dec(rl.unitCost).times(l.qty).toDecimalPlaces(6).toString() : null };
        }),
        branchId: inv.branchId, withholdingTotal: dec(inv.withholdingTotal).toString(), balance: dec(inv.total).minus(inv.withholdingTotal).toString(),
        withholdings: inv.withholdings.map((w) => ({ taxId: w.taxId, code: w.code, kind: w.kind, base: dec(w.base).toString(), amount: dec(w.amount).toString() })),
      },
    });
    if (inv.docKind === 'purchase_settlement') {
      await this.events.publish(PurchaseSettlementIssued, { aggregateId: id, payload: { invoiceId: id, snapshot: await this.settlementSnapshot(inv) } });
    }
    if (withholdingNumber) {
      const snapshot = await this.withholdingSnapshot(inv, withholdingNumber);
      await this.events.publish(WithholdingIssued, { aggregateId: id, payload: { invoiceId: id, snapshot } });
    }
    return { ...(await this.getInvoice(id)), warnings };
  }

  private async withholdingSnapshot(inv: Awaited<ReturnType<PayablesService['getInvoice']>>, number: string) {
    const [b] = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.id, inv.branchId));
    const supplier = (await this.c.assertSupplier(inv.supplierId)).party;
    const addr = supplier.addresses.find((a) => a.isDefault) ?? supplier.addresses[0];
    const taxIds = [...inv.taxes.map((t) => t.taxId), ...inv.withholdings.map((w) => w.taxId)];
    const taxDefs = taxIds.length ? await this.db.q.select().from(coreTables.tax).where(inArray(coreTables.tax.id, taxIds)) : [];
    const loc = (taxId: string) => taxDefs.find((t) => t.id === taxId)!;
    const m = (v: string) => dec(v).toFixed(2);
    return {
      invoiceId: inv.id, number, date: inv.docDate, fiscalPeriod: `${inv.docDate.slice(5, 7)}/${inv.docDate.slice(0, 4)}`,
      branch: { code: b!.code, name: b!.name, address: (b!.address as { line1?: string }).line1 ?? null },
      supplier: { partyId: supplier.id, idType: supplier.idType, idNumber: supplier.idNumber, legalName: supplier.legalName, email: supplier.email, address: addr?.line1 ?? null, kind: supplier.kind },
      supportDocument: {
        docType: inv.docKind === 'purchase_settlement' ? '03' as const : '01' as const, number: inv.supplierNumber, date: inv.docDate, authorization: inv.authorization, subtotal: m(inv.subtotal), total: m(inv.total),
        taxes: inv.taxes.map((t) => ({ taxId: t.taxId, code: t.code, kind: loc(t.taxId).kind, rate: dec(t.rate).toString(), base: m(t.base), amount: m(t.amount), locData: loc(t.taxId).locData })),
      },
      withholdings: inv.withholdings.map((w) => ({ taxId: w.taxId, code: w.code, kind: w.kind, rate: dec(w.rate).toString(), base: m(w.base), amount: m(w.amount), locData: loc(w.taxId).locData })),
      total: m(inv.withholdingTotal),
    };
  }

  private async settlementSnapshot(inv: Awaited<ReturnType<PayablesService['getInvoice']>>) {
    const [b] = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.id, inv.branchId));
    const supplier = (await this.c.assertSupplier(inv.supplierId)).party;
    const addr = supplier.addresses.find((a) => a.isDefault) ?? supplier.addresses[0];
    const taxDefs = inv.taxes.length ? await this.db.q.select().from(coreTables.tax).where(inArray(coreTables.tax.id, inv.taxes.map((t) => t.taxId))) : [];
    const loc = (taxId: string) => taxDefs.find((t) => t.id === taxId)!;
    const products = await (await this.c.inventory()).getProducts(inv.lines.filter((l) => l.productId).map((l) => l.productId!));
    const m = (v: string) => dec(v).toFixed(2);
    const tax = (t: { taxId: string; code: string; rate: string; base: string; amount: string }) =>
      ({ taxId: t.taxId, code: t.code, kind: loc(t.taxId).kind, rate: dec(t.rate).toString(), base: m(t.base), amount: m(t.amount), locData: loc(t.taxId).locData });
    return {
      invoiceId: inv.id, number: inv.supplierNumber, date: inv.docDate, currency: inv.currency,
      branch: { code: b!.code, name: b!.name, address: (b!.address as { line1?: string }).line1 ?? null },
      supplier: { partyId: supplier.id, idType: supplier.idType, idNumber: supplier.idNumber, legalName: supplier.legalName, email: supplier.email, address: addr?.line1 ?? null, kind: supplier.kind },
      subtotal: m(inv.subtotal), discount: m(inv.discount), taxTotal: m(inv.taxTotal), total: m(inv.total),
      lines: inv.lines.map((l) => {
        const p = products.find((x) => x.id === l.productId);
        const t = l.taxId ? taxDefs.find((x) => x.id === l.taxId) : null;
        return {
          productId: l.productId, code: p?.code ?? null, description: l.description, uom: p?.baseUomCode ?? null, qty: dec(l.qty).toString(), unitPrice: dec(l.unitPrice).toString(),
          discount: m(dec(l.qty).times(l.unitPrice).minus(l.subtotal).toString()), subtotal: m(l.subtotal),
          taxes: t ? [{ taxId: t.id, code: t.code, kind: t.kind, rate: dec(t.rate).toString(), base: m(l.subtotal), amount: m(l.taxAmount), locData: t.locData }] : [],
        };
      }),
      taxes: inv.taxes.map(tax),
      payments: [{ method: 'cash', amount: m(inv.total), termDays: Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.docDate)) / 86_400_000)) }],
      additionalInfo: Object.fromEntries(Object.entries({ Email: supplier.email ?? '', Dirección: addr?.line1 ?? '' }).filter(([, v]) => v)),
    };
  }

  async voidInvoice(id: string, reason: string) {
    const inv = await this.getInvoice(id);
    await this.c.assertScope('purchasing.invoice.post', { branchId: inv.branchId });
    if (inv.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan facturas contabilizadas', 'business_rule');
    if (dec(inv.paidAmount).greaterThan(0)) throw new DomainError('INVOICE_HAS_PAYMENTS', 'La factura tiene pagos; anule primero los pagos', 'business_rule');
    for (const l of inv.lines.filter((x) => x.receiptLineId)) {
      await this.db.q.update(receiptLine).set({ qtyInvoiced: sql`${receiptLine.qtyInvoiced} - ${l.qty}` }).where(eq(receiptLine.id, l.receiptLineId!));
    }
    for (const l of inv.lines.filter((x) => x.orderLineId)) {
      await this.db.q.update(orderLine).set({ qtyInvoiced: sql`${orderLine.qtyInvoiced} - ${l.qty}` }).where(eq(orderLine.id, l.orderLineId!));
    }
    await this.db.q.update(invoice).set({ status: 'voided', balance: '0', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(invoice.id, id));
    await this.events.publish(SupplierInvoiceVoided, { aggregateId: id, payload: { invoiceId: id, number: inv.number!, reason } });
    return this.getInvoice(id);
  }

  // ---------- payments ----------
  listPayments(q: { supplierId?: string }) {
    const conds: SQL[] = [eq(payment.companyId, this.db.companyId)];
    if (q.supplierId) conds.push(eq(payment.supplierId, q.supplierId));
    return this.db.q.select({
      id: payment.id, number: payment.number, docDate: payment.docDate, method: payment.method, reference: payment.reference, amount: payment.amount,
      unallocated: payment.unallocated, status: payment.status, currency: payment.currency, supplierId: payment.supplierId, supplierName: coreTables.party.legalName,
    }).from(payment).innerJoin(coreTables.party, eq(coreTables.party.id, payment.supplierId)).where(and(...conds)).orderBy(desc(payment.id)).limit(300);
  }

  async getPayment(id: string) {
    const [h] = await this.db.q.select({ p: payment, supplierName: coreTables.party.legalName }).from(payment).innerJoin(coreTables.party, eq(coreTables.party.id, payment.supplierId)).where(eq(payment.id, id));
    if (!h) throw notFound('Pago', id);
    const allocations = await this.db.q.select({ id: allocation.id, invoiceId: allocation.invoiceId, amount: allocation.amount, allocatedAt: allocation.allocatedAt, voidedAt: allocation.voidedAt, supplierNumber: invoice.supplierNumber })
      .from(allocation).innerJoin(invoice, eq(invoice.id, allocation.invoiceId)).where(eq(allocation.paymentId, id));
    return { ...h.p, supplierName: h.supplierName, allocations };
  }

  /** Registers a payment and applies it to invoices; whatever is not applied remains as a supplier advance. */
  async createPayment(input: PaymentInput) {
    await this.c.assertSupplier(input.supplierId);
    const { baseCurrency } = await this.c.company();
    const currency = input.currency ?? baseCurrency;
    const id = newId();
    const number = await this.c.nextNumber(PURCHASING_ENTITIES.payment);
    await this.db.q.insert(payment).values({
      id, companyId: this.db.companyId, number, supplierId: input.supplierId, docDate: input.docDate, method: input.method, reference: input.reference ?? null,
      currency, amount: input.amount, allocated: '0', unallocated: input.amount, bankAccountId: input.bankAccountId ?? null, notes: input.notes ?? null, postedBy: this.db.ctx.userId,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    await this.allocate(id, input.allocations, input.docDate);
    const p = await this.getPayment(id);
    await this.events.publish(SupplierPaymentPosted, {
      aggregateId: id,
      payload: { paymentId: id, number, supplierId: input.supplierId, docDate: input.docDate, method: input.method, amount: dec(input.amount).toString(), currency,
        allocations: input.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: dec(a.amount).toString() })), unallocated: dec(p.unallocated).toString(), bankAccountId: input.bankAccountId ?? null },
    });
    return p;
  }

  /** Applies the unallocated part (advance) of a payment to invoices. */
  async applyAdvance(paymentId: string, allocations: PaymentInput['allocations']) {
    const p = await this.getPayment(paymentId);
    if (p.status !== 'posted') throw new DomainError('NOT_POSTED', 'El pago está anulado', 'business_rule');
    await this.allocate(paymentId, allocations, await this.c.today());
    return this.getPayment(paymentId);
  }

  async voidPayment(id: string, reason: string) {
    const p = await this.getPayment(id);
    if (p.status !== 'posted') throw new DomainError('NOT_POSTED', 'El pago ya está anulado', 'business_rule');
    for (const a of p.allocations.filter((x) => !x.voidedAt)) {
      const [inv] = await this.db.q.select().from(invoice).where(eq(invoice.id, a.invoiceId)).for('update');
      const paid = dec(inv!.paidAmount).minus(a.amount);
      await this.db.q.update(invoice).set({ paidAmount: paid.toString(), balance: dec(inv!.total).minus(paid).toString(), paymentStatus: paymentStatus(inv!.total, paid) }).where(eq(invoice.id, a.invoiceId));
      await this.db.q.update(allocation).set({ voidedAt: new Date().toISOString() }).where(eq(allocation.id, a.id));
    }
    await this.db.q.update(payment).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(payment.id, id));
    await this.events.publish(SupplierPaymentVoided, { aggregateId: id, payload: { paymentId: id, number: p.number, reason } });
    return this.getPayment(id);
  }

  private async allocate(paymentId: string, allocations: PaymentInput['allocations'], date: string) {
    if (!allocations.length) return;
    const [p] = await this.db.q.select().from(payment).where(eq(payment.id, paymentId)).for('update');
    const invoices = await this.db.q.select().from(invoice).where(and(inArray(invoice.id, allocations.map((a) => a.invoiceId)), eq(invoice.status, 'posted'))).for('update');
    if (invoices.length !== allocations.length) throw new DomainError('INVALID_INVOICE', 'Alguna factura no existe o no está contabilizada', 'validation');
    if (invoices.some((i) => i.currency !== p!.currency)) throw new DomainError('CURRENCY_MISMATCH', 'El pago y las facturas deben estar en la misma moneda', 'validation');
    const sum = validateAllocations(p!.supplierId, p!.unallocated, allocations.map((a) => {
      const i = invoices.find((x) => x.id === a.invoiceId)!;
      return { invoiceId: a.invoiceId, amount: a.amount, balance: i.balance, supplierId: i.supplierId };
    }));
    for (const a of allocations) {
      const i = invoices.find((x) => x.id === a.invoiceId)!;
      const paid = dec(i.paidAmount).plus(a.amount);
      await this.db.q.update(invoice).set({ paidAmount: paid.toString(), balance: dec(i.total).minus(paid).toString(), paymentStatus: paymentStatus(i.total, paid) }).where(eq(invoice.id, i.id));
      await this.db.q.insert(allocation).values({ id: newId(), companyId: this.db.companyId, paymentId, invoiceId: i.id, amount: a.amount, allocatedAt: date, createdBy: this.db.ctx.userId });
    }
    await this.db.q.update(payment).set({ allocated: dec(p!.allocated).plus(sum).toString(), unallocated: dec(p!.unallocated).minus(sum).toString() }).where(eq(payment.id, paymentId));
  }

  // ---------- reports ----------
  /** Accounts payable aging as of a date, by supplier, plus unapplied advances. */
  async aging(asOf?: string) {
    const date = asOf ?? (await this.c.today());
    const rows = await this.db.q.select({ id: invoice.id, supplierId: invoice.supplierId, supplierName: coreTables.party.legalName, supplierNumber: invoice.supplierNumber,
      dueDate: invoice.dueDate, docDate: invoice.docDate, balance: invoice.balance, currency: invoice.currency })
      .from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.supplierId))
      .where(and(eq(invoice.companyId, this.db.companyId), eq(invoice.status, 'posted'), gt(invoice.balance, '0'), sql`${invoice.docDate} <= ${date}`)).orderBy(asc(invoice.dueDate));
    const advances = await this.db.q.select({ supplierId: payment.supplierId, amount: sql<string>`sum(${payment.unallocated})` }).from(payment)
      .where(and(eq(payment.companyId, this.db.companyId), eq(payment.status, 'posted'), gt(payment.unallocated, '0'))).groupBy(payment.supplierId);
    const bySupplier = new Map<string, { supplierId: string; supplierName: string; buckets: Record<string, string>; total: string; advance: string; invoices: unknown[] }>();
    const empty = () => Object.fromEntries(AGING_BUCKETS.map((b) => [b, '0']));
    for (const r of rows) {
      const s = bySupplier.get(r.supplierId) ?? { supplierId: r.supplierId, supplierName: r.supplierName, buckets: empty(), total: '0', advance: '0', invoices: [] };
      const b = agingBucket(r.dueDate, date);
      s.buckets[b] = dec(s.buckets[b]!).plus(r.balance).toFixed(2);
      s.total = dec(s.total).plus(r.balance).toFixed(2);
      s.invoices.push({ ...r, bucket: b, daysOverdue: Math.max(0, Math.round((Date.parse(date) - Date.parse(r.dueDate)) / 86_400_000)) });
      bySupplier.set(r.supplierId, s);
    }
    for (const a of advances) {
      const s = bySupplier.get(a.supplierId);
      if (s) s.advance = dec(a.amount).toFixed(2);
    }
    const suppliers = [...bySupplier.values()].sort((a, b) => dec(b.total).comparedTo(a.total));
    const totals = Object.fromEntries(AGING_BUCKETS.map((b) => [b, suppliers.reduce((acc, s) => acc.plus(s.buckets[b]!), dec(0)).toFixed(2)]));
    return { asOf: date, suppliers, totals: { ...totals, total: suppliers.reduce((a, s) => a.plus(s.total), dec(0)).toFixed(2) } };
  }

  /** Chronological statement of a supplier: invoices increase, payments decrease the balance. */
  async statement(supplierId: string) {
    const invs = await this.db.q.select({ id: invoice.id, date: invoice.docDate, ref: invoice.supplierNumber, amount: invoice.total, status: invoice.status }).from(invoice)
      .where(and(eq(invoice.supplierId, supplierId), inArray(invoice.status, ['posted', 'voided'])));
    const pays = await this.db.q.select({ id: payment.id, date: payment.docDate, ref: payment.number, amount: payment.amount, status: payment.status }).from(payment).where(eq(payment.supplierId, supplierId));
    const items = [
      ...invs.filter((i) => i.status === 'posted').map((i) => ({ ...i, kind: 'invoice' as const, debit: '0', credit: dec(i.amount).toFixed(2) })),
      ...pays.filter((p) => p.status === 'posted').map((p) => ({ ...p, kind: 'payment' as const, debit: dec(p.amount).toFixed(2), credit: '0' })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    let bal = dec(0);
    return items.map((i) => { bal = bal.plus(i.credit).minus(i.debit); return { ...i, balance: bal.toFixed(2) }; });
  }

  /** Data the UI needs to pay: open invoices of the supplier and available advances. */
  async openItems(supplierId: string) {
    const invs = await this.listInvoices({ supplierId, open: true });
    const advances = await this.db.q.select({ id: payment.id, number: payment.number, unallocated: payment.unallocated, docDate: payment.docDate }).from(payment)
      .where(and(eq(payment.supplierId, supplierId), eq(payment.status, 'posted'), gt(payment.unallocated, '0'), isNull(payment.voidedAt)));
    return { invoices: invs, advances };
  }
}
