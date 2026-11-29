import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { ACCOUNTING_ENTITIES, JournalEntryPosted } from '../contracts/index.js';
import { account, costCenter, type EntryKind, journalEntry, journalLine } from '../infrastructure/schema.js';
import { ChartService } from './chart.service.js';
import { PeriodsService } from './periods.service.js';

export interface EntryLineInput {
  accountId: string;
  debit?: string | null;
  credit?: string | null;
  description?: string | null;
  partyId?: string | null;
  costCenterId?: string | null;
  amountCurrency?: string | null;
  role?: string | null;
  /** used to pick the branch cost center automatically for income/expense lines */
  branchId?: string | null;
}

export interface EntryInput {
  entryDate: string;
  description: string;
  reference?: string | null;
  kind?: EntryKind;
  currency?: string;
  exchangeRate?: string;
  branchId?: string | null;
  partyId?: string | null;
  source?: { entity: string; id: string; number?: string | null; eventId?: string | null; eventType?: string | null; ruleId?: string | null } | null;
  reversalOf?: string | null;
  lines: EntryLineInput[];
}

/** Journal entries: validation, numbering, posting and reversal. Posted entries are immutable (DB trigger). */
@Injectable()
export class JournalService implements OnModuleInit {
  constructor(
    private readonly entities: EntityRegistry,
    private readonly db: DbService,
    private readonly chart: ChartService,
    private readonly periods: PeriodsService,
    private readonly numbering: NumberingService,
    private readonly events: EventBus,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: ACCOUNTING_ENTITIES.entry, moduleCode: 'accounting', label: 'Asiento contable', readPermission: 'accounting.entry.read', writePermission: 'accounting.entry.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'entryDate', label: 'Fecha', type: 'date' }, { key: 'description', label: 'Concepto', type: 'text' },
        { key: 'totalDebit', label: 'Total', type: 'money' }],
      load: async (id) => this.get(id).catch(() => null), title: (r) => `Asiento ${String(r.number ?? 'borrador')}`, link: (id) => `/accounting/entries?id=${id}`,
    });
  }

  async baseCurrency() {
    return this.db.memo(`acc:base:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ cur: coreTables.company.baseCurrency }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return c!.cur;
    });
  }

  /** Creates an entry; with `post` it is validated, numbered and posted in the same transaction. */
  async create(input: EntryInput, post: boolean) {
    const kind = input.kind ?? 'manual';
    const p = await this.periods.openPeriodFor(input.entryDate, { allowClosed: kind === 'closing' });
    const lines = await this.validateLines(input.lines, input.branchId ?? null);
    const id = newId();
    await this.db.q.insert(journalEntry).values({
      id, companyId: this.db.companyId, entryDate: input.entryDate, periodId: p.id, kind, description: input.description, reference: input.reference ?? null,
      currency: input.currency ?? (await this.baseCurrency()), exchangeRate: input.exchangeRate ?? '1', branchId: input.branchId ?? null, partyId: input.partyId ?? null,
      sourceEntity: input.source?.entity ?? null, sourceId: input.source?.id ?? null, sourceNumber: input.source?.number ?? null, sourceEventId: input.source?.eventId ?? null,
      sourceEventType: input.source?.eventType ?? null, postingRuleId: input.source?.ruleId ?? null, reversalOf: input.reversalOf ?? null,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    await this.insertLines(id, input.entryDate, lines);
    if (post) await this.postEntry(id);
    return id;
  }

  async updateDraft(id: string, input: EntryInput) {
    const e = await this.getHeader(id);
    if (e.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se editan asientos en borrador', 'business_rule');
    const p = await this.periods.openPeriodFor(input.entryDate);
    const lines = await this.validateLines(input.lines, input.branchId ?? null);
    await this.db.q.update(journalEntry).set({ entryDate: input.entryDate, periodId: p.id, description: input.description, reference: input.reference ?? null,
      branchId: input.branchId ?? null, updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(), version: sql`${journalEntry.version} + 1` }).where(eq(journalEntry.id, id));
    await this.db.q.delete(journalLine).where(eq(journalLine.entryId, id));
    await this.insertLines(id, input.entryDate, lines);
    return this.get(id);
  }

  /** Discards a draft (kept as voided for the audit trail). */
  async discard(id: string) {
    const e = await this.getHeader(id);
    if (e.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Un asiento contabilizado no se descarta: revérselo', 'business_rule');
    await this.db.q.update(journalEntry).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: 'Borrador descartado' }).where(eq(journalEntry.id, id));
  }

  async postEntry(id: string) {
    const e = await this.getHeader(id);
    if (e.status !== 'draft') throw new DomainError('NOT_DRAFT', 'El asiento ya fue contabilizado', 'business_rule');
    const p = await this.periods.openPeriodFor(e.entryDate, { allowClosed: e.kind === 'closing' });
    const [t] = await this.db.q.select({ d: sql<string>`coalesce(sum(${journalLine.debit}), 0)`, c: sql<string>`coalesce(sum(${journalLine.credit}), 0)`, n: sql<number>`count(*)::int` })
      .from(journalLine).where(eq(journalLine.entryId, id));
    if (!t || t.n < 2) throw new DomainError('ENTRY_TOO_SHORT', 'El asiento necesita al menos dos líneas', 'validation');
    if (!dec(t.d).equals(t.c)) throw new DomainError('ENTRY_UNBALANCED', `El asiento no cuadra: debe ${dec(t.d).toFixed(2)} / haber ${dec(t.c).toFixed(2)}`, 'validation');
    const type = await this.numbering.typeForEntity(ACCOUNTING_ENTITIES.entry);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de asientos', 'business_rule');
    const number = (await this.numbering.next(type.id, { date: e.entryDate })).number;
    await this.db.q.update(journalEntry).set({ status: 'posted', number, periodId: p.id, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId }).where(eq(journalEntry.id, id));
    await this.events.publish(JournalEntryPosted, { aggregateId: id, payload: { entryId: id, number, entryDate: e.entryDate, kind: e.kind, total: dec(t.d).toString(), sourceEntity: e.sourceEntity, sourceId: e.sourceId } });
    return number;
  }

  /** Posts the inverse entry (debits <-> credits) and links both. */
  async reverse(id: string, date: string, reason: string, opts: { eventId?: string | null; eventType?: string | null; allowClosing?: boolean } = {}) {
    const e = await this.get(id);
    if (e.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se revierten asientos contabilizados', 'business_rule');
    if (e.reversedBy) throw new DomainError('ALREADY_REVERSED', 'El asiento ya fue revertido', 'business_rule');
    if (e.kind === 'closing' && !opts.allowClosing) throw new DomainError('CLOSING_ENTRY', 'El asiento de cierre se revierte reabriendo el ejercicio', 'business_rule');
    const revId = await this.create({
      entryDate: date < e.entryDate ? e.entryDate : date, description: `Reverso de ${e.number}: ${reason}`, reference: e.number, kind: 'reversal', currency: e.currency, exchangeRate: e.exchangeRate,
      branchId: e.branchId, partyId: e.partyId, reversalOf: e.id,
      source: e.sourceEntity && e.sourceId ? { entity: e.sourceEntity, id: e.sourceId, number: e.sourceNumber, eventId: opts.eventId ?? null, eventType: opts.eventType ?? null } : null,
      lines: e.lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit, description: l.description, partyId: l.partyId, costCenterId: l.costCenterId,
        amountCurrency: l.amountCurrency ? dec(l.amountCurrency).negated().toString() : null, role: l.role })),
    }, true);
    await this.db.q.update(journalEntry).set({ reversedBy: revId }).where(eq(journalEntry.id, id));
    return revId;
  }

  // ---------- queries ----------

  async list(q: { from?: string; to?: string; kind?: string; status?: string; search?: string; accountId?: string; sourceEntity?: string; sourceId?: string; limit?: number }) {
    const conds: SQL[] = [eq(journalEntry.companyId, this.db.companyId)];
    if (q.from) conds.push(gte(journalEntry.entryDate, q.from));
    if (q.to) conds.push(lte(journalEntry.entryDate, q.to));
    if (q.kind) conds.push(eq(journalEntry.kind, q.kind as EntryKind));
    conds.push(q.status ? eq(journalEntry.status, q.status as 'posted') : sql`${journalEntry.status} <> 'voided'`);
    if (q.sourceEntity) conds.push(eq(journalEntry.sourceEntity, q.sourceEntity));
    if (q.sourceId) conds.push(eq(journalEntry.sourceId, q.sourceId));
    if (q.search) {
      const like = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(journalEntry.number, like), ilike(journalEntry.description, like), ilike(journalEntry.sourceNumber, like))!);
    }
    if (q.accountId) conds.push(sql`exists (select 1 from accounting.journal_line l where l.entry_id = ${journalEntry.id} and l.account_id = ${q.accountId})`);
    return this.db.q.select({
      id: journalEntry.id, number: journalEntry.number, entryDate: journalEntry.entryDate, kind: journalEntry.kind, status: journalEntry.status, description: journalEntry.description,
      totalDebit: journalEntry.totalDebit, sourceEntity: journalEntry.sourceEntity, sourceId: journalEntry.sourceId, sourceNumber: journalEntry.sourceNumber,
      sourceEventType: journalEntry.sourceEventType, reversedBy: journalEntry.reversedBy, reversalOf: journalEntry.reversalOf,
    }).from(journalEntry).where(and(...conds)).orderBy(desc(journalEntry.entryDate), desc(journalEntry.createdAt)).limit(Math.min(q.limit ?? 300, 1000));
  }

  async get(id: string) {
    const e = await this.getHeader(id);
    const lines = await this.db.q.select({ l: journalLine, accountCode: account.code, accountName: account.name, costCenterCode: costCenter.code, partyName: coreTables.party.legalName })
      .from(journalLine).innerJoin(account, eq(account.id, journalLine.accountId)).leftJoin(costCenter, eq(costCenter.id, journalLine.costCenterId))
      .leftJoin(coreTables.party, eq(coreTables.party.id, journalLine.partyId)).where(eq(journalLine.entryId, id)).orderBy(asc(journalLine.lineNo));
    return { ...e, lines: lines.map((r) => ({ ...r.l, accountCode: r.accountCode, accountName: r.accountName, costCenterCode: r.costCenterCode, partyName: r.partyName })) };
  }

  async entriesFor(sourceEntity: string, sourceId: string) {
    return this.db.q.select({ id: journalEntry.id, number: journalEntry.number, entryDate: journalEntry.entryDate, description: journalEntry.description, status: journalEntry.status,
      totalDebit: journalEntry.totalDebit, sourceEventType: journalEntry.sourceEventType, kind: journalEntry.kind }).from(journalEntry)
      .where(and(eq(journalEntry.companyId, this.db.companyId), eq(journalEntry.sourceEntity, sourceEntity), eq(journalEntry.sourceId, sourceId), sql`${journalEntry.status} <> 'voided'`))
      .orderBy(asc(journalEntry.createdAt));
  }

  /** Posted auto entries of a source created by some event types and not yet reversed. */
  reversibleEntries(sourceEntity: string, sourceId: string, eventTypes: string[]) {
    return this.db.q.select({ id: journalEntry.id }).from(journalEntry).where(and(eq(journalEntry.companyId, this.db.companyId), eq(journalEntry.sourceEntity, sourceEntity),
      eq(journalEntry.sourceId, sourceId), eq(journalEntry.status, 'posted'), eq(journalEntry.kind, 'auto'), inArray(journalEntry.sourceEventType, eventTypes), isNull(journalEntry.reversedBy)));
  }

  async existsForEvent(eventId: string, ruleId: string) {
    const [x] = await this.db.q.select({ id: journalEntry.id }).from(journalEntry)
      .where(and(eq(journalEntry.companyId, this.db.companyId), eq(journalEntry.sourceEventId, eventId), eq(journalEntry.postingRuleId, ruleId), eq(journalEntry.kind, 'auto'))).limit(1);
    return Boolean(x);
  }

  private async getHeader(id: string) {
    const [e] = await this.db.q.select().from(journalEntry).where(and(eq(journalEntry.id, id), eq(journalEntry.companyId, this.db.companyId)));
    if (!e) throw notFound('Asiento', id);
    return e;
  }

  private async validateLines(lines: EntryLineInput[], branchId: string | null) {
    if (lines.length < 2) throw new DomainError('VALIDATION', 'El asiento necesita al menos dos líneas', 'validation', { issues: [{ path: 'lines', message: 'Mínimo dos líneas' }] });
    const accounts = await this.chart.accountsByIds([...new Set(lines.map((l) => l.accountId))]);
    const out = [];
    for (const [i, l] of lines.entries()) {
      const a = accounts.find((x) => x.id === l.accountId && x.companyId === this.db.companyId);
      if (!a) throw new DomainError('VALIDATION', 'Cuenta inexistente', 'validation', { issues: [{ path: `lines.${i}.accountId`, message: 'Cuenta inexistente' }] });
      if (!a.isPostable) throw new DomainError('ACCOUNT_NOT_POSTABLE', `La cuenta ${a.code} ${a.name} es de grupo: use una subcuenta`, 'business_rule', { issues: [{ path: `lines.${i}.accountId`, message: 'Cuenta de grupo' }] });
      if (!a.isActive) throw new DomainError('ACCOUNT_INACTIVE', `La cuenta ${a.code} ${a.name} está inactiva`, 'business_rule');
      const debit = dec(l.debit || 0);
      const credit = dec(l.credit || 0);
      if (debit.isNegative() || credit.isNegative() || (!debit.isZero() && !credit.isZero()) || (debit.isZero() && credit.isZero())) {
        throw new DomainError('VALIDATION', 'Cada línea lleva un valor al debe o al haber', 'validation', { issues: [{ path: `lines.${i}`, message: 'Debe o haber' }] });
      }
      let costCenterId = l.costCenterId ?? null;
      if (!costCenterId && (a.type === 'income' || a.type === 'expense')) costCenterId = await this.chart.costCenterOfBranch(l.branchId ?? branchId);
      if (a.requiresCostCenter && !costCenterId) throw new DomainError('COST_CENTER_REQUIRED', `La cuenta ${a.code} ${a.name} exige centro de costo`, 'validation', { issues: [{ path: `lines.${i}.costCenterId`, message: 'Obligatorio' }] });
      if (a.requiresParty && !l.partyId) throw new DomainError('PARTY_REQUIRED', `La cuenta ${a.code} ${a.name} exige tercero`, 'validation', { issues: [{ path: `lines.${i}.partyId`, message: 'Obligatorio' }] });
      out.push({ ...l, debit: debit.toString(), credit: credit.toString(), costCenterId });
    }
    return out;
  }

  private async insertLines(entryId: string, entryDate: string, lines: Array<EntryLineInput & { debit: string; credit: string; costCenterId: string | null }>) {
    await this.db.q.insert(journalLine).values(lines.map((l, i) => ({
      id: newId(), companyId: this.db.companyId, entryId, lineNo: i + 1, accountId: l.accountId, description: l.description ?? null, debit: l.debit, credit: l.credit,
      amountCurrency: l.amountCurrency ?? null, partyId: l.partyId ?? null, costCenterId: l.costCenterId, role: l.role ?? null, entryDate,
    })));
  }
}
