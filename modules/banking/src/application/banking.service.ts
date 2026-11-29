import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PortRegistryService } from '@erp/core';
import { AccountingPortToken } from '@erp/accounting/contracts';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { BANKING_ENTITIES, BankMovementPosted, BankMovementVoided, BankTransferPosted, BankTransferVoided } from '../contracts/index.js';
import { bankAccount, bankMovement, type MovementKind } from '../infrastructure/schema.js';

export interface BankAccountInput {
  kind: 'bank' | 'cash'; code: string; name: string; bankName?: string | null; accountNumber?: string | null; accountType?: 'checking' | 'savings' | null;
  currency?: string; branchId?: string | null; nextCheckNumber?: number | null; isActive?: boolean;
  /** ledger account (accounting); required to post anything from/to this account */
  glAccountId: string;
  openingBalance?: string | null; openingDate?: string | null;
}

export interface MovementInput {
  bankAccountId: string; date: string; kind: Exclude<MovementKind, 'opening' | 'transfer_in' | 'transfer_out' | 'collection' | 'payment'>;
  /** always positive; the kind decides the direction */
  amount: string; description: string; reference?: string | null; checkNumber?: string | null; partyId?: string | null; counterpartAccountId: string;
  /** only for kind `other` */
  direction?: 'in' | 'out';
}

const INFLOW: MovementKind[] = ['deposit', 'interest'];

/** Bank accounts, cash boxes and their movements. Payments and collections land here automatically. */
@Injectable()
export class BankingService implements OnModuleInit {
  constructor(private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly events: EventBus,
    private readonly entities: EntityRegistry) {}

  onModuleInit(): void {
    this.entities.register({
      entity: BANKING_ENTITIES.movement, moduleCode: 'banking', label: 'Movimiento bancario', readPermission: 'banking.account.read', writePermission: 'banking.movement.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'movementDate', label: 'Fecha', type: 'date' }, { key: 'amount', label: 'Monto', type: 'money' }],
      load: async (id) => this.getMovement(id).catch(() => null), title: (r) => `Movimiento ${String(r.number ?? '')}`, link: (id) => `/banking/movements?id=${id}`,
    });
  }

  private accounting() { return this.ports.resolve(AccountingPortToken); }

  // ---------- setup ----------
  async seed() {
    if (!(await this.numbering.typeForEntity(BANKING_ENTITIES.movement))) {
      const t = await this.numbering.createType({ entity: BANKING_ENTITIES.movement, code: 'BAN-MOV', name: 'Movimiento bancario' });
      await this.numbering.createSeries(t.id, { code: 'GEN', pattern: 'MB-{seq:6}', isDefault: true, gapless: true });
    }
  }

  // ---------- accounts ----------

  async listAccounts() {
    const rows = await this.db.q.select().from(bankAccount).where(eq(bankAccount.companyId, this.db.companyId)).orderBy(asc(bankAccount.kind), asc(bankAccount.code));
    const balances = await this.db.q.select({ id: bankMovement.bankAccountId, balance: sql<string>`sum(${bankMovement.amount})`,
      unreconciled: sql<number>`count(*) filter (where ${bankMovement.statementLineId} is null)::int` })
      .from(bankMovement).where(and(eq(bankMovement.companyId, this.db.companyId), eq(bankMovement.status, 'posted'))).groupBy(bankMovement.bankAccountId);
    const acc = await this.accounting();
    return Promise.all(rows.map(async (r) => {
      const glAccountId = await acc.getMapping('cash', 'bank_account', r.id);
      const gl = glAccountId ? await acc.getAccount(glAccountId) : null;
      const b = balances.find((x) => x.id === r.id);
      return { ...r, balance: dec(b?.balance ?? 0).toFixed(2), unreconciled: b?.unreconciled ?? 0, glAccountId, glAccount: gl ? `${gl.code} ${gl.name}` : null };
    }));
  }

  async getAccount(id: string) {
    const [a] = await this.db.q.select().from(bankAccount).where(and(eq(bankAccount.id, id), eq(bankAccount.companyId, this.db.companyId)));
    if (!a) throw notFound('Cuenta bancaria', id);
    return a;
  }

