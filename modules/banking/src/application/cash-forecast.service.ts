import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import type { CashflowItem, CashflowSource } from '@erp/module-sdk';
import { companyToday, DbService, ModuleActivationService, ModuleRegistry, PermissionService } from '@erp/core';
import { bankMovement } from '../infrastructure/schema.js';

export interface ForecastWeek {
  start: string; end: string; inflows: number; outflows: number; net: number; closing: number;
  items: Array<CashflowItem & { source: string }>;
}
export interface Forecast {
  today: string; opening: number; weeks: ForecastWeek[]; firstNegative: string | null; lowest: { week: string; balance: number } | null;
  overdueReceivables: number; overduePayables: number; sources: string[]; hidden: string[]; delayDays: number; includeOverdue: boolean;
}

const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const round = (v: number) => Math.round(v * 100) / 100;

/** Weeks start on Monday. */
export const weekStart = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return addDays(d, -((x.getUTCDay() + 6) % 7)); };

/**
 * Pure part of the forecast: places the expected movements in weeks and runs the balance. Collections arrive
 * `delayDays` later than their due date (what-if); overdue items go to the first week only when `includeOverdue`
 * (overdue payables always count: they are owed now).
 */
export function buildForecast(input: { today: string; opening: number; weeks: number; items: Array<CashflowItem & { source: string }>; delayDays: number; includeOverdue: boolean }) {
  const first = weekStart(input.today);
  const weeks: ForecastWeek[] = Array.from({ length: input.weeks }, (_, i) => ({ start: addDays(first, i * 7), end: addDays(first, i * 7 + 6), inflows: 0, outflows: 0, net: 0, closing: 0, items: [] }));
  const last = weeks.at(-1)!.end;
  let overdueReceivables = 0; let overduePayables = 0;
  for (const it of input.items) {
    let date = it.date;
    if (it.amount > 0) {
      if (it.overdue) { overdueReceivables += it.amount; if (!input.includeOverdue) continue; date = input.today; }
      date = addDays(date < input.today ? input.today : date, input.delayDays);
    } else if (it.overdue || date < input.today) {
      if (it.overdue) overduePayables += -it.amount;
      date = input.today;
    }
    if (date > last) continue;
    const w = weeks.find((x) => date >= x.start && date <= x.end) ?? weeks[0]!;
    w.items.push({ ...it, date });
    if (it.amount > 0) w.inflows += it.amount; else w.outflows += -it.amount;
  }
  let bal = input.opening;
  let firstNegative: string | null = null;
  let lowest: { week: string; balance: number } | null = null;
  for (const w of weeks) {
    w.inflows = round(w.inflows); w.outflows = round(w.outflows); w.net = round(w.inflows - w.outflows);
    bal = round(bal + w.net); w.closing = bal;
    w.items.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
    if (bal < 0 && !firstNegative) firstNegative = w.start;
    if (!lowest || bal < lowest.balance) lowest = { week: w.start, balance: bal };
  }
  return { weeks, firstNegative, lowest, overdueReceivables: round(overdueReceivables), overduePayables: round(overduePayables) };
}

/**
 * Cash-flow forecast: current cash and bank balance plus the movements every module expects (collections, supplier
 * payments, payroll, taxes), week by week. Each source is shown only to users with its permission; the ones hidden
 * are named so the user knows the forecast is partial.
 */
@Injectable()
export class CashForecastService {
  private readonly logger = new Logger('Flujo de caja');
  constructor(
    private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService, private readonly moduleRef: ModuleRef,
  ) {}

  async forecast(opts: { weeks: number; delayDays: number; includeOverdue: boolean }): Promise<Forecast> {
    const today = await companyToday(this.db);
    const [b] = await this.db.q.select({ total: sql<string>`coalesce(sum(${bankMovement.amount}), 0)` }).from(bankMovement)
      .where(and(eq(bankMovement.companyId, this.db.companyId), eq(bankMovement.status, 'posted')));
    const opening = round(Number(b?.total ?? 0));
    const to = addDays(weekStart(today), opts.weeks * 7 - 1);
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const items: Array<CashflowItem & { source: string }> = [];
    const sources: string[] = []; const hidden: string[] = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const s of m.cashflows ?? []) {
        if (!(await this.permissions.can(s.permission))) { hidden.push(s.label); continue; }
        try {
          const flows = await this.db.savepoint(() => this.moduleRef.get<CashflowSource>(s.source as never, { strict: false }).flows(today, to));
          items.push(...flows.map((f) => ({ ...f, source: s.label })));
          sources.push(s.label);
        } catch (e) { this.logger.warn(`Fuente ${s.code}: ${(e as Error).message}`); hidden.push(s.label); }
      }
    }
    return { today, opening, ...buildForecast({ today, opening, weeks: opts.weeks, items, delayDays: opts.delayDays, includeOverdue: opts.includeOverdue }), sources, hidden, delayDays: opts.delayDays, includeOverdue: opts.includeOverdue };
  }
}
