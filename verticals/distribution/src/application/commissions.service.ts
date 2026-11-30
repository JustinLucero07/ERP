import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, gte, type SQL } from 'drizzle-orm';
import { PostingRequested, ReversalRequested } from '@erp/accounting/contracts';
import { DbService, EventBus, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { SalesPortToken } from '@erp/sales/contracts';
import { CommissionsApproved, DISTRIBUTION_ENTITIES } from '../contracts/index.js';
import { commissionFor } from '../domain/commission.js';
import { attribution, commissionLine, commissionPlan, commissionRun, posSale, route, routeCustomer, seller, visit } from '../infrastructure/schema.js';
import { SellersService } from './sellers.service.js';

/** Seller attribution, commission settlements per period (approved → accounting entry) and the sellers report. */
@Injectable()
export class CommissionsService {
  constructor(private readonly db: DbService, private readonly ports: PortRegistryService, private readonly events: EventBus, private readonly sellers: SellersService) {}

  /**
   * Who sold each invoice: explicit attribution (POS, route van sale), else the seller whose route has the customer,
   * else the seller linked to the user who issued the invoice.
   */
  private async attribute(invoices: Array<{ id: string; customerId: string; createdBy: string | null }>) {
    const explicit = invoices.length ? await this.db.q.select().from(attribution).where(inArray(attribution.invoiceId, invoices.map((i) => i.id))) : [];
    const byCustomer = await this.db.q.select({ customerId: routeCustomer.customerId, sellerId: route.sellerId }).from(routeCustomer).innerJoin(route, eq(route.id, routeCustomer.routeId))
      .where(and(eq(route.companyId, this.db.companyId), eq(route.isActive, true))).orderBy(asc(route.code));
    const byUser = await this.db.q.select({ userId: seller.userId, id: seller.id }).from(seller).where(eq(seller.companyId, this.db.companyId));
    const out = new Map<string, string>();
    for (const i of invoices) {
      const s = explicit.find((e) => e.invoiceId === i.id)?.sellerId ?? byCustomer.find((c) => c.customerId === i.customerId)?.sellerId
        ?? byUser.find((u) => u.userId && u.userId === i.createdBy)?.id;
      if (s) out.set(i.id, s);
    }
    return out;
  }

  async listRuns() { return this.db.q.select().from(commissionRun).where(eq(commissionRun.companyId, this.db.companyId)).orderBy(desc(commissionRun.periodTo), desc(commissionRun.createdAt)); }
  async getRun(id: string) {
    const [r] = await this.db.q.select().from(commissionRun).where(and(eq(commissionRun.id, id), eq(commissionRun.companyId, this.db.companyId)));
    if (!r) throw notFound('Liquidación de comisiones', id);
    const lines = await this.db.q.select().from(commissionLine).where(eq(commissionLine.runId, id));
    const sellers = await this.sellers.listSellers();
    return { ...r, lines: lines.map((l) => ({ ...l, sellerName: sellers.find((s) => s.id === l.sellerId)?.name ?? '—' })) };
  }

  /** Draft settlement of a period: commissions per seller according to their plan. Recalculating replaces the draft. */
  async calculate(from: string, to: string) {
    if (to < from) throw new DomainError('VALIDATION', 'El período termina antes de empezar', 'validation');
    const overlap = (await this.listRuns()).find((r) => r.status === 'approved' && r.periodFrom <= to && from <= r.periodTo);
    if (overlap) throw new DomainError('PERIOD_SETTLED', `El período se cruza con la liquidación aprobada del ${overlap.periodFrom} al ${overlap.periodTo}`, 'conflict');
    const invoices = (await (await this.ports.resolve(SalesPortToken)).invoices({ from, to })).filter((i) => i.status === 'posted');
    const who = await this.attribute(invoices);
    const productIds = [...new Set(invoices.flatMap((i) => i.lines.map((l) => l.productId)).filter((x): x is string => !!x))];
    const products = productIds.length ? await (await this.ports.resolve(InventoryPortToken)).getProducts(productIds) : [];
    const categoryOf = (pid: string | null) => products.find((p) => p.id === pid)?.categoryId ?? null;
    const plans = await this.db.q.select().from(commissionPlan).where(eq(commissionPlan.companyId, this.db.companyId));
    const sellers = (await this.sellers.listSellers()).filter((s) => s.commissionPlanId);
    for (const d of (await this.listRuns()).filter((r) => r.status === 'draft' && r.periodFrom === from && r.periodTo === to)) {
      await this.db.q.delete(commissionLine).where(eq(commissionLine.runId, d.id));
      await this.db.q.update(commissionRun).set({ status: 'voided', voidReason: 'Recalculada' }).where(eq(commissionRun.id, d.id));
    }
    const runId = newId();
    let total = dec(0);
    const lines = [];
    for (const s of sellers) {
      const plan = plans.find((p) => p.id === s.commissionPlanId);
      if (!plan || !plan.isActive) continue;
      const mine = invoices.filter((i) => who.get(i.id) === s.id).map((i) => ({ ...i, sellerId: s.id }));
      const c = commissionFor({ basis: plan.basis, defaultRate: plan.defaultRate, rules: plan.rules }, mine, categoryOf);
      if (dec(c.base).isZero()) continue;
      total = total.plus(c.commission);
      lines.push({ id: newId(), companyId: this.db.companyId, runId, sellerId: s.id, basis: plan.basis, baseAmount: c.base, commission: c.commission, detail: c.detail });
    }
    await this.db.q.insert(commissionRun).values({ id: runId, companyId: this.db.companyId, periodFrom: from, periodTo: to, total: total.toFixed(2), createdBy: this.db.ctx.userId });
    if (lines.length) await this.db.q.insert(commissionLine).values(lines);
    return this.getRun(runId);
  }

  async approve(id: string) {
    const r = await this.getRun(id);
    if (r.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La liquidación no está en borrador', 'business_rule');
    if (r.createdBy && r.createdBy === this.db.ctx.userId && r.lines.length) {
      // segregation of duties, as in payroll: whoever calculates does not approve
      throw new DomainError('SAME_USER', 'Otro usuario debe aprobar la liquidación que usted calculó', 'forbidden');
    }
    await this.db.q.update(commissionRun).set({ status: 'approved', approvedAt: new Date().toISOString(), approvedBy: this.db.ctx.userId }).where(eq(commissionRun.id, id));
    const number = `COM ${r.periodFrom} / ${r.periodTo}`;
    if (dec(r.total).gt(0)) {
      await this.events.publish(PostingRequested, { aggregateId: id, payload: { eventType: 'distribution.commission.approved', date: r.periodTo, sourceEntity: DISTRIBUTION_ENTITIES.commissionRun,
        sourceId: id, sourceNumber: number, header: { number, total: dec(r.total).toFixed(2) }, collections: {} } });
    }
    await this.events.publish(CommissionsApproved, { aggregateId: id, payload: { runId: id, periodFrom: r.periodFrom, periodTo: r.periodTo, total: dec(r.total).toFixed(2) } });
    return this.getRun(id);
  }

  async voidRun(id: string, reason: string) {
    const r = await this.getRun(id);
    if (r.status === 'voided') throw new DomainError('ALREADY_VOIDED', 'La liquidación ya está anulada', 'business_rule');
    await this.db.q.update(commissionRun).set({ status: 'voided', voidReason: reason }).where(eq(commissionRun.id, id));
    if (r.status === 'approved' && dec(r.total).gt(0)) {
      await this.events.publish(ReversalRequested, { aggregateId: id, payload: { sourceEntity: DISTRIBUTION_ENTITIES.commissionRun, sourceId: id, eventTypes: ['distribution.commission.approved'], reason } });
    }
    return this.getRun(id);
  }

  /** Per seller in a period: invoices and amount sold (by attribution), POS tickets, visits and effectiveness. */
  async sellersReport(from: string, to: string) {
    const invoices = (await (await this.ports.resolve(SalesPortToken)).invoices({ from, to })).filter((i) => i.status === 'posted');
    const who = await this.attribute(invoices);
    const visits = await this.db.q.select().from(visit).where(and(eq(visit.companyId, this.db.companyId), gte(visit.visitDate, from), lte(visit.visitDate, to)));
    const tickets = await this.db.q.select({ sellerId: posSale.sellerId }).from(posSale).where(and(eq(posSale.companyId, this.db.companyId),
      gte(posSale.createdAt, `${from}T00:00:00Z`), lte(posSale.createdAt, `${to}T23:59:59Z`)) as SQL);
    return (await this.sellers.listSellers()).map((s) => {
      const mine = invoices.filter((i) => who.get(i.id) === s.id);
      const v = visits.filter((x) => x.sellerId === s.id);
      return { sellerId: s.id, name: s.name, invoices: mine.length, sold: mine.reduce((a, i) => a.plus(i.subtotal).minus(dec(i.creditedAmount).times(i.subtotal).dividedBy(i.total)), dec(0)).toFixed(2),
        collectedOnRoute: v.reduce((a, x) => a.plus(x.collected ?? 0), dec(0)).toFixed(2), posTickets: tickets.filter((t) => t.sellerId === s.id).length, visits: v.length,
        effectiveness: v.length ? Math.round((v.filter((x) => x.status === 'sold').length / v.length) * 1000) / 10 : null };
    }).filter((r) => r.invoices || r.visits || r.posTickets);
  }
}
