import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DbService } from '@erp/core';
import { dec, DomainError } from '@erp/kernel';
import { fiscalYear, period } from '../infrastructure/schema.js';
import { JournalService } from './journal.service.js';
import { PeriodsService } from './periods.service.js';
import { PostingService } from './posting.service.js';
import { ReportsService } from './reports.service.js';

/** Year-end close: income and expense balances are moved to the "result of the year" account and every period is closed. */
@Injectable()
export class ClosingService {
  constructor(private readonly db: DbService, private readonly periods: PeriodsService, private readonly journal: JournalService,
    private readonly reports: ReportsService, private readonly posting: PostingService) {}

  async closeYear(id: string) {
    const y = await this.periods.getYear(id);
    if (y.status === 'closed') throw new DomainError('YEAR_CLOSED', 'El ejercicio ya está cerrado', 'business_rule');
    const [prev] = await this.db.q.select({ id: fiscalYear.id }).from(fiscalYear)
      .where(and(eq(fiscalYear.companyId, this.db.companyId), eq(fiscalYear.year, y.year - 1), eq(fiscalYear.status, 'open')));
    if (prev) throw new DomainError('PREVIOUS_YEAR_OPEN', `Cierre primero el ejercicio ${y.year - 1}`, 'business_rule');
    const balances = await this.reports.profitAndLossBalances(y.startDate, y.endDate);
    let entryId: string | null = null;
    if (balances.length) {
      const resultAccount = await this.posting.resolveAccount('year_result', {});
      const net = balances.reduce((a, b) => a.plus(b.net), dec(0)); // debit − credit of P&L
      const lines = balances.map((b) => ({
        accountId: b.account.id, debit: b.net.isNegative() ? b.net.abs().toFixed(2) : '0', credit: b.net.isPositive() ? b.net.toFixed(2) : '0',
        description: `Cierre ${y.year}`,
      }));
      // net > 0: expenses exceeded income (loss) -> debit result; otherwise profit -> credit result
      lines.push({ accountId: resultAccount, debit: net.isPositive() ? net.toFixed(2) : '0', credit: net.isNegative() ? net.abs().toFixed(2) : '0', description: `Resultado del ejercicio ${y.year}` });
      entryId = await this.journal.create({ entryDate: y.endDate, description: `Cierre del ejercicio ${y.year}`, kind: 'closing', lines: lines.filter((l) => l.debit !== '0' || l.credit !== '0') }, true);
    }
    await this.periods.markYearClosed(id, entryId);
    return { closingEntryId: entryId, accounts: balances.length };
  }

  /** Reopens the year: reverses its closing entry and reopens the last period (earlier ones stay closed). */
  async reopenYear(id: string) {
    const y = await this.periods.getYear(id);
    if (y.status !== 'closed') throw new DomainError('YEAR_OPEN', 'El ejercicio está abierto', 'business_rule');
    const [next] = await this.db.q.select({ id: fiscalYear.id }).from(fiscalYear)
      .where(and(eq(fiscalYear.companyId, this.db.companyId), eq(fiscalYear.year, y.year + 1), eq(fiscalYear.status, 'closed')));
    if (next) throw new DomainError('NEXT_YEAR_CLOSED', `Reabra primero el ejercicio ${y.year + 1}`, 'business_rule');
    await this.db.q.update(fiscalYear).set({ status: 'open', closedAt: null, closedBy: null, closingEntryId: null }).where(eq(fiscalYear.id, id));
    await this.db.q.update(period).set({ status: 'open', closedAt: null, closedBy: null }).where(and(eq(period.fiscalYearId, id), eq(period.endDate, y.endDate)));
    if (y.closingEntryId) await this.journal.reverse(y.closingEntryId, y.endDate, 'Reapertura del ejercicio', { allowClosing: true });
  }
}
