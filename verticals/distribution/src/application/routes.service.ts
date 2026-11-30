import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EventBus, PartiesService, PermissionService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { SalesPortToken } from '@erp/sales/contracts';
import { RouteVisitRecorded } from '../contracts/index.js';
import { visitsOn } from '../domain/commission.js';
import { attribution, route, routeCustomer, visit, type VisitStatus } from '../infrastructure/schema.js';
import { SellersService } from './sellers.service.js';

const fail = (path: string, message: string) => new DomainError('VALIDATION', message, 'validation', { issues: [{ path, message }] });

/** Sales routes: customers in visiting order, the seller's day plan, visits with van sales and collections (mobile-ready). */
@Injectable()
export class RoutesService {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly events: EventBus, private readonly parties: PartiesService,
    private readonly permissions: PermissionService, private readonly sellers: SellersService,
  ) {}

  async listRoutes() {
    const rows = await this.db.q.select().from(route).where(eq(route.companyId, this.db.companyId)).orderBy(asc(route.code));
    const stops = rows.length ? await this.db.q.select({ c: routeCustomer, name: coreTables.party.legalName }).from(routeCustomer)
      .innerJoin(coreTables.party, eq(coreTables.party.id, routeCustomer.customerId)).where(inArray(routeCustomer.routeId, rows.map((r) => r.id))).orderBy(asc(routeCustomer.seq)) : [];
    const sellers = await this.sellers.listSellers();
    return rows.map((r) => ({ ...r, sellerName: sellers.find((s) => s.id === r.sellerId)?.name ?? '—',
      customers: stops.filter((x) => x.c.routeId === r.id).map((x) => ({ customerId: x.c.customerId, name: x.name, seq: x.c.seq, notes: x.c.notes })) }));
  }
  async getRoute(id: string) {
    const r = (await this.listRoutes()).find((x) => x.id === id);
    if (!r) throw notFound('Ruta', id);
    return r;
  }
  async saveRoute(id: string | null, input: { code: string; name: string; sellerId: string; weekdays: number[]; warehouseId?: string | null; isActive?: boolean;
    customers: Array<{ customerId: string; notes?: string | null }> }) {
    await this.sellers.getSeller(input.sellerId);
    const ids = input.customers.map((c) => c.customerId);
    if (new Set(ids).size !== ids.length) throw fail('customers', 'Hay clientes repetidos en la ruta');
    for (const [i, c] of input.customers.entries()) {
      const p = await this.parties.get(c.customerId);
      if (!p.roles.includes('customer')) throw fail(`customers.${i}`, `${p.legalName} no es cliente`);
    }
    const values = { code: input.code, name: input.name, sellerId: input.sellerId, weekdays: [...new Set(input.weekdays)].sort(), warehouseId: input.warehouseId ?? null, isActive: input.isActive ?? true };
    let rid = id;
    try {
      if (id) {
        const rows = await this.db.q.update(route).set(values).where(and(eq(route.id, id), eq(route.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Ruta', id);
        await this.db.q.delete(routeCustomer).where(eq(routeCustomer.routeId, id));
      } else {
        rid = newId();
        await this.db.q.insert(route).values({ id: rid, companyId: this.db.companyId, ...values });
      }
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `Ya existe la ruta ${input.code}`, 'conflict');
      throw e;
    }
    if (input.customers.length) {
      await this.db.q.insert(routeCustomer).values(input.customers.map((c, i) => ({ companyId: this.db.companyId, routeId: rid!, customerId: c.customerId, seq: i + 1, notes: c.notes ?? null })));
    }
    return this.getRoute(rid!);
  }

  /** The seller's plan for a day: the routes of that weekday, customers in order, what was done and what each one owes. */
  async dayPlan(date: string, sellerId?: string) {
    const me = sellerId ? await this.sellers.getSeller(sellerId) : await this.sellers.mySeller();
    if (!me) throw new DomainError('NOT_A_SELLER', 'Su usuario no está vinculado a un vendedor', 'business_rule');
    const routes = (await this.listRoutes()).filter((r) => r.sellerId === me.id && r.isActive && visitsOn(r.weekdays, date));
    const customerIds = [...new Set(routes.flatMap((r) => r.customers.map((c) => c.customerId)))];
    const visits = customerIds.length ? await this.db.q.select().from(visit).where(and(eq(visit.companyId, this.db.companyId), eq(visit.visitDate, date), eq(visit.sellerId, me.id))) : [];
    const open = customerIds.length ? (await (await this.ports.resolve(SalesPortToken)).invoices({ customerIds })).filter((i) => i.status === 'posted' && dec(i.balance).gt(0)) : [];
    return {
      date, sellerId: me.id,
      routes: routes.map((r) => ({ id: r.id, code: r.code, name: r.name, warehouseId: r.warehouseId,
        stops: r.customers.map((c) => {
          const v = visits.find((x) => x.routeId === r.id && x.customerId === c.customerId);
          const owed = open.filter((i) => i.customerId === c.customerId);
          return { ...c, visit: v ?? null, balance: owed.reduce((a, i) => a.plus(i.balance), dec(0)).toFixed(2), openInvoices: owed.map((i) => ({ id: i.id, number: i.number, dueDate: i.dueDate, balance: i.balance })) };
        }) })),
    };
  }

  /**
   * Records a visit: a van sale (invoice from the seller's or route's warehouse, attributed to the seller), a collection of open invoices
   * into the seller's cash box, or no sale with its reason. One visit per customer, route and day.
   */
  async recordVisit(input: { routeId: string; customerId: string; date: string; status: 'sold' | 'no_sale' | 'collected'; noSaleReason?: string | null;
    lines?: Array<{ productId: string; qty: string; unitPrice?: string | null }>; payment?: { method: 'cash' | 'transfer' | 'check' | 'other'; amount: string; reference?: string | null } | null;
    latitude?: string | null; longitude?: string | null; notes?: string | null }) {
    const r = await this.getRoute(input.routeId);
    const me = await this.sellers.mySeller();
    if (me && me.id !== r.sellerId) throw new DomainError('NOT_YOUR_ROUTE', 'La ruta es de otro vendedor', 'forbidden');
    if (!me && !(await this.permissions.can('distribution.route.manage'))) throw new DomainError('NOT_A_SELLER', 'Su usuario no está vinculado a un vendedor', 'business_rule');
    if (!r.customers.some((c) => c.customerId === input.customerId)) throw fail('customerId', 'El cliente no está en la ruta');
    const [done] = await this.db.q.select({ id: visit.id }).from(visit).where(and(eq(visit.routeId, r.id), eq(visit.customerId, input.customerId), eq(visit.visitDate, input.date)));
    if (done) throw new DomainError('ALREADY_VISITED', 'La visita de hoy a este cliente ya fue registrada', 'conflict');
    if (input.status === 'no_sale' && !input.noSaleReason) throw fail('noSaleReason', 'Indique por qué no hubo venta');
    const seller = await this.sellers.getSeller(r.sellerId);
    const sales = await this.ports.resolve(SalesPortToken);
    let invoiceId: string | null = null; let invoiceNumber: string | null = null; let amount: string | null = null; let collected: string | null = null;
    if (input.status === 'sold') {
      if (!input.lines?.length) throw fail('lines', 'Agregue los productos vendidos');
      const warehouseId = seller.warehouseId ?? r.warehouseId;
      if (!warehouseId) throw fail('lines', 'El vendedor o la ruta necesitan una bodega para la autoventa');
      const inv = await sales.createInvoice({ customerId: input.customerId, warehouseId, docDate: input.date, paymentMethod: input.payment ? input.payment.method : 'credit', issue: true,
        notes: `Ruta ${r.code}`, lines: input.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice ?? null })) });
      invoiceId = inv.id; invoiceNumber = inv.number; amount = inv.total;
      await this.db.q.insert(attribution).values({ invoiceId: inv.id, companyId: this.db.companyId, sellerId: seller.id, source: 'route' }).onConflictDoNothing();
    }
    if (input.payment && dec(input.payment.amount).gt(0)) {
      if (!seller.cashAccountId && input.payment.method === 'cash') throw fail('payment', 'El vendedor no tiene caja asignada para cobrar en efectivo');
      // pays the sale first, then the oldest open invoices
      const open = (await sales.invoices({ customerIds: [input.customerId] })).filter((i) => i.status === 'posted' && dec(i.balance).gt(0))
        .sort((a, b) => (a.id === invoiceId ? -1 : b.id === invoiceId ? 1 : a.dueDate.localeCompare(b.dueDate)));
      let left = dec(input.payment.amount);
      const allocations: Array<{ invoiceId: string; amount: string }> = [];
      for (const i of open) {
        if (left.lte(0)) break;
        const take = left.lt(i.balance) ? left : dec(i.balance);
        allocations.push({ invoiceId: i.id, amount: take.toFixed(2) });
        left = left.minus(take);
      }
      await sales.collect({ customerId: input.customerId, docDate: input.date, method: input.payment.method, amount: dec(input.payment.amount).toFixed(2),
        bankAccountId: input.payment.method === 'cash' ? seller.cashAccountId : null, reference: input.payment.reference ?? null, notes: `Ruta ${r.code}`, allocations });
      collected = dec(input.payment.amount).toFixed(2);
    } else if (input.status === 'collected') {
      throw fail('payment', 'Indique el cobro');
    }
    const id = newId();
    const status: VisitStatus = input.status;
    await this.db.q.insert(visit).values({ id, companyId: this.db.companyId, routeId: r.id, sellerId: seller.id, customerId: input.customerId, visitDate: input.date, status,
      noSaleReason: input.noSaleReason ?? null, invoiceId, invoiceNumber, amount, collected, latitude: input.latitude ?? null, longitude: input.longitude ?? null, notes: input.notes ?? null,
      createdBy: this.db.ctx.userId });
    await this.events.publish(RouteVisitRecorded, { aggregateId: r.id, payload: { visitId: id, routeId: r.id, sellerId: seller.id, customerId: input.customerId, status, invoiceId } });
    const [row] = await this.db.q.select().from(visit).where(eq(visit.id, id));
    return row!;
  }

  async listVisits(q: { from: string; to: string; sellerId?: string; routeId?: string }) {
    const conds: SQL[] = [eq(visit.companyId, this.db.companyId), gte(visit.visitDate, q.from), lte(visit.visitDate, q.to)];
    if (q.sellerId) conds.push(eq(visit.sellerId, q.sellerId));
    if (q.routeId) conds.push(eq(visit.routeId, q.routeId));
    const rows = await this.db.q.select({ v: visit, customerName: coreTables.party.legalName, routeName: route.name }).from(visit).innerJoin(coreTables.party, eq(coreTables.party.id, visit.customerId))
      .innerJoin(route, eq(route.id, visit.routeId)).where(and(...conds)).orderBy(asc(visit.visitDate), asc(visit.createdAt));
    return rows.map((r) => ({ ...r.v, customerName: r.customerName, routeName: r.routeName }));
  }
}
