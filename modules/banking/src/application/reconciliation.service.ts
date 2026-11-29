import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DbService, EventBus } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { StatementReconciled } from '../contracts/index.js';
import { autoMatch } from '../domain/matching.js';
import { bankAccount, bankMovement, bankStatement, statementLine } from '../infrastructure/schema.js';
import { BankingService, type MovementInput } from './banking.service.js';

export interface StatementInput {
  bankAccountId: string; periodFrom: string; periodTo: string; openingBalance: string; closingBalance: string;
  lines: Array<{ date: string; description: string; reference?: string | null; amount: string }>;
}

/** Bank statements (imported or typed) reconciled against the book movements of the account. */
@Injectable()
export class ReconciliationService {
  constructor(private readonly db: DbService, private readonly banking: BankingService, private readonly events: EventBus) {}

  list(bankAccountId?: string) {
    const conds = [eq(bankStatement.companyId, this.db.companyId)];
    if (bankAccountId) conds.push(eq(bankStatement.bankAccountId, bankAccountId));
    return this.db.q.select({ s: bankStatement, accountName: bankAccount.name,
      lines: sql<number>`(select count(*)::int from banking.bank_statement_line l where l.statement_id = ${bankStatement.id})`,
      matched: sql<number>`(select count(*)::int from banking.bank_statement_line l where l.statement_id = ${bankStatement.id} and l.movement_id is not null)` })
      .from(bankStatement).innerJoin(bankAccount, eq(bankAccount.id, bankStatement.bankAccountId)).where(and(...conds)).orderBy(desc(bankStatement.periodTo))
      .then((rows) => rows.map((r) => ({ ...r.s, accountName: r.accountName, lines: r.lines, matched: r.matched })));
  }

  async create(input: StatementInput) {
    const account = await this.banking.getAccount(input.bankAccountId);
    if (input.periodFrom > input.periodTo) throw new DomainError('VALIDATION', 'Rango de fechas inválido', 'validation');
    const sum = input.lines.reduce((a, l) => a.plus(l.amount), dec(0));
    if (!dec(input.openingBalance).plus(sum).toDecimalPlaces(2).equals(dec(input.closingBalance).toDecimalPlaces(2))) {
      throw new DomainError('STATEMENT_UNBALANCED', `Saldo inicial ${dec(input.openingBalance).toFixed(2)} + movimientos ${sum.toFixed(2)} no da el saldo final ${dec(input.closingBalance).toFixed(2)} del extracto`, 'validation');
    }
    const out = input.lines.find((l) => l.date < input.periodFrom || l.date > input.periodTo);
    if (out) throw new DomainError('VALIDATION', `La línea del ${out.date} está fuera del período del extracto`, 'validation');
    const [prev] = await this.db.q.select().from(bankStatement).where(and(eq(bankStatement.bankAccountId, account.id), sql`${bankStatement.periodTo} >= ${input.periodFrom}`)).limit(1);
    if (prev) throw new DomainError('STATEMENT_OVERLAP', 'Ya existe un extracto que cubre esas fechas', 'business_rule');
    const id = newId();
    await this.db.q.insert(bankStatement).values({ id, companyId: this.db.companyId, bankAccountId: account.id, periodFrom: input.periodFrom, periodTo: input.periodTo,
      openingBalance: input.openingBalance, closingBalance: input.closingBalance, createdBy: this.db.ctx.userId });
    if (input.lines.length) {
      await this.db.q.insert(statementLine).values(input.lines.map((l, i) => ({ id: newId(), companyId: this.db.companyId, statementId: id, lineNo: i + 1, lineDate: l.date,
        description: l.description, reference: l.reference ?? null, amount: l.amount })));
    }
    await this.autoMatch(id);
    return this.get(id);
  }

  private async header(id: string) {
    const [s] = await this.db.q.select().from(bankStatement).where(and(eq(bankStatement.id, id), eq(bankStatement.companyId, this.db.companyId)));
    if (!s) throw notFound('Extracto', id);
    return s;
  }

