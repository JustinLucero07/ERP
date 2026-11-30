import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import { coreTables, DbService, EventBus, PartiesService, PermissionService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { SalesPortToken } from '@erp/sales/contracts';
import { PosSessionClosed } from '../contracts/index.js';
import { cashUp, settle } from '../domain/commission.js';
import { attribution, type Payment, posSale, session, terminal } from '../infrastructure/schema.js';
import { SellersService } from './sellers.service.js';

const fail = (path: string, message: string) => new DomainError('VALIDATION', message, 'validation', { issues: [{ path, message }] });

/** Point of sale: terminals, cash sessions (open → sell → count and close) and fast sales that invoice and collect in one step. */
@Injectable()
export class PosService {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly events: EventBus, private readonly parties: PartiesService,
    private readonly permissions: PermissionService, private readonly sellers: SellersService,
  ) {}

  listTerminals() { return this.db.q.select().from(terminal).where(eq(terminal.companyId, this.db.companyId)).orderBy(asc(terminal.code)); }
  async getTerminal(id: string) {
    const [t] = await this.db.q.select().from(terminal).where(and(eq(terminal.id, id), eq(terminal.companyId, this.db.companyId)));
    if (!t) throw notFound('Terminal', id);
    return t;
  }
  async saveTerminal(id: string | null, input: { code: string; name: string; branchId: string; warehouseId: string; cashAccountId: string; cardAccountId?: string | null;
    transferAccountId?: string | null; defaultCustomerId: string; isActive?: boolean }) {
    const c = await this.parties.get(input.defaultCustomerId);
    if (!c.roles.includes('customer')) throw fail('defaultCustomerId', 'El cliente por defecto debe ser cliente');
    const values = { code: input.code, name: input.name, branchId: input.branchId, warehouseId: input.warehouseId, cashAccountId: input.cashAccountId, cardAccountId: input.cardAccountId ?? null,
      transferAccountId: input.transferAccountId ?? null, defaultCustomerId: input.defaultCustomerId, isActive: input.isActive ?? true };
    try {
      if (id) {
        const rows = await this.db.q.update(terminal).set(values).where(and(eq(terminal.id, id), eq(terminal.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Terminal', id);
        return rows[0]!;
      }
      const [row] = await this.db.q.insert(terminal).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
      return row!;
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `Ya existe la terminal ${input.code}`, 'conflict');
      throw e;
    }
  }

  async listSessions(q: { terminalId?: string; status?: string }) {
    const conds = [eq(session.companyId, this.db.companyId)];
    if (q.terminalId) conds.push(eq(session.terminalId, q.terminalId));
    if (q.status) conds.push(eq(session.status, q.status as 'open'));
    const rows = await this.db.q.select({ s: session, terminalName: terminal.name, userName: coreTables.userAccount.fullName }).from(session).innerJoin(terminal, eq(terminal.id, session.terminalId))
      .innerJoin(coreTables.userAccount, eq(coreTables.userAccount.id, session.userId)).where(and(...conds)).orderBy(desc(session.openedAt)).limit(200);
    return rows.map((r) => ({ ...r.s, terminalName: r.terminalName, userName: r.userName }));
  }
  /** Session with its sales and running totals (the X report while open, the Z report once closed). */
  async getSession(id: string) {
    const [s] = (await this.listSessions({})).filter((x) => x.id === id);
    if (!s) throw notFound('Turno de caja', id);
    const sales = await this.db.q.select({ p: posSale, customerName: coreTables.party.legalName }).from(posSale).innerJoin(coreTables.party, eq(coreTables.party.id, posSale.customerId))
      .where(eq(posSale.sessionId, id)).orderBy(asc(posSale.createdAt));
    const byMethod: Record<string, ReturnType<typeof dec>> = {};
    let change = dec(0);
    for (const x of sales) {
      change = change.plus(x.p.changeAmount);
      for (const p of x.p.payments) byMethod[p.method] = (byMethod[p.method] ?? dec(0)).plus(p.amount);
    }
    if (byMethod.cash) byMethod.cash = byMethod.cash.minus(change);
    const totals = { sales: sales.length, total: sales.reduce((a, x) => a.plus(x.p.total), dec(0)).toFixed(2),
      byMethod: Object.fromEntries(Object.entries(byMethod).map(([k, v]) => [k, v.toFixed(2)])), change: change.toFixed(2) };
    const expected = cashUp(s.openingAmount, [totals.byMethod.cash ?? '0'], s.countedAmount ?? '0').expected;
    return { ...s, sales: sales.map((x) => ({ ...x.p, customerName: x.customerName })), live: totals, expectedCashNow: expected };
  }
  async currentSession(terminalId?: string) {
    const conds = [eq(session.companyId, this.db.companyId), eq(session.status, 'open'), eq(session.userId, this.db.ctx.userId!)];
    if (terminalId) conds.push(eq(session.terminalId, terminalId));
    const [s] = await this.db.q.select({ id: session.id }).from(session).where(and(...conds)).limit(1);
    return s ? this.getSession(s.id) : null;
  }

  async openSession(input: { terminalId: string; openingAmount: string }) {
    const t = await this.getTerminal(input.terminalId);
    if (!t.isActive) throw new DomainError('TERMINAL_INACTIVE', 'La terminal está inactiva', 'business_rule');
    const [open] = await this.db.q.select({ id: session.id, userId: session.userId }).from(session).where(and(eq(session.terminalId, t.id), eq(session.status, 'open')));
    if (open) throw new DomainError('SESSION_OPEN', 'La terminal ya tiene un turno abierto: ciérrelo primero', 'conflict', { sessionId: open.id });
    const id = newId();
    await this.db.q.insert(session).values({ id, companyId: this.db.companyId, terminalId: t.id, userId: this.db.ctx.userId!, openingAmount: input.openingAmount });
    return this.getSession(id);
  }

  async closeSession(id: string, input: { countedAmount: string; notes?: string | null }) {
    const s = await this.getSession(id);
    if (s.status !== 'open') throw new DomainError('SESSION_CLOSED', 'El turno ya está cerrado', 'business_rule');
    if (s.userId !== this.db.ctx.userId && !(await this.permissions.can('distribution.pos.manage'))) throw new DomainError('NOT_YOUR_SESSION', 'Solo quien abrió el turno o un supervisor puede cerrarlo', 'forbidden');
    const c = cashUp(s.openingAmount, [s.live.byMethod.cash ?? '0'], input.countedAmount);
    await this.db.q.update(session).set({ status: 'closed', closedAt: new Date().toISOString(), countedAmount: input.countedAmount, expectedCash: c.expected, difference: c.difference,
      totals: s.live, notes: input.notes ?? null }).where(eq(session.id, id));
    await this.events.publish(PosSessionClosed, { aggregateId: id, payload: { sessionId: id, terminalId: s.terminalId, expectedCash: c.expected, counted: dec(input.countedAmount).toFixed(2), difference: c.difference } });
    return this.getSession(id);
  }

  /**
   * One step at the counter: invoice (stock, receivable, accounting and electronic document by the existing modules) and payment
   * into the drawer's cash box or the terminal's bank accounts. Everything runs in the request's transaction: if the payment does
   * not cover the total, nothing is issued.
   */
  async sell(input: { sessionId: string; customerId?: string | null; sellerId?: string | null; lines: Array<{ productId: string; qty: string; unitPrice?: string | null }>; payments: Payment[] }) {
    const s = await this.getSession(input.sessionId);
    if (s.status !== 'open') throw new DomainError('SESSION_CLOSED', 'El turno está cerrado', 'business_rule');
    if (s.userId !== this.db.ctx.userId) throw new DomainError('NOT_YOUR_SESSION', 'Venda desde su propio turno de caja', 'forbidden');
    if (!input.lines.length) throw fail('lines', 'Agregue productos');
    const t = await this.getTerminal(s.terminalId);
    for (const p of input.payments) {
      if (p.method === 'card' && !t.cardAccountId) throw fail('payments', 'La terminal no tiene cuenta para pagos con tarjeta');
      if (p.method === 'transfer' && !t.transferAccountId) throw fail('payments', 'La terminal no tiene cuenta para transferencias');
    }
    const customerId = input.customerId ?? t.defaultCustomerId;
    const sales = await this.ports.resolve(SalesPortToken);
    const main = [...input.payments].sort((a, b) => Number(b.amount) - Number(a.amount))[0]?.method ?? 'cash';
    const inv = await sales.createInvoice({ customerId, branchId: t.branchId, warehouseId: t.warehouseId, docDate: await this.sellers.today(), paymentMethod: main === 'other' ? 'other' : main,
      issue: true, notes: `POS ${t.code}`, lines: input.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice ?? null })) });
    const st = settle(inv.total, input.payments);
    if ('error' in st) throw fail('payments', st.error!);
    const account = { cash: t.cashAccountId, card: t.cardAccountId, transfer: t.transferAccountId, other: t.cashAccountId } as const;
    for (const [method, amount] of Object.entries(st.byMethod) as Array<[keyof typeof account, string]>) {
      await sales.collect({ customerId, docDate: await this.sellers.today(), method, amount, bankAccountId: account[method], notes: `POS ${t.code}`,
        reference: input.payments.find((p) => p.method === method)?.reference ?? null, allocations: [{ invoiceId: inv.id, amount }] });
    }
    const sellerId = input.sellerId ?? (await this.sellers.mySeller())?.id ?? null;
    const id = newId();
    await this.db.q.insert(posSale).values({ id, companyId: this.db.companyId, sessionId: s.id, invoiceId: inv.id, invoiceNumber: inv.number, customerId, sellerId, total: inv.total,
      payments: input.payments, changeAmount: st.change, createdBy: this.db.ctx.userId });
    if (sellerId) await this.db.q.insert(attribution).values({ invoiceId: inv.id, companyId: this.db.companyId, sellerId, source: 'pos' }).onConflictDoNothing();
    return { id, invoiceId: inv.id, invoiceNumber: inv.number, subtotal: inv.subtotal, taxTotal: inv.taxTotal, total: inv.total, change: st.change };
  }

}
