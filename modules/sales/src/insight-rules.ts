import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { InsightFinding, InsightRule } from '@erp/module-sdk';
import { companyToday, DbService, moneyText } from '@erp/core';

const rows = async <T>(db: DbService, q: ReturnType<typeof sql>) => (await db.q.execute(q)).rows as T[];
const pct = (v: number) => new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 }).format(v);

/** Products sold below their cost in the last 30 days (unit price after discount lower than the average cost). */
@Injectable()
export class BelowCostRule implements InsightRule {
  constructor(private readonly db: DbService) {}
  async evaluate(): Promise<InsightFinding[]> {
    const today = await companyToday(this.db);
    const r = await rows<{ product_id: string; name: string; lines: number; loss: string }>(this.db, sql`
      select l.product_id, coalesce(max(l.description), '') as name, count(*)::int as lines, sum(l.cost_amount - l.subtotal) as loss
      from sales.invoice_line l join sales.invoice i on i.id = l.invoice_id
      where i.status = 'posted' and i.doc_date > ${today}::date - 30 and l.product_id is not null and l.cost_amount is not null and l.subtotal < l.cost_amount
      group by l.product_id order by loss desc limit 5`);
    return r.map((x) => ({
      key: x.product_id, severity: 'danger', title: `Vende «${x.name}» por debajo del costo`,
      body: `${x.lines} ${x.lines === 1 ? 'línea' : 'líneas'} en los últimos 30 días; pierde ${moneyText(x.loss)}. Revise el precio de venta o los descuentos.`,
      link: `/inventory/products?id=${x.product_id}`,
    }));
  }
}

/**
 * Customers who pay later and later: average days paid after the due date in the last 90 days compared with the
 * 270 days before; alert when it grew by 10 days or more and is already at least 10 days late.
 */
@Injectable()
export class LatePayersRule implements InsightRule {
  constructor(private readonly db: DbService) {}
  async evaluate(): Promise<InsightFinding[]> {
    const today = await companyToday(this.db);
    const r = await rows<{ customer_id: string; name: string; recent: string; before: string }>(this.db, sql`
      with pay as (
        select i.customer_id, a.allocated_at, (a.allocated_at - i.due_date) as late
        from sales.collection_allocation a join sales.invoice i on i.id = a.invoice_id where a.voided_at is null
      )
      select p.customer_id, c.legal_name as name,
        avg(late) filter (where allocated_at > ${today}::date - 90) as recent,
        avg(late) filter (where allocated_at <= ${today}::date - 90 and allocated_at > ${today}::date - 360) as before
      from pay p join core.party c on c.id = p.customer_id
      group by p.customer_id, c.legal_name
      having count(*) filter (where allocated_at > ${today}::date - 90) >= 2 and count(*) filter (where allocated_at <= ${today}::date - 90 and allocated_at > ${today}::date - 360) >= 2`);
    return r.filter((x) => Number(x.recent) >= 10 && Number(x.recent) - Number(x.before) >= 10).slice(0, 5).map((x) => ({
      key: x.customer_id, severity: 'warn', title: `${x.name} paga cada vez más tarde`,
      body: `Antes pagaba ${Math.max(0, Math.round(Number(x.before)))} días después del vencimiento; en los últimos 3 meses, ${Math.round(Number(x.recent))} días. Considere revisar su crédito.`,
      link: `/parties?id=${x.customer_id}`,
    }));
  }
}

/** Gross margin of the current month clearly below the average of the previous three months. */
@Injectable()
export class MarginDropRule implements InsightRule {
  constructor(private readonly db: DbService) {}
  async evaluate(): Promise<InsightFinding[]> {
    const today = await companyToday(this.db);
    const [r] = await rows<{ now_sales: string | null; now_cost: string | null; prev_sales: string | null; prev_cost: string | null }>(this.db, sql`
      select sum(l.subtotal) filter (where i.doc_date >= date_trunc('month', ${today}::date)) as now_sales,
             sum(coalesce(l.cost_amount, 0)) filter (where i.doc_date >= date_trunc('month', ${today}::date)) as now_cost,
             sum(l.subtotal) filter (where i.doc_date < date_trunc('month', ${today}::date)) as prev_sales,
             sum(coalesce(l.cost_amount, 0)) filter (where i.doc_date < date_trunc('month', ${today}::date)) as prev_cost
      from sales.invoice_line l join sales.invoice i on i.id = l.invoice_id
      where i.status = 'posted' and i.doc_date >= date_trunc('month', ${today}::date) - interval '3 months' and l.cost_amount is not null`);
    const ns = Number(r?.now_sales ?? 0); const ps = Number(r?.prev_sales ?? 0);
    if (ns <= 0 || ps <= 0) return [];
    const now = ((ns - Number(r!.now_cost)) / ns) * 100;
    const prev = ((ps - Number(r!.prev_cost)) / ps) * 100;
    if (prev - now < 8) return [];
    return [{
      key: today.slice(0, 7), severity: 'warn', title: `El margen bajó al ${pct(now)} %`,
      body: `En los tres meses anteriores fue de ${pct(prev)} %. Revise precios, descuentos y el costo de las últimas compras.`,
      link: `/reporting/builder?dataset=sales.invoice_lines`,
    }];
  }
}
