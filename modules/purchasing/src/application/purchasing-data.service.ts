import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import { coreTables, DbService } from '@erp/core';
import { dec } from '@erp/kernel';
import type { PurchaseFiscalRecord, PurchasingData } from '../contracts/index.js';
import { allocation, invoice, invoiceTax, invoiceWithholding, payment } from '../infrastructure/schema.js';

@Injectable()
export class PurchasingDataService implements PurchasingData {
  constructor(private readonly db: DbService) {}

  async fiscalRecords(q: { from: string; to: string }): Promise<PurchaseFiscalRecord[]> {
    const rows = await this.db.q.select({ i: invoice, party: coreTables.party }).from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.supplierId))
      .where(and(eq(invoice.companyId, this.db.companyId), ne(invoice.status, 'draft'), gte(invoice.docDate, q.from), lte(invoice.docDate, q.to)))
      .orderBy(asc(invoice.docDate), asc(invoice.id));
    if (!rows.length) return [];
    const ids = rows.map((r) => r.i.id);
    const taxes = await this.db.q.select().from(invoiceTax).where(inArray(invoiceTax.invoiceId, ids));
    const whs = await this.db.q.select().from(invoiceWithholding).where(inArray(invoiceWithholding.invoiceId, ids));
    const taxIds = [...new Set([...taxes, ...whs].map((t) => t.taxId))];
    const defs = taxIds.length ? await this.db.q.select().from(coreTables.tax).where(inArray(coreTables.tax.id, taxIds)) : [];
    const pays = await this.db.q.select({ invoiceId: allocation.invoiceId, method: payment.method }).from(allocation).innerJoin(payment, eq(payment.id, allocation.paymentId))
      .where(and(inArray(allocation.invoiceId, ids), isNull(allocation.voidedAt)));
    const def = (id: string) => defs.find((d) => d.id === id);
    const money = (v: string) => dec(v).toFixed(2);
    return rows.map(({ i, party }) => ({
      invoiceId: i.id, docKind: i.docKind, status: i.status as 'posted' | 'voided',
      supplier: { partyId: party.id, idType: party.idType, idNumber: party.idNumber, legalName: party.legalName, kind: party.kind },
      number: i.supplierNumber, authorization: i.authorization, docDate: i.docDate, postedOn: (i.postedAt ?? i.createdAt).slice(0, 10), branchId: i.branchId,
      subtotal: money(i.subtotal), taxTotal: money(i.taxTotal), total: money(i.total),
      taxes: taxes.filter((t) => t.invoiceId === i.id).map((t) => ({ taxId: t.taxId, code: t.code, kind: def(t.taxId)?.kind ?? 'vat', rate: dec(t.rate).toString(),
        base: money(t.base), amount: money(t.amount), locData: (def(t.taxId)?.locData ?? {}) as Record<string, unknown> })),
      withholdings: whs.filter((t) => t.invoiceId === i.id).map((t) => ({ taxId: t.taxId, code: t.code, name: def(t.taxId)?.name ?? t.code, kind: t.kind, rate: dec(t.rate).toString(),
        base: money(t.base), amount: money(t.amount), locData: (def(t.taxId)?.locData ?? {}) as Record<string, unknown> })),
      withholdingNumber: i.withholdingNumber,
      paymentMethods: [...new Set(pays.filter((p) => p.invoiceId === i.id).map((p) => p.method))],
    }));
  }
}
