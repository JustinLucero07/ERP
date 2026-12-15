import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { InsightFinding, InsightRule } from '@erp/module-sdk';
import { companyToday, DbService } from '@erp/core';

const qty = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 2 });

/** Products that run out soon at the pace of the last 30 days (fewer than 10 days of stock left). */
@Injectable()
export class StockDaysRule implements InsightRule {
  constructor(private readonly db: DbService) {}
  async evaluate(): Promise<InsightFinding[]> {
    const today = await companyToday(this.db);
    const r = (await this.db.q.execute(sql`
      with out30 as (
        select product_id, -sum(qty) as used from inventory.stock_move where qty < 0 and reason <> 'transfer' and move_date > ${today}::date - 30 group by product_id
      ), stock as (select product_id, sum(qty) as qty from inventory.stock_balance group by product_id)
      select p.id, p.name, u.code as uom, coalesce(s.qty, 0) as qty, o.used, coalesce(s.qty, 0) / (o.used / 30.0) as days
      from out30 o join inventory.product p on p.id = o.product_id join inventory.uom u on u.id = p.base_uom_id left join stock s on s.product_id = o.product_id
      where p.deleted_at is null and p.type = 'stockable' and o.used > 0 and coalesce(s.qty, 0) / (o.used / 30.0) < 10
      order by days asc limit 6`)).rows as Array<{ id: string; name: string; uom: string; qty: string; used: string; days: string }>;
    return r.map((x) => {
      const days = Math.max(0, Math.floor(Number(x.days)));
      return {
        key: x.id, severity: days <= 3 ? 'danger' : 'warn',
        title: days === 0 ? `«${x.name}» está agotado` : `Quedan ${days} ${days === 1 ? 'día' : 'días'} de «${x.name}»`,
        body: `Existencia ${qty.format(Number(x.qty))} ${x.uom}; en los últimos 30 días salieron ${qty.format(Number(x.used))} ${x.uom}. Planifique la compra o la producción.`,
        link: `/inventory/products?id=${x.id}`,
      };
    });
  }
}
