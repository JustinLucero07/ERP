import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ChecklistCheck, SearchHit, SearchProvider } from '@erp/module-sdk';
import { DbService, likeText, moneyText } from '@erp/core';

/** Set-up step: the first invoice issued. */
@Injectable()
export class FirstInvoiceStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() { return (await this.db.q.execute(sql`select 1 from sales.invoice where status = 'posted' limit 1`)).rows.length > 0; }
}

/** Global search: sales invoices by number or customer. */
@Injectable()
export class InvoiceSearch implements SearchProvider {
  constructor(private readonly db: DbService) {}
  async search(q: string, limit: number): Promise<SearchHit[]> {
    const t = likeText(q);
    const rows = (await this.db.q.execute(sql`select i.id, i.number, i.doc_date::text as date, i.total, i.status, c.legal_name as customer
      from sales.invoice i join core.party c on c.id = i.customer_id where i.number ilike ${t} or c.legal_name ilike ${t} or c.id_number ilike ${t}
      order by i.doc_date desc, i.id desc limit ${limit}`)).rows as Array<{ id: string; number: string | null; date: string; total: string; status: string; customer: string }>;
    return rows.map((r) => ({
      id: r.id, title: `Factura ${r.number ?? '(borrador)'} · ${r.customer}`,
      subtitle: `${r.date.split('-').reverse().join('/')} · ${moneyText(r.total)}${r.status === 'voided' ? ' · anulada' : ''}`, link: `/sales/invoices?id=${r.id}`,
    }));
  }
}
