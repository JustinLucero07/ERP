import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService } from '@erp/core';
import { dec, type Decimal, DomainError } from '@erp/kernel';
import { ChartService } from './chart.service.js';

type Acc = Awaited<ReturnType<ChartService['listAccounts']>>[number];
interface Sums { debit: Decimal; credit: Decimal }
const zero = (): Sums => ({ debit: dec(0), credit: dec(0) });
const m2 = (d: Decimal) => d.toFixed(2);
/** balance in the account's natural sign (assets/expenses: debit − credit; others: credit − debit) */
const natural = (a: { nature: string }, s: Sums) => (a.nature === 'debit' ? s.debit.minus(s.credit) : s.credit.minus(s.debit));

export interface BalanceRow {
  accountId: string; code: string; name: string; level: number; type: string; isPostable: boolean;
  openingDebit: string; openingCredit: string; debit: string; credit: string; closingDebit: string; closingCredit: string; balance: string;
}
export interface StatementRow { accountId: string; code: string; name: string; level: number; isPostable: boolean; amount: string }

/**
 * Financial reports computed from posted journal lines (base currency). Groups aggregate their sub-accounts.
 * Sign conventions: trial balance in debit/credit columns; statements in each account's natural sign.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService, private readonly chart: ChartService) {}

  /** account id -> sums, for posted lines in [from, to] (both optional) */
  private async sums(opts: { from?: string; to?: string; before?: string; excludeClosing?: boolean; costCenterId?: string; accountIds?: string[] }) {
    const conds = [sql`l.company_id = ${this.db.companyId}`, sql`l.posted`];
    if (opts.from) conds.push(sql`l.entry_date >= ${opts.from}`);
    if (opts.to) conds.push(sql`l.entry_date <= ${opts.to}`);
    if (opts.before) conds.push(sql`l.entry_date < ${opts.before}`);
    if (opts.costCenterId) conds.push(sql`l.cost_center_id = ${opts.costCenterId}`);
    if (opts.excludeClosing) conds.push(sql`not exists (select 1 from accounting.journal_entry e where e.id = l.entry_id and e.kind = 'closing')`);
    if (opts.accountIds) conds.push(sql`l.account_id = any(${sql.param(opts.accountIds)}::uuid[])`);
    const { rows } = await this.db.q.execute<{ account_id: string; debit: string; credit: string }>(
      sql`select l.account_id, sum(l.debit) as debit, sum(l.credit) as credit from accounting.journal_line l where ${sql.join(conds, sql` and `)} group by l.account_id`);
    return new Map(rows.map((r) => [r.account_id, { debit: dec(r.debit), credit: dec(r.credit) }]));
  }

  /** Adds each account's sums to all its ancestors. */
  private rollUp(accounts: Acc[], leaf: Map<string, Sums>) {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const out = new Map<string, Sums>(accounts.map((a) => [a.id, zero()]));
    for (const [id, s] of leaf) {
      let cur = byId.get(id);
      while (cur) {
        const t = out.get(cur.id)!;
        t.debit = t.debit.plus(s.debit); t.credit = t.credit.plus(s.credit);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
    }
    return out;
  }

  // ---------- trial balance ----------

  async trialBalance(q: { from: string; to: string; level?: number; costCenterId?: string; hideZero?: boolean }) {
    const accounts = await this.chart.listAccounts();
    const opening = this.rollUp(accounts, await this.sums({ before: q.from, costCenterId: q.costCenterId }));
    const period = this.rollUp(accounts, await this.sums({ from: q.from, to: q.to, costCenterId: q.costCenterId }));
    const rows: BalanceRow[] = [];
    for (const a of accounts) {
      if (q.level && a.level > q.level) continue;
      const o = opening.get(a.id)!; const p = period.get(a.id)!;
      const openNet = o.debit.minus(o.credit);
      const closeNet = openNet.plus(p.debit).minus(p.credit);
      if ((q.hideZero ?? true) && o.debit.isZero() && o.credit.isZero() && p.debit.isZero() && p.credit.isZero()) continue;
      rows.push({
        accountId: a.id, code: a.code, name: a.name, level: a.level, type: a.type, isPostable: a.isPostable,
        openingDebit: m2(openNet.gt(0) ? openNet : dec(0)), openingCredit: m2(openNet.lt(0) ? openNet.abs() : dec(0)), debit: m2(p.debit), credit: m2(p.credit),
        closingDebit: m2(closeNet.gt(0) ? closeNet : dec(0)), closingCredit: m2(closeNet.lt(0) ? closeNet.abs() : dec(0)), balance: m2(closeNet),
      });
    }
    // totals only over postable accounts (groups would double count)
    const leaves = rows.filter((r) => accounts.find((a) => a.id === r.accountId)!.isPostable);
    const sum = (k: keyof BalanceRow) => m2(leaves.reduce((acc, r) => acc.plus(r[k] as string), dec(0)));
    const totals = { openingDebit: sum('openingDebit'), openingCredit: sum('openingCredit'), debit: sum('debit'), credit: sum('credit'), closingDebit: sum('closingDebit'), closingCredit: sum('closingCredit') };
    return { from: q.from, to: q.to, rows, totals, balanced: totals.debit === totals.credit && totals.closingDebit === totals.closingCredit };
  }

  // ---------- general ledger ----------

  async ledger(q: { accountId: string; from: string; to: string; partyId?: string; costCenterId?: string }) {
    const accounts = await this.chart.listAccounts();
    const acc = accounts.find((a) => a.id === q.accountId);
    if (!acc) throw new DomainError('NOT_FOUND', 'Cuenta no encontrada', 'not_found');
    const ids = accounts.filter((a) => a.id === acc.id || a.code.startsWith(`${acc.code}.`)).map((a) => a.id);
    const extra = [];
    if (q.partyId) extra.push(sql`and l.party_id = ${q.partyId}`);
    if (q.costCenterId) extra.push(sql`and l.cost_center_id = ${q.costCenterId}`);
    const { rows: openRows } = await this.db.q.execute<{ d: string; c: string }>(sql`select coalesce(sum(l.debit),0) d, coalesce(sum(l.credit),0) c from accounting.journal_line l
      where l.company_id = ${this.db.companyId} and l.posted and l.account_id = any(${sql.param(ids)}::uuid[]) and l.entry_date < ${q.from} ${sql.join(extra, sql` `)}`);
    const { rows } = await this.db.q.execute<{ entry_id: string; number: string; entry_date: string; entry_description: string; line_description: string | null; debit: string; credit: string;
      account_code: string; party_name: string | null; cost_center: string | null; source_entity: string | null; source_id: string | null; source_number: string | null }>(sql`
      select e.id entry_id, e.number, l.entry_date, e.description entry_description, l.description line_description, l.debit, l.credit, a.code account_code,
             p.legal_name party_name, cc.code cost_center, e.source_entity, e.source_id, e.source_number
        from accounting.journal_line l join accounting.journal_entry e on e.id = l.entry_id join accounting.account a on a.id = l.account_id
        left join core.party p on p.id = l.party_id left join accounting.cost_center cc on cc.id = l.cost_center_id
       where l.company_id = ${this.db.companyId} and l.posted and l.account_id = any(${sql.param(ids)}::uuid[]) and l.entry_date between ${q.from} and ${q.to} ${sql.join(extra, sql` `)}
       order by l.entry_date, e.number, l.line_no limit 20000`);
    const sign = acc.nature === 'debit' ? 1 : -1;
    let bal = dec(openRows[0]!.d).minus(openRows[0]!.c).times(sign);
    const opening = bal;
    const lines = rows.map((r) => {
      bal = bal.plus(dec(r.debit).minus(r.credit).times(sign));
      return { entryId: r.entry_id, number: r.number, date: r.entry_date, description: r.line_description || r.entry_description, accountCode: r.account_code, partyName: r.party_name,
        costCenter: r.cost_center, sourceEntity: r.source_entity, sourceId: r.source_id, sourceNumber: r.source_number, debit: m2(dec(r.debit)), credit: m2(dec(r.credit)), balance: m2(bal) };
    });
    const tD = rows.reduce((a, r) => a.plus(r.debit), dec(0));
    const tC = rows.reduce((a, r) => a.plus(r.credit), dec(0));
    return { account: { id: acc.id, code: acc.code, name: acc.name, nature: acc.nature }, from: q.from, to: q.to, opening: m2(opening), lines, totals: { debit: m2(tD), credit: m2(tC) }, closing: m2(bal) };
  }

  // ---------- journal book ----------

  async journalBook(q: { from: string; to: string }) {
    const { rows } = await this.db.q.execute<{ entry_id: string; number: string; entry_date: string; description: string; kind: string; source_number: string | null; line_no: number;
      account_code: string; account_name: string; line_description: string | null; debit: string; credit: string }>(sql`
      select e.id entry_id, e.number, e.entry_date, e.description, e.kind, e.source_number, l.line_no, a.code account_code, a.name account_name, l.description line_description, l.debit, l.credit
        from accounting.journal_entry e join accounting.journal_line l on l.entry_id = e.id join accounting.account a on a.id = l.account_id
       where e.company_id = ${this.db.companyId} and e.status = 'posted' and e.entry_date between ${q.from} and ${q.to}
       order by e.entry_date, e.number, l.line_no limit 50000`);
    const entries: Array<{ id: string; number: string; date: string; description: string; kind: string; sourceNumber: string | null; lines: Array<{ accountCode: string; accountName: string; description: string | null; debit: string; credit: string }> }> = [];
    for (const r of rows) {
      let e = entries.at(-1);
      if (!e || e.id !== r.entry_id) { e = { id: r.entry_id, number: r.number, date: r.entry_date, description: r.description, kind: r.kind, sourceNumber: r.source_number, lines: [] }; entries.push(e); }
      e.lines.push({ accountCode: r.account_code, accountName: r.account_name, description: r.line_description, debit: m2(dec(r.debit)), credit: m2(dec(r.credit)) });
    }
    const tD = rows.reduce((a, r) => a.plus(r.debit), dec(0));
    const tC = rows.reduce((a, r) => a.plus(r.credit), dec(0));
    return { from: q.from, to: q.to, entries, totals: { debit: m2(tD), credit: m2(tC) } };
  }

  // ---------- statements ----------

  private statementRows(accounts: Acc[], totals: Map<string, Sums>, types: string[], level?: number): StatementRow[] {
    return accounts.filter((a) => types.includes(a.type) && (!level || a.level <= level))
      .map((a) => ({ accountId: a.id, code: a.code, name: a.name, level: a.level, isPostable: a.isPostable, amount: m2(natural(a, totals.get(a.id)!)) }))
      .filter((r) => r.amount !== '0.00');
  }

  private sumOf(accounts: Acc[], totals: Map<string, Sums>, type: string) {
    return accounts.filter((a) => a.type === type && !a.parentId).reduce((acc, a) => acc.plus(natural(a, totals.get(a.id)!)), dec(0));
  }

  async incomeStatement(q: { from: string; to: string; level?: number; costCenterId?: string }) {
    const accounts = await this.chart.listAccounts();
    const totals = this.rollUp(accounts, await this.sums({ from: q.from, to: q.to, excludeClosing: true, costCenterId: q.costCenterId }));
    const income = this.sumOf(accounts, totals, 'income');
    const expense = this.sumOf(accounts, totals, 'expense');
    return {
      from: q.from, to: q.to, income: this.statementRows(accounts, totals, ['income'], q.level), expenses: this.statementRows(accounts, totals, ['expense'], q.level),
      totalIncome: m2(income), totalExpenses: m2(expense), netResult: m2(income.minus(expense)),
    };
  }

  async balanceSheet(q: { asOf: string; level?: number }) {
    const accounts = await this.chart.listAccounts();
    const totals = this.rollUp(accounts, await this.sums({ to: q.asOf }));
    const assets = this.sumOf(accounts, totals, 'asset');
    const liabilities = this.sumOf(accounts, totals, 'liability');
    const equity = this.sumOf(accounts, totals, 'equity');
    // income and expenses not yet transferred to equity by a year-closing entry
    const result = this.sumOf(accounts, totals, 'income').minus(this.sumOf(accounts, totals, 'expense'));
    return {
      asOf: q.asOf, assets: this.statementRows(accounts, totals, ['asset'], q.level), liabilities: this.statementRows(accounts, totals, ['liability'], q.level),
      equity: this.statementRows(accounts, totals, ['equity'], q.level), totalAssets: m2(assets), totalLiabilities: m2(liabilities), totalEquity: m2(equity),
      unclosedResult: m2(result), totalLiabilitiesAndEquity: m2(liabilities.plus(equity).plus(result)), balanced: assets.equals(liabilities.plus(equity).plus(result)),
    };
  }

  /**
   * Cash flow, direct method. In every entry that moves cash (accounts flagged "cash"), the cash change equals the sum of the
   * other lines (credit − debit); each of those lines is classified by its account's cash-flow category.
   */
  async cashFlow(q: { from: string; to: string }) {
    const accounts = await this.chart.listAccounts();
    const cashIds = accounts.filter((a) => a.isCash).map((a) => a.id);
    if (!cashIds.length) throw new DomainError('NO_CASH_ACCOUNTS', 'Marque las cuentas de caja y bancos como "efectivo" en el plan de cuentas', 'business_rule');
    const balanceOf = async (opts: { before?: string; to?: string }) => {
      const s = await this.sums({ ...opts, accountIds: cashIds });
      return [...s.values()].reduce((a, x) => a.plus(x.debit).minus(x.credit), dec(0));
    };
    const opening = await balanceOf({ before: q.from });
    const closing = await balanceOf({ to: q.to });
    const { rows } = await this.db.q.execute<{ account_id: string; amount: string }>(sql`
      select l.account_id, sum(l.credit - l.debit) amount from accounting.journal_line l
       where l.company_id = ${this.db.companyId} and l.posted and l.entry_date between ${q.from} and ${q.to}
         and not (l.account_id = any(${sql.param(cashIds)}::uuid[]))
         and exists (select 1 from accounting.journal_line c where c.entry_id = l.entry_id and c.account_id = any(${sql.param(cashIds)}::uuid[]))
       group by l.account_id`);
    const cats = { operating: [] as StatementRow[], investing: [] as StatementRow[], financing: [] as StatementRow[] };
    for (const r of rows) {
      const a = accounts.find((x) => x.id === r.account_id)!;
      const amount = dec(r.amount);
      if (amount.isZero()) continue;
      cats[a.cashFlowCategory ?? 'operating'].push({ accountId: a.id, code: a.code, name: a.name, level: a.level, isPostable: true, amount: m2(amount) });
    }
    const total = (xs: StatementRow[]) => xs.reduce((a, x) => a.plus(x.amount), dec(0));
    for (const xs of Object.values(cats)) xs.sort((a, b) => a.code.localeCompare(b.code));
    const net = total(cats.operating).plus(total(cats.investing)).plus(total(cats.financing));
    return {
      from: q.from, to: q.to, opening: m2(opening), closing: m2(closing), netChange: m2(net), ...cats,
      totalOperating: m2(total(cats.operating)), totalInvesting: m2(total(cats.investing)), totalFinancing: m2(total(cats.financing)),
      reconciles: opening.plus(net).toFixed(2) === closing.toFixed(2),
    };
  }

  /** Income and expense balances of a year (excluding a previous closing entry), for the year-end closing entry. */
  async profitAndLossBalances(from: string, to: string) {
    const accounts = await this.chart.listAccounts();
    const s = await this.sums({ from, to, excludeClosing: true });
    return accounts.filter((a) => a.isPostable && (a.type === 'income' || a.type === 'expense'))
      .map((a) => ({ account: a, net: (s.get(a.id) ?? zero()).debit.minus((s.get(a.id) ?? zero()).credit) }))
      .filter((x) => !x.net.isZero());
  }
}
