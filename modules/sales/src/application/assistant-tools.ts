import { Injectable } from '@nestjs/common';
import { and, eq, gt, ilike, or } from 'drizzle-orm';
import type { AssistantToolHandler } from '@erp/module-sdk';
import { coreTables, DbService } from '@erp/core';
import { dec, todayIn } from '@erp/kernel';
import { invoice } from '../infrastructure/schema.js';

/** Assistant tool: what a customer owes, what is overdue and the open invoices (read-only). */
@Injectable()
export class CustomerBalanceTool implements AssistantToolHandler {
  constructor(private readonly db: DbService) {}

  async run(args: Record<string, unknown>) {
    const q = String(args.cliente ?? '').trim();
    if (q.length < 2) return { error: 'Indique el nombre o la identificación del cliente' };
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    const today = todayIn(c?.tz ?? 'America/Guayaquil');
    const rows = await this.db.q.select({ number: invoice.number, docDate: invoice.docDate, dueDate: invoice.dueDate, total: invoice.total, balance: invoice.balance, customer: coreTables.party.legalName, idNumber: coreTables.party.idNumber })
      .from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.customerId))
      .where(and(eq(invoice.companyId, this.db.companyId), eq(invoice.status, 'posted'), gt(invoice.balance, '0'),
        or(ilike(coreTables.party.legalName, like), ilike(coreTables.party.tradeName, like), ilike(coreTables.party.idNumber, like))))
      .orderBy(invoice.dueDate).limit(50);
    if (!rows.length) return { resultado: `No hay facturas pendientes de clientes que coincidan con «${q}»` };
    const customers = [...new Set(rows.map((r) => r.customer))];
    const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((a, r) => a.plus(r.balance), dec(0)).toFixed(2);
    return {
      clientes: customers, saldo_total: sum(() => true), vencido: sum((r) => r.dueDate < today),
      facturas: rows.map((r) => ({ numero: r.number, cliente: r.customer, emision: r.docDate, vence: r.dueDate, saldo: dec(r.balance).toFixed(2), dias_vencida: r.dueDate < today ? Math.round((Date.parse(today) - Date.parse(r.dueDate)) / 86_400_000) : 0 })),
    };
  }
}