  async saveAccount(id: string | null, input: BankAccountInput) {
    const acc = await this.accounting();
    const gl = await acc.getAccount(input.glAccountId);
    if (!gl || !gl.isPostable || !gl.isActive || gl.type !== 'asset') {
      throw new DomainError('VALIDATION', 'Elija una cuenta contable de activo, de detalle y activa (caja o bancos)', 'validation', { issues: [{ path: 'glAccountId', message: 'Cuenta inválida' }] });
    }
    const [c] = await this.db.q.select({ cur: coreTables.company.baseCurrency }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    const values = {
      kind: input.kind, code: input.code, name: input.name, bankName: input.kind === 'bank' ? input.bankName ?? null : null, accountNumber: input.accountNumber ?? null,
      accountType: input.kind === 'bank' ? input.accountType ?? null : null, currency: input.currency ?? c!.cur, branchId: input.branchId ?? null,
      nextCheckNumber: input.nextCheckNumber ?? null, isActive: input.isActive ?? true, updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(),
    };
    const [dup] = await this.db.q.select({ id: bankAccount.id }).from(bankAccount).where(and(eq(bankAccount.companyId, this.db.companyId), eq(bankAccount.code, input.code)));
    if (dup && dup.id !== id) throw new DomainError('DUPLICATE', `Ya existe una cuenta con el código ${input.code}`, 'conflict', { issues: [{ path: 'code', message: 'Código repetido' }] });
    const accountId = id ?? newId();
    if (id) {
      await this.getAccount(id);
      await this.db.q.update(bankAccount).set({ ...values, version: sql`${bankAccount.version} + 1` }).where(eq(bankAccount.id, id));
    } else {
      await this.db.q.insert(bankAccount).values({ id: accountId, companyId: this.db.companyId, ...values, createdBy: this.db.ctx.userId });
    }
    await acc.setMapping('cash', 'bank_account', accountId, input.glAccountId);
    if (!id && input.openingBalance && !dec(input.openingBalance).isZero()) {
      const counterpart = await acc.getMapping('opening_balance', 'default', '');
      if (!counterpart) throw new DomainError('ACCOUNT_MAPPING_MISSING', 'Configure la cuenta de saldos iniciales en la matriz contable', 'business_rule');
      await this.post({ bankAccountId: accountId, date: input.openingDate ?? (await this.today()), kind: 'opening', amount: dec(input.openingBalance).toString(),
        description: `Saldo inicial ${input.name}`, counterpartAccountId: counterpart });
    }
    return (await this.listAccounts()).find((a) => a.id === accountId)!;
  }

  private async activeAccount(id: string) {
    const a = await this.getAccount(id);
    if (!a.isActive) throw new DomainError('BANK_ACCOUNT_INACTIVE', `La cuenta ${a.name} está inactiva`, 'business_rule');
    return a;
  }

  // ---------- movements ----------

  async listMovements(q: { bankAccountId?: string; from?: string; to?: string; status?: string; unreconciled?: boolean; limit?: number }) {
    const conds: SQL[] = [eq(bankMovement.companyId, this.db.companyId)];
    if (q.bankAccountId) conds.push(eq(bankMovement.bankAccountId, q.bankAccountId));
    if (q.from) conds.push(gte(bankMovement.movementDate, q.from));
    if (q.to) conds.push(lte(bankMovement.movementDate, q.to));
    if (q.status) conds.push(eq(bankMovement.status, q.status as 'posted'));
    if (q.unreconciled) conds.push(and(eq(bankMovement.status, 'posted'), isNull(bankMovement.statementLineId))!);
    return this.db.q.select({ m: bankMovement, accountName: bankAccount.name, partyName: coreTables.party.legalName }).from(bankMovement)
      .innerJoin(bankAccount, eq(bankAccount.id, bankMovement.bankAccountId)).leftJoin(coreTables.party, eq(coreTables.party.id, bankMovement.partyId))
      .where(and(...conds)).orderBy(desc(bankMovement.movementDate), desc(bankMovement.createdAt)).limit(Math.min(q.limit ?? 500, 2000))
      .then((rows) => rows.map((r) => ({ ...r.m, accountName: r.accountName, partyName: r.partyName })));
  }

  async getMovement(id: string) {
    const [m] = await this.db.q.select().from(bankMovement).where(and(eq(bankMovement.id, id), eq(bankMovement.companyId, this.db.companyId)));
    if (!m) throw notFound('Movimiento bancario', id);
    return m;
  }

  /** Own movement: recorded and accounted (banking.movement.posted → accounting) in the same transaction. */
  async create(input: MovementInput) {
    const amount = dec(input.amount);
    if (amount.lte(0)) throw new DomainError('VALIDATION', 'El monto debe ser positivo', 'validation', { issues: [{ path: 'amount', message: 'Mayor que cero' }] });
    const inflow = input.kind === 'other' ? input.direction === 'in' : INFLOW.includes(input.kind);
    const signed = inflow ? amount : amount.negated();
    const gl = await (await this.accounting()).getAccount(input.counterpartAccountId);
    if (!gl || !gl.isPostable || !gl.isActive) throw new DomainError('VALIDATION', 'Elija una cuenta contable de detalle y activa como contrapartida', 'validation', { issues: [{ path: 'counterpartAccountId', message: 'Cuenta inválida' }] });
    let checkNumber = input.checkNumber ?? null;
    if (input.kind === 'check' && !checkNumber) {
      const a = await this.activeAccount(input.bankAccountId);
      if (a.nextCheckNumber) {
        checkNumber = String(a.nextCheckNumber).padStart(6, '0');
        await this.db.q.update(bankAccount).set({ nextCheckNumber: a.nextCheckNumber + 1 }).where(eq(bankAccount.id, a.id));
      }
    }
    return this.post({ ...input, amount: signed.toString(), checkNumber });
  }

  /** Inserts a posted movement and publishes it for accounting (own movements only). */
  private async post(input: { bankAccountId: string; date: string; kind: MovementKind; amount: string; description: string; reference?: string | null; checkNumber?: string | null;
    partyId?: string | null; counterpartAccountId: string }) {
    const a = await this.activeAccount(input.bankAccountId);
    const id = newId();
    const number = await this.nextNumber(input.date);
    await this.db.q.insert(bankMovement).values({
      id, companyId: this.db.companyId, bankAccountId: a.id, number, movementDate: input.date, kind: input.kind, amount: input.amount, description: input.description,
      reference: input.reference ?? null, checkNumber: input.checkNumber ?? null, partyId: input.partyId ?? null, counterpartAccountId: input.counterpartAccountId,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    await this.events.publish(BankMovementPosted, { aggregateId: id, payload: {
      movementId: id, number, date: input.date, currency: a.currency, bankAccountId: a.id, kind: input.kind, amount: input.amount, counterpartAccountId: input.counterpartAccountId,
      description: input.description, partyId: input.partyId ?? null, branchId: a.branchId,
    } });
    return this.getMovement(id);
  }

  async transfer(input: { fromBankAccountId: string; toBankAccountId: string; date: string; amount: string; description?: string | null; reference?: string | null }) {
    if (input.fromBankAccountId === input.toBankAccountId) throw new DomainError('VALIDATION', 'Elija cuentas distintas', 'validation');
    const from = await this.activeAccount(input.fromBankAccountId);
    const to = await this.activeAccount(input.toBankAccountId);
    if (from.currency !== to.currency) throw new DomainError('CURRENCY_MISMATCH', 'Las transferencias entre monedas distintas no están soportadas', 'business_rule');
    const amount = dec(input.amount);
    if (amount.lte(0)) throw new DomainError('VALIDATION', 'El monto debe ser positivo', 'validation');
    const transferId = newId();
    const description = input.description || `Transferencia de ${from.name} a ${to.name}`;
    const numbers: string[] = [];
    for (const [acc, signed, kind] of [[from, amount.negated(), 'transfer_out'], [to, amount, 'transfer_in']] as const) {
      const number = await this.nextNumber(input.date);
      numbers.push(number);
      await this.db.q.insert(bankMovement).values({ id: newId(), companyId: this.db.companyId, bankAccountId: acc.id, number, movementDate: input.date, kind, amount: signed.toString(),
        description, reference: input.reference ?? null, transferId, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    }
    await this.events.publish(BankTransferPosted, { aggregateId: transferId, payload: { transferId, number: numbers[0]!, date: input.date, currency: from.currency,
      fromBankAccountId: from.id, toBankAccountId: to.id, amount: amount.toString(), description } });
    return this.db.q.select().from(bankMovement).where(eq(bankMovement.transferId, transferId));
  }

  async void(id: string, reason: string) {
    const m = await this.getMovement(id);
    if (m.status !== 'posted') throw new DomainError('NOT_POSTED', 'El movimiento ya está anulado', 'business_rule');
    if (m.sourceEntity) throw new DomainError('LINKED_MOVEMENT', 'Este movimiento viene de un pago o cobro: anule el documento de origen', 'business_rule');
    const group = m.transferId ? await this.db.q.select().from(bankMovement).where(eq(bankMovement.transferId, m.transferId)) : [m];
    if (group.some((g) => g.statementLineId)) throw new DomainError('RECONCILED', 'El movimiento ya está conciliado con un extracto: deshaga la conciliación primero', 'business_rule');
    for (const g of group) {
      await this.db.q.update(bankMovement).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(bankMovement.id, g.id));
    }
    if (m.transferId) await this.events.publish(BankTransferVoided, { aggregateId: m.transferId, payload: { transferId: m.transferId, reason } });
    else await this.events.publish(BankMovementVoided, { aggregateId: m.id, payload: { movementId: m.id, number: m.number, reason } });
    return this.getMovement(id);
  }

  // ---------- payments and collections (sync subscribers) ----------

  /** A supplier payment / customer collection paid through one of our accounts: record it in that account's book. */
  async fromDocument(input: { sourceEntity: string; sourceId: string; bankAccountId: string; date: string; amount: string; currency: string; kind: 'payment' | 'collection';
    description: string; reference?: string | null; partyId?: string | null }) {
    const a = await this.activeAccount(input.bankAccountId);
    if (a.currency !== input.currency) throw new DomainError('CURRENCY_MISMATCH', `La cuenta ${a.name} es en ${a.currency} y el documento en ${input.currency}`, 'business_rule');
    await this.db.q.insert(bankMovement).values({
      id: newId(), companyId: this.db.companyId, bankAccountId: a.id, number: await this.nextNumber(input.date), movementDate: input.date, kind: input.kind,
      amount: input.kind === 'payment' ? dec(input.amount).negated().toString() : dec(input.amount).toString(), description: input.description, reference: input.reference ?? null,
      partyId: input.partyId ?? null, sourceEntity: input.sourceEntity, sourceId: input.sourceId, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
  }

  async voidFromDocument(sourceEntity: string, sourceId: string, reason: string) {
    const rows = await this.db.q.select().from(bankMovement)
      .where(and(eq(bankMovement.companyId, this.db.companyId), eq(bankMovement.sourceEntity, sourceEntity), eq(bankMovement.sourceId, sourceId), eq(bankMovement.status, 'posted')));
    for (const m of rows) {
      if (m.statementLineId) throw new DomainError('RECONCILED', `El movimiento ${m.number} ya está conciliado con el extracto bancario: deshaga la conciliación antes de anular`, 'business_rule');
      await this.db.q.update(bankMovement).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(bankMovement.id, m.id));
    }
  }

  private async nextNumber(date: string) {
    const type = await this.numbering.typeForEntity(BANKING_ENTITIES.movement);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de movimientos bancarios', 'business_rule');
    return (await this.numbering.next(type.id, { date })).number;
  }

  async today() {
    const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    return todayIn(c?.tz ?? 'America/Guayaquil');
  }
}
