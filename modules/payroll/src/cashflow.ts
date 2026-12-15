import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { CashflowItem, CashflowSource } from '@erp/module-sdk';
import { DbService } from '@erp/core';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * Cash-flow forecast: the monthly payroll. An approved, unpaid run counts with its real net on its pay date; the
 * months still without a run are estimated with the net of the last regular run, at the end of the month.
 */
@Injectable()
export class PayrollCashflow implements CashflowSource {
  constructor(private readonly db: DbService) {}
  async flows(from: string, to: string): Promise<CashflowItem[]> {
    const runs = (await this.db.q.execute(sql`select id, kind, period_end::text as period_end, pay_date::text as pay_date, total_net, paid_at
      from payroll.run where status = 'posted' and kind = 'regular' order by period_end desc limit 24`)).rows as Array<{ id: string; kind: string; period_end: string; pay_date: string; total_net: string; paid_at: string | null }>;
    if (!runs.length) return [];
    const out: CashflowItem[] = [];
    // approved and not paid yet: the real amount
    for (const r of runs.filter((x) => !x.paid_at && x.pay_date <= to)) {
      out.push({ date: r.pay_date, amount: -Number(r.total_net), kind: 'payroll', overdue: r.pay_date < from, label: `Nómina de ${MONTHS[Number(r.period_end.slice(5, 7)) - 1]} (aprobada)`, link: `/payroll/runs?id=${r.id}` });
    }
    // months ahead without a run: estimate with the last regular payroll
    const last = runs[0]!;
    const covered = new Set(runs.map((r) => r.period_end.slice(0, 7)));
    for (let d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1)) {
      const ym = d.toISOString().slice(0, 7);
      if (covered.has(ym)) continue;
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      if (end < from || end > to) continue;
      out.push({ date: end, amount: -Number(last.total_net), kind: 'payroll', label: `Nómina de ${MONTHS[d.getUTCMonth()]} (estimada con la última)` });
    }
    return out;
  }
}