  /** Statement lines with their match, book movements still pending, and the reconciliation summary. */
  async get(id: string) {
    const s = await this.header(id);
    const account = await this.banking.getAccount(s.bankAccountId);
    const lines = await this.db.q.select({ l: statementLine, movementNumber: bankMovement.number, movementDescription: bankMovement.description, movementDate: bankMovement.movementDate })
      .from(statementLine).leftJoin(bankMovement, eq(bankMovement.id, statementLine.movementId)).where(eq(statementLine.statementId, id)).orderBy(asc(statementLine.lineNo));
    const pending = await this.db.q.select().from(bankMovement)
      .where(and(eq(bankMovement.bankAccountId, s.bankAccountId), eq(bankMovement.status, 'posted'), isNull(bankMovement.statementLineId), lte(bankMovement.movementDate, s.periodTo)))
      .orderBy(asc(bankMovement.movementDate));
    const matchedIds = new Set(lines.map((r) => r.l.movementId).filter(Boolean));
    // opening balances are reconciled by definition (they are the bank's own starting point)
    const outstanding = pending.filter((m) => !matchedIds.has(m.id) && m.kind !== 'opening');
    const [book] = await this.db.q.select({ b: sql<string>`coalesce(sum(${bankMovement.amount}), 0)` }).from(bankMovement)
      .where(and(eq(bankMovement.bankAccountId, s.bankAccountId), eq(bankMovement.status, 'posted'), lte(bankMovement.movementDate, s.periodTo)));
    const prev = await this.db.q.select({ id: bankMovement.id, amount: bankMovement.amount }).from(bankMovement)
      .where(and(eq(bankMovement.bankAccountId, s.bankAccountId), eq(bankMovement.status, 'posted'), lte(bankMovement.movementDate, s.periodTo),
        sql`(${bankMovement.statementLineId} is not null or ${bankMovement.kind} = 'opening')`));
    const previouslyReconciled = prev.filter((m) => !matchedIds.has(m.id)).reduce((a, m) => a.plus(m.amount), dec(0));
    const outstandingTotal = outstanding.reduce((a, m) => a.plus(m.amount), dec(0));
    const unmatchedLines = lines.filter((r) => !r.l.movementId);
    const unmatchedTotal = unmatchedLines.reduce((a, r) => a.plus(r.l.amount), dec(0));
    // statement lines add up to (closing − opening) by construction; once every line is matched, the statement agrees with the
    // books when its opening balance equals what was already reconciled before
    const difference = previouslyReconciled.minus(s.openingBalance);
    return {
      ...s, accountName: account.name, currency: account.currency,
      lines: lines.map((r) => ({ ...r.l, movementNumber: r.movementNumber, movementDescription: r.movementDescription, movementDate: r.movementDate })),
      outstanding,
      summary: { bookBalance: dec(book!.b).toFixed(2), outstandingTotal: outstandingTotal.toFixed(2), unmatchedLines: unmatchedLines.length, unmatchedTotal: unmatchedTotal.toFixed(2),
        statementBalance: dec(s.closingBalance).toFixed(2), previouslyReconciled: previouslyReconciled.toFixed(2), difference: difference.toFixed(2),
        /** book − outstanding + statement-only lines; equals the statement balance when everything is explained */
        adjustedBookBalance: dec(book!.b).minus(outstandingTotal).plus(unmatchedTotal).toFixed(2),
        canClose: unmatchedLines.length === 0 && difference.toFixed(2) === '0.00' },
    };
  }

  async autoMatch(id: string) {
    const s = await this.assertOpen(id);
    const lines = await this.db.q.select().from(statementLine).where(and(eq(statementLine.statementId, id), isNull(statementLine.movementId)));
    const book = await this.db.q.select().from(bankMovement)
      .where(and(eq(bankMovement.bankAccountId, s.bankAccountId), eq(bankMovement.status, 'posted'), isNull(bankMovement.statementLineId)));
    const taken = new Set((await this.db.q.select({ m: statementLine.movementId }).from(statementLine).where(eq(statementLine.statementId, id))).map((r) => r.m));
    const pairs = autoMatch(lines.map((l) => ({ id: l.id, date: l.lineDate, amount: l.amount, reference: l.reference, description: l.description })),
      book.filter((m) => !taken.has(m.id)).map((m) => ({ id: m.id, date: m.movementDate, amount: m.amount, reference: m.reference, checkNumber: m.checkNumber })));
    for (const p of pairs) await this.db.q.update(statementLine).set({ movementId: p.movementId }).where(eq(statementLine.id, p.lineId));
    return { matched: pairs.length };
  }

  async match(id: string, lineId: string, movementId: string) {
    const s = await this.assertOpen(id);
    const [line] = await this.db.q.select().from(statementLine).where(and(eq(statementLine.id, lineId), eq(statementLine.statementId, id)));
    if (!line) throw notFound('Línea de extracto', lineId);
    const m = await this.banking.getMovement(movementId);
    if (m.bankAccountId !== s.bankAccountId || m.status !== 'posted' || m.statementLineId) throw new DomainError('VALIDATION', 'El movimiento no está disponible para conciliar', 'validation');
    if (!dec(m.amount).equals(line.amount)) throw new DomainError('AMOUNT_MISMATCH', `Los montos no coinciden (${dec(line.amount).toFixed(2)} / ${dec(m.amount).toFixed(2)})`, 'business_rule');
    const [other] = await this.db.q.select({ id: statementLine.id }).from(statementLine).where(eq(statementLine.movementId, movementId));
    if (other) throw new DomainError('ALREADY_MATCHED', 'El movimiento ya está asociado a otra línea', 'business_rule');
    await this.db.q.update(statementLine).set({ movementId }).where(eq(statementLine.id, lineId));
    return this.get(id);
  }

