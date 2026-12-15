import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ChecklistCheck, SearchHit, SearchProvider } from '@erp/module-sdk';
import { DbService, likeText, moneyText } from '@erp/core';

/** Set-up step: the first product or service. */
@Injectable()
export class FirstProductStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() { return (await this.db.q.execute(sql`select 1 from inventory.product where deleted_at is null limit 1`)).rows.length > 0; }
}

/** Global search: products and services by code, name or barcode. */
@Injectable()
export class ProductSearch implements SearchProvider {
  constructor(private readonly db: DbService) {}
  async search(q: string, limit: number): Promise<SearchHit[]> {
    const t = likeText(q);
    const rows = (await this.db.q.execute(sql`select id, code, name, sale_price from inventory.product
      where deleted_at is null and (code ilike ${t} or name ilike ${t} or barcode = ${q}) order by (code ilike ${t}) desc, name limit ${limit}`)).rows as Array<{ id: string; code: string; name: string; sale_price: string | null }>;
    return rows.map((r) => ({ id: r.id, title: `${r.code} · ${r.name}`, subtitle: r.sale_price ? `Precio ${moneyText(r.sale_price)}` : null, link: `/inventory/products?id=${r.id}` }));
  }
}
