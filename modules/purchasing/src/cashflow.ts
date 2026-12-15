import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { CashflowItem, CashflowSource } from '@erp/module-sdk';
import { DbService } from '@erp/core';

/** Cash-flow forecast: what the company owes its suppliers, on each invoice's due date (overdue ones flagged). */
@Injectable()
export class PayablesCashflow implements CashflowSource {
  constructor(private readonly db: DbService) {}
  async flows(from: string, to: string): Promise<CashflowItem[]> {
    const r = (await this.db.q.execute(sql`select i.id, i.supplier_number as number, i.due_date::text as due, i.balance, s.legal_name as supplier
      from purchasing.supplier_invoice i join core.party s on s.id = i.supplier_id where i.status = 'posted' and i.balance > 0 and i.due_date <= ${to}::date
      order by i.due_date`)).rows as Array<{ id: string; number: string; due: string; balance: string; supplier: string }>;
    return r.map((x) => ({
      date: x.due, amount: -Number(x.balance), kind: 'payable', overdue: x.due < from,
      label: `Pago factura ${x.number} · ${x.supplier}`, link: `/purchasing/invoices?id=${x.id}`,
    }));
  }
}