  async unmatch(id: string, lineId: string) {
    await this.assertOpen(id);
    await this.db.q.update(statementLine).set({ movementId: null }).where(and(eq(statementLine.id, lineId), eq(statementLine.statementId, id)));
    return this.get(id);
  }

  /** A bank charge / interest that only appears on the statement: record it in the books and match it. */
  async createMovementFromLine(id: string, lineId: string, input: Pick<MovementInput, 'kind' | 'counterpartAccountId'> & { description?: string | null }) {
    const s = await this.assertOpen(id);
    const [line] = await this.db.q.select().from(statementLine).where(and(eq(statementLine.id, lineId), eq(statementLine.statementId, id)));
    if (!line) throw notFound('Línea de extracto', lineId);
    if (line.movementId) throw new DomainError('ALREADY_MATCHED', 'La línea ya está conciliada', 'business_rule');
    const amount = dec(line.amount);
    const m = await this.banking.create({ bankAccountId: s.bankAccountId, date: line.lineDate, kind: input.kind, amount: amount.abs().toString(), description: input.description || line.description,
      reference: line.reference, counterpartAccountId: input.counterpartAccountId, direction: amount.isNegative() ? 'out' : 'in' });
    if (!dec(m.amount).equals(amount)) throw new DomainError('VALIDATION', `El tipo de movimiento no corresponde al signo de la línea (${amount.isNegative() ? 'salida' : 'entrada'})`, 'validation');
    await this.db.q.update(statementLine).set({ movementId: m.id }).where(eq(statementLine.id, lineId));
    return this.get(id);
  }

  /** Locks the matches: movements become reconciled and can no longer be voided. */
  async close(id: string) {
    const r = await this.get(id);
    if (r.status !== 'open') throw new DomainError('STATEMENT_CLOSED', 'El extracto ya está conciliado', 'business_rule');
    if (!r.summary.canClose) {
      throw new DomainError('RECONCILIATION_DIFFERENCE', r.summary.unmatchedLines
        ? `Faltan ${r.summary.unmatchedLines} líneas del extracto por conciliar`
        : `El saldo inicial del extracto no coincide con lo conciliado anteriormente (diferencia ${r.summary.difference})`, 'business_rule');
    }
    const now = new Date().toISOString();
    for (const l of r.lines) await this.db.q.update(bankMovement).set({ statementLineId: l.id, reconciledAt: now }).where(eq(bankMovement.id, l.movementId!));
    await this.db.q.update(bankStatement).set({ status: 'reconciled', reconciledAt: now, reconciledBy: this.db.ctx.userId }).where(eq(bankStatement.id, id));
    await this.events.publish(StatementReconciled, { aggregateId: id, payload: { statementId: id, bankAccountId: r.bankAccountId, periodTo: r.periodTo, closingBalance: dec(r.closingBalance).toString() } });
    return this.get(id);
  }

  /** Undo a reconciliation (e.g. to void a movement that was matched by mistake). */
  async reopen(id: string) {
    const s = await this.header(id);
    if (s.status !== 'reconciled') return this.get(id);
    const [later] = await this.db.q.select({ id: bankStatement.id }).from(bankStatement)
      .where(and(eq(bankStatement.bankAccountId, s.bankAccountId), eq(bankStatement.status, 'reconciled'), sql`${bankStatement.periodFrom} > ${s.periodTo}`)).limit(1);
    if (later) throw new DomainError('LATER_STATEMENT', 'Reabra primero los extractos posteriores', 'business_rule');
    const lines = await this.db.q.select({ m: statementLine.movementId }).from(statementLine).where(eq(statementLine.statementId, id));
    const ids = lines.map((l) => l.m).filter((x): x is string => Boolean(x));
    if (ids.length) await this.db.q.update(bankMovement).set({ statementLineId: null, reconciledAt: null }).where(inArray(bankMovement.id, ids));
    await this.db.q.update(bankStatement).set({ status: 'open', reconciledAt: null, reconciledBy: null }).where(eq(bankStatement.id, id));
    return this.get(id);
  }

  private async assertOpen(id: string) {
    const s = await this.header(id);
    if (s.status !== 'open') throw new DomainError('STATEMENT_CLOSED', 'El extracto ya está conciliado: reábralo para modificarlo', 'business_rule');
    return s;
  }
}
