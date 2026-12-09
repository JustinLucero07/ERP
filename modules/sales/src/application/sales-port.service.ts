import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, lte, ne, type SQL } from 'drizzle-orm';
import { coreTables, DbService } from '@erp/core';
import { DomainError, notFound } from '@erp/kernel';
import type { SalesCollectionRequest, SalesCollectionResult, SalesInvoiceRequest, SalesInvoiceResult, SalesInvoiceSummary, SalesPort, SalesShipment } from '../contracts/index.js';
import { delivery, deliveryLine, invoice, invoiceLine } from '../infrastructure/schema.js';
import { SalesInvoicesService } from './invoices.service.js';
import { ReceivablesService } from './receivables.service.js';

@Injectable()
export class SalesPortService implements SalesPort {
  constructor(private readonly db: DbService, private readonly invoices_: SalesInvoicesService, private readonly receivables: ReceivablesService) {}

  async createInvoice(input: SalesInvoiceRequest): Promise<SalesInvoiceResult> {
    let branchId = input.branchId ?? null;
    if (!branchId) {
      const [b] = await this.db.q.select({ id: coreTables.branch.id }).from(coreTables.branch)
        .where(and(eq(coreTables.branch.companyId, this.db.companyId), isNull(coreTables.branch.deletedAt))).orderBy(asc(coreTables.branch.code)).limit(1);
      if (!b) throw new DomainError('NO_BRANCH', 'La empresa no tiene sucursales', 'business_rule');
      branchId = b.id;
    }
    const draft = await this.invoices_.saveInvoice(null, { customerId: input.customerId, branchId, warehouseId: input.warehouseId ?? null, docDate: input.docDate,
      paymentMethod: input.paymentMethod, paymentTermsDays: input.paymentTermsDays, notes: input.notes ?? null, lines: input.lines });
    const inv = input.issue ? await this.invoices_.issue(draft.id) : draft;
    return { id: inv.id, number: inv.number, status: inv.status, subtotal: inv.subtotal, taxTotal: inv.taxTotal, total: inv.total };
  }

  async collect(input: SalesCollectionRequest): Promise<SalesCollectionResult> {
    const c = await this.receivables.create({ ...input, reference: input.reference ?? null, notes: input.notes ?? null, bankAccountId: input.bankAccountId ?? null });
    return { id: c.id, number: c.number, amount: c.amount, unallocated: c.unallocated };
  }

  async invoices(q: { ids?: string[]; from?: string; to?: string; customerIds?: string[] }): Promise<SalesInvoiceSummary[]> {
    if (q.ids && !q.ids.length) return [];
    if (q.customerIds && !q.customerIds.length) return [];
    const conds: SQL[] = [eq(invoice.companyId, this.db.companyId), ne(invoice.status, 'draft')];
    if (q.ids) conds.push(inArray(invoice.id, q.ids));
    if (q.customerIds) conds.push(inArray(invoice.customerId, q.customerIds));
    if (q.from) conds.push(gte(invoice.docDate, q.from));
    if (q.to) conds.push(lte(invoice.docDate, q.to));
    const rows = await this.db.q.select().from(invoice).where(and(...conds)).orderBy(asc(invoice.docDate)).limit(20_000);
    const lines = rows.length ? await this.db.q.select({ invoiceId: invoiceLine.invoiceId, productId: invoiceLine.productId, subtotal: invoiceLine.subtotal })
      .from(invoiceLine).where(inArray(invoiceLine.invoiceId, rows.map((r) => r.id))) : [];
    return rows.map((r) => ({
      id: r.id, number: r.number, customerId: r.customerId, docDate: r.docDate, dueDate: r.dueDate, status: r.status, subtotal: r.subtotal, total: r.total,
      creditedAmount: r.creditedAmount, paidAmount: r.paidAmount, balance: r.balance, paymentStatus: r.paymentStatus, createdBy: r.createdBy ?? null,
      lines: lines.filter((l) => l.invoiceId === r.id).map((l) => ({ productId: l.productId, subtotal: l.subtotal })),
    }));
  }

  async shipment(src: { deliveryId: string } | { invoiceId: string }): Promise<SalesShipment> {
    if ('deliveryId' in src) {
      const [d] = await this.db.q.select().from(delivery).where(and(eq(delivery.id, src.deliveryId), eq(delivery.companyId, this.db.companyId)));
      if (!d) throw notFound('Despacho', src.deliveryId);
      const lines = await this.db.q.select().from(deliveryLine).where(eq(deliveryLine.deliveryId, d.id)).orderBy(asc(deliveryLine.sortOrder));
      const billed = lines.length ? await this.db.q.select({ id: invoice.id, number: invoice.number, docDate: invoice.docDate, branchId: invoice.branchId }).from(invoiceLine)
        .innerJoin(invoice, eq(invoice.id, invoiceLine.invoiceId)).where(and(inArray(invoiceLine.deliveryLineId, lines.map((l) => l.id)), ne(invoice.status, 'voided'))).limit(1) : [];
      return {
        source: 'delivery', id: d.id, number: d.number, docDate: d.docDate, status: d.status, customerId: d.customerId, warehouseId: d.warehouseId, branchId: billed[0]?.branchId ?? null,
        shipTo: d.shipTo, carrier: { name: d.carrierName, idNumber: d.carrierIdNumber, plate: d.vehiclePlate },
        lines: lines.map((l) => ({ productId: l.productId, description: null, qty: l.qty, uomId: l.uomId })),
        invoice: billed[0] ? { id: billed[0].id, number: billed[0].number, docDate: billed[0].docDate } : null,
      };
    }
    const [i] = await this.db.q.select().from(invoice).where(and(eq(invoice.id, src.invoiceId), eq(invoice.companyId, this.db.companyId)));
    if (!i) throw notFound('Factura', src.invoiceId);
    const lines = await this.db.q.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, i.id)).orderBy(asc(invoiceLine.sortOrder));
    return {
      source: 'invoice', id: i.id, number: i.number, docDate: i.docDate, status: i.status, customerId: i.customerId, warehouseId: i.warehouseId, branchId: i.branchId, shipTo: null,
      carrier: { name: null, idNumber: null, plate: null },
      lines: lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, description: l.description, qty: l.qty, uomId: l.uomId })),
      invoice: { id: i.id, number: i.number, docDate: i.docDate },
    };
  }
}
