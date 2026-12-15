import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { CashflowItem, CashflowSource } from '@erp/module-sdk';
import { DbService } from '@erp/core';

/** Cash-flow forecast: what customers owe, on each invoice's due date (overdue ones flagged). */
@Injectable()
export class ReceivablesCashflow implements CashflowSource {
  constructor(private readonly db: DbService) {}
  async flows(from: string, to: string): Promise<CashflowItem[]> {
    const r = (await this.db.q.execute(sql`select i.id, i.number, i.due_date::text as due, i.balance, c.legal_name as customer
      from sales.invoice i join core.party c on c.id = i.customer_id where i.status = 'posted' and i.balance > 0 and i.due_date <= ${to}::date
      order by i.due_date`)).rows as Array<{ id: string; number: string; due: string; balance: string; customer: string }>;
    return r.map((x) => ({
      date: x.due, amount: Number(x.balance), kind: 'receivable', overdue: x.due < from,
      label: `Cobro factura ${x.number} · ${x.customer}`, link: `/sales/invoices?id=${x.id}`,
    }));
  }
}
