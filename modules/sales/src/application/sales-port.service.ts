import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { coreTables, DbService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import type { SalesInvoiceRequest, SalesInvoiceResult, SalesPort } from '../contracts/index.js';
import { SalesInvoicesService } from './invoices.service.js';

@Injectable()
export class SalesPortService implements SalesPort {
  constructor(private readonly db: DbService, private readonly invoices: SalesInvoicesService) {}

  async createInvoice(input: SalesInvoiceRequest): Promise<SalesInvoiceResult> {
    let branchId = input.branchId ?? null;
    if (!branchId) {
      const [b] = await this.db.q.select({ id: coreTables.branch.id }).from(coreTables.branch)
        .where(and(eq(coreTables.branch.companyId, this.db.companyId), isNull(coreTables.branch.deletedAt))).orderBy(asc(coreTables.branch.code)).limit(1);
      if (!b) throw new DomainError('NO_BRANCH', 'La empresa no tiene sucursales', 'business_rule');
      branchId = b.id;
    }
    const draft = await this.invoices.saveInvoice(null, { customerId: input.customerId, branchId, warehouseId: input.warehouseId ?? null, docDate: input.docDate,
      paymentMethod: input.paymentMethod, paymentTermsDays: input.paymentTermsDays, notes: input.notes ?? null, lines: input.lines });
    const inv = input.issue ? await this.invoices.issue(draft.id) : draft;
    return { id: inv.id, number: inv.number, status: inv.status, subtotal: inv.subtotal, taxTotal: inv.taxTotal, total: inv.total };
  }
}
