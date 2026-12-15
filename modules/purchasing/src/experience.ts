import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ChecklistCheck, SearchHit, SearchProvider } from '@erp/module-sdk';
import { DbService, likeText, moneyText } from '@erp/core';

/** Set-up step: the first supplier invoice. */
@Injectable()
export class FirstPurchaseStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() { return (await this.db.q.execute(sql`select 1 from purchasing.supplier_invoice where status = 'posted' limit 1`)).rows.length > 0; }
}

/** Global search: supplier invoices by the supplier's number or the supplier. */
@Injectable()
export class SupplierInvoiceSearch implements SearchProvider {
  constructor(private readonly db: DbService) {}
  async search(q: string, limit: number): Promise<SearchHit[]> {
    const t = likeText(q);
    const rows = (await this.db.q.execute(sql`select i.id, i.supplier_number as number, i.doc_date::text as date, i.total, s.legal_name as supplier
      from purchasing.supplier_invoice i join core.party s on s.id = i.supplier_id where i.supplier_number ilike ${t} or s.legal_name ilike ${t} or s.id_number ilike ${t}
      order by i.doc_date desc, i.id desc limit ${limit}`)).rows as Array<{ id: string; number: string; date: string; total: string; supplier: string }>;
    return rows.map((r) => ({ id: r.id, title: `Compra ${r.number} · ${r.supplier}`, subtitle: `${r.date.split('-').reverse().join('/')} · ${moneyText(r.total)}`, link: `/purchasing/invoices?id=${r.id}` }));
  }
}
