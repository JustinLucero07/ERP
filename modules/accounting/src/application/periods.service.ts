import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { coreTables, DbService, EventBus } from '@erp/core';
import { DomainError, newId, notFound } from '@erp/kernel';
import { PeriodClosed } from '../contracts/index.js';
import { fiscalYear, journalEntry, period } from '../infrastructure/schema.js';

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Fiscal years (calendar years) and monthly periods; created on demand, closed explicitly. */
@Injectable()
export class PeriodsService {
  constructor(private readonly db: DbService, private readonly events: EventBus) {}

  async listYears() {
    const years = await this.db.q.select().from(fiscalYear).where(eq(fiscalYear.companyId, this.db.companyId)).orderBy(desc(fiscalYear.year));
    const periods = await this.db.q.select().from(period).where(eq(period.companyId, this.db.companyId)).orderBy(asc(period.startDate));
    const counts = await this.db.q.select({ periodId: journalEntry.periodId, posted: sql<number>`count(*) filter (where ${journalEntry.status} = 'posted')::int`,
      drafts: sql<number>`count(*) filter (where ${journalEntry.status} = 'draft')::int` })
      .from(journalEntry).where(eq(journalEntry.companyId, this.db.companyId)).groupBy(journalEntry.periodId);
    return years.map((y) => ({
      ...y, periods: periods.filter((p) => p.fiscalYearId === y.id).map((p) => ({ ...p, entries: counts.find((c) => c.periodId === p.id)?.posted ?? 0, drafts: counts.find((c) => c.periodId === p.id)?.drafts ?? 0 })),
    }));
  }

  /** Creates the fiscal year (12 monthly periods) if it does not exist. */
  async ensureYear(year: number) {
    const companyId = this.db.companyId;
    const [found] = await this.db.q.select().from(fiscalYear).where(and(eq(fiscalYear.companyId, companyId), eq(fiscalYear.year, year)));
    if (found) return found;
    const id = newId();
    await this.db.q.insert(fiscalYear).values({ id, companyId, year, startDate: `${year}-01-01`, endDate: `${year}-12-31` }).onConflictDoNothing();
    const [fy] = await this.db.q.select().from(fiscalYear).where(and(eq(fiscalYear.companyId, companyId), eq(fiscalYear.year, year)));
    for (let m = 1; m <= 12; m++) {
      await this.db.q.insert(period).values({ id: newId(), companyId, fiscalYearId: fy!.id, number: m, startDate: `${year}-${pad(m)}-01`, endDate: `${year}-${pad(m)}-${pad(lastDay(year, m))}` })
        .onConflictDoNothing();
    }
    return fy!;
  }

  /** Open period for a date (creating its fiscal year if needed), or a clear error if it is closed. */
  async openPeriodFor(date: string, opts: { allowClosed?: boolean } = {}) {
    await this.ensureYear(Number(date.slice(0, 4)));
    const [p] = await this.db.q.select().from(period).where(and(eq(period.companyId, this.db.companyId), lte(period.startDate, date), gte(period.endDate, date)));
    if (!p) throw new DomainError('NO_PERIOD', `No hay período contable para ${date}`, 'business_rule');
    if (p.status === 'closed' && !opts.allowClosed) {
      throw new DomainError('PERIOD_CLOSED', `El período contable ${p.startDate.slice(5, 7)}/${p.startDate.slice(0, 4)} está cerrado: no se pueden registrar documentos con fecha ${date}`, 'business_rule', { date });
    }
    return p;
  }

  async getPeriod(id: string) {
    const [p] = await this.db.q.select().from(period).where(and(eq(period.id, id), eq(period.companyId, this.db.companyId)));
    if (!p) throw notFound('Período', id);
    return p;
  }

  async closePeriod(id: string) {
    const p = await this.getPeriod(id);
    if (p.status === 'closed') return p;
    const [draft] = await this.db.q.select({ number: journalEntry.id }).from(journalEntry)
      .where(and(eq(journalEntry.companyId, this.db.companyId), eq(journalEntry.periodId, id), eq(journalEntry.status, 'draft'))).limit(1);
    if (draft) throw new DomainError('PERIOD_HAS_DRAFTS', 'Hay asientos en borrador en el período: contabilícelos o descártelos antes de cerrar', 'business_rule');
    const [prevOpen] = await this.db.q.select({ id: period.id }).from(period)
      .where(and(eq(period.companyId, this.db.companyId), eq(period.status, 'open'), sql`${period.endDate} < ${p.startDate}`)).limit(1);
    if (prevOpen) throw new DomainError('PREVIOUS_PERIOD_OPEN', 'Cierre primero los períodos anteriores', 'business_rule');
    const [row] = await this.db.q.update(period).set({ status: 'closed', closedAt: new Date().toISOString(), closedBy: this.db.ctx.userId }).where(eq(period.id, id)).returning();
    await this.events.publish(PeriodClosed, { aggregateId: id, payload: { periodId: id, startDate: p.startDate, endDate: p.endDate } });
    return row!;
  }

  async reopenPeriod(id: string) {
    const p = await this.getPeriod(id);
    const [fy] = await this.db.q.select().from(fiscalYear).where(eq(fiscalYear.id, p.fiscalYearId));
    if (fy?.status === 'closed') throw new DomainError('YEAR_CLOSED', 'El ejercicio está cerrado: reabra primero el ejercicio', 'business_rule');
    const [laterClosed] = await this.db.q.select({ id: period.id }).from(period)
      .where(and(eq(period.companyId, this.db.companyId), eq(period.status, 'closed'), sql`${period.startDate} > ${p.endDate}`)).limit(1);
    if (laterClosed) throw new DomainError('LATER_PERIOD_CLOSED', 'Reabra primero los períodos posteriores', 'business_rule');
    const [row] = await this.db.q.update(period).set({ status: 'open', closedAt: null, closedBy: null }).where(eq(period.id, id)).returning();
    return row!;
  }

  async getYear(id: string) {
    const [y] = await this.db.q.select().from(fiscalYear).where(and(eq(fiscalYear.id, id), eq(fiscalYear.companyId, this.db.companyId)));
    if (!y) throw notFound('Ejercicio', id);
    return y;
  }

  async markYearClosed(id: string, closingEntryId: string | null) {
    await this.db.q.update(period).set({ status: 'closed', closedAt: new Date().toISOString(), closedBy: this.db.ctx.userId })
      .where(and(eq(period.fiscalYearId, id), eq(period.status, 'open')));
    await this.db.q.update(fiscalYear).set({ status: 'closed', closingEntryId, closedAt: new Date().toISOString(), closedBy: this.db.ctx.userId }).where(eq(fiscalYear.id, id));
  }

  async today() {
    const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    return new Intl.DateTimeFormat('en-CA', { timeZone: c?.tz ?? 'America/Guayaquil' }).format(new Date());
  }
}
