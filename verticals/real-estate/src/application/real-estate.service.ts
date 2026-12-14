import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PartiesService, PortRegistryService } from '@erp/core';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { SalesPortToken, type SalesInvoiceSummary } from '@erp/sales/contracts';
import { InstallmentInvoiced, LeaseActivated, LeaseEnded, PropertySold, REAL_ESTATE_ENTITIES } from '../contracts/index.js';
import { addDays, addMonths, agingBucket, daysBetween, lateFee, leaseSchedule, saleSchedule } from '../domain/schedule.js';
import { installment, lease, maintenance, type MaintenanceStatus, property, type PropertyKind, type PropertyStatus, saleContract } from '../infrastructure/schema.js';

export interface PropertyInput {
  code: string; name: string; kind: PropertyKind; parentId?: string | null; address?: string | null; area?: string | null; bedrooms?: number | null; bathrooms?: string | null;
  parkingSpots?: number | null; cadastralCode?: string | null; ownerPartyId?: string | null; listPrice?: string | null; rentPrice?: string | null; notes?: string | null; inactive?: boolean;
}
export interface LeaseInput {
  propertyId: string; tenantId: string; startDate: string; endDate: string; rent: string; billingProductId: string; paymentTermsDays?: number; depositAmount?: string;
  increasePct?: string; increaseEveryMonths?: number; lateFeePct?: string; lateGraceDays?: number; lateFeeProductId?: string | null; notes?: string | null;
}
export interface SaleInput {
  propertyId: string; buyerId: string; contractDate: string; price: string; downPayment?: string; installments: number; annualRate?: string; firstDueDate?: string | null;
  everyMonths?: number; billingProductId: string; interestProductId?: string | null; paymentTermsDays?: number; lateFeePct?: string; lateGraceDays?: number; lateFeeProductId?: string | null;
  notes?: string | null;
}
type Method = 'cash' | 'transfer' | 'card' | 'check' | 'other';
const fail = (path: string, message: string) => new DomainError('VALIDATION', message, 'validation', { issues: [{ path, message }] });

/** Properties, leases and sales on installments, recurring billing, collection with arrears and late fees, maintenance. */
@Injectable()
export class RealEstateService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly events: EventBus,
    private readonly parties: PartiesService, private readonly entities: EntityRegistry,
  ) {}

  onModuleInit(): void {
    const reg = (entity: string, label: string, read: string, write: string, load: (id: string) => Promise<Record<string, unknown> | null>, title: (r: Record<string, unknown>) => string, link: (id: string) => string) =>
      this.entities.register({ entity, moduleCode: 'real-estate', label, readPermission: read, writePermission: write, fields: [{ key: 'number', label: 'Número', type: 'text' }], load, title, link });
    reg(REAL_ESTATE_ENTITIES.property, 'Propiedad', 'real_estate.property.read', 'real_estate.property.write', (id) => this.getProperty(id).catch(() => null),
      (r) => `Propiedad ${String(r.code)} · ${String(r.name)}`, (id) => `/real-estate/properties?id=${id}`);
    reg(REAL_ESTATE_ENTITIES.lease, 'Contrato de arriendo', 'real_estate.contract.read', 'real_estate.contract.write', (id) => this.getLease(id).catch(() => null),
      (r) => `Arriendo ${String(r.number)}`, (id) => `/real-estate/leases?id=${id}`);
    reg(REAL_ESTATE_ENTITIES.sale, 'Contrato de venta', 'real_estate.contract.read', 'real_estate.contract.write', (id) => this.getSale(id).catch(() => null),
      (r) => `Venta ${String(r.number)}`, (id) => `/real-estate/sales?id=${id}`);
    reg(REAL_ESTATE_ENTITIES.maintenance, 'Mantenimiento', 'real_estate.maintenance.read', 'real_estate.maintenance.write', (id) => this.getMaintenance(id).catch(() => null),
      (r) => `Mantenimiento ${String(r.number)}`, (id) => `/real-estate/maintenance?id=${id}`);
  }

  private async today() {
    const tz = await this.db.memo(`re:tz:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return c?.tz ?? 'America/Guayaquil';
    });
    return todayIn(tz);
  }
  private async nextNumber(entity: string, date?: string) {
    const t = await this.numbering.typeForEntity(entity);
    if (!t) throw new DomainError('NO_SERIES', 'Configure la numeración del documento', 'business_rule');
    return (await this.numbering.next(t.id, { date })).number;
  }
  private sales() { return this.ports.resolve(SalesPortToken); }
  private async assertCustomer(partyId: string, path: string) {
    const p = await this.parties.get(partyId);
    if (!p.roles.includes('customer')) await this.parties.addRole(partyId, 'customer');  // a tenant or buyer is invoiced
    return p;
  }
  private async names(ids: Array<string | null>) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = uniq.length ? await this.db.q.select({ id: coreTables.party.id, name: coreTables.party.legalName }).from(coreTables.party).where(inArray(coreTables.party.id, uniq)) : [];
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  // ---------- properties ----------
  async listProperties(q: { status?: string; kind?: string; parentId?: string }) {
    const conds: SQL[] = [eq(property.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(property.status, q.status as PropertyStatus));
    if (q.kind) conds.push(eq(property.kind, q.kind as PropertyKind));
    if (q.parentId) conds.push(eq(property.parentId, q.parentId));
    const rows = await this.db.q.select().from(property).where(and(...conds)).orderBy(asc(property.code));
    const active = await this.db.q.select({ propertyId: lease.propertyId, number: lease.number, tenantId: lease.tenantId, rent: lease.rent, id: lease.id, endDate: lease.endDate })
      .from(lease).where(and(eq(lease.companyId, this.db.companyId), eq(lease.status, 'active')));
    const names = await this.names([...rows.map((r) => r.ownerPartyId), ...active.map((a) => a.tenantId)]);
    const parents = new Map(rows.map((r) => [r.id, r.name]));
    return rows.map((r) => {
      const l = active.find((a) => a.propertyId === r.id);
      return { ...r, parentName: r.parentId ? parents.get(r.parentId) ?? null : null, ownerName: r.ownerPartyId ? names.get(r.ownerPartyId) ?? null : null,
        activeLease: l ? { id: l.id, number: l.number, tenantName: names.get(l.tenantId) ?? '—', rent: l.rent, endDate: l.endDate } : null };
    });
  }
  async getProperty(id: string) {
    const [r] = await this.db.q.select().from(property).where(and(eq(property.id, id), eq(property.companyId, this.db.companyId)));
    if (!r) throw notFound('Propiedad', id);
    const leases = await this.listLeases({ propertyId: id });
    const sales = await this.listSales({ propertyId: id });
    const jobs = await this.listMaintenance({ propertyId: id });
    return { ...r, leases, sales, maintenance: jobs };
  }
  async saveProperty(id: string | null, input: PropertyInput) {
    if (input.parentId) {
      if (input.parentId === id) throw fail('parentId', 'Una propiedad no puede contenerse a sí misma');
      const [p] = await this.db.q.select({ kind: property.kind }).from(property).where(and(eq(property.id, input.parentId), eq(property.companyId, this.db.companyId)));
      if (!p || !['building', 'project'].includes(p.kind)) throw fail('parentId', 'La propiedad padre debe ser un edificio o proyecto');
    }
    const values = { code: input.code, name: input.name, kind: input.kind, parentId: input.parentId ?? null, address: input.address ?? null, area: input.area ?? null, bedrooms: input.bedrooms ?? null,
      bathrooms: input.bathrooms ?? null, parkingSpots: input.parkingSpots ?? null, cadastralCode: input.cadastralCode ?? null, ownerPartyId: input.ownerPartyId ?? null,
      listPrice: input.listPrice ?? null, rentPrice: input.rentPrice ?? null, notes: input.notes ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    try {
      if (id) {
        const cur = await this.getProperty(id);
        const status: PropertyStatus = input.inactive ? 'inactive' : cur.status === 'inactive' ? 'available' : cur.status;
        if (input.inactive && ['rented', 'reserved'].includes(cur.status)) throw new DomainError('PROPERTY_BUSY', 'La propiedad tiene un contrato vigente', 'business_rule');
        await this.db.q.update(property).set({ ...values, status, version: sql`${property.version} + 1` }).where(eq(property.id, id));
        return this.getProperty(id);
      }
      const pid = newId();
      await this.db.q.insert(property).values({ id: pid, companyId: this.db.companyId, ...values, status: input.inactive ? 'inactive' : 'available', createdBy: this.db.ctx.userId });
      return this.getProperty(pid);
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `Ya existe la propiedad ${input.code}`, 'conflict');
      throw e;
    }
  }
  private async setPropertyStatus(id: string, status: PropertyStatus) {
    await this.db.q.update(property).set({ status, updatedAt: new Date().toISOString() }).where(eq(property.id, id));
  }

  // ---------- installments (shared by leases and sales) ----------
  private async installments(kind: 'lease' | 'sale', contractId: string) {
    const rows = await this.db.q.select().from(installment).where(and(eq(installment.contractKind, kind), eq(installment.contractId, contractId))).orderBy(asc(installment.seq));
    const inv = await (await this.sales()).invoices({ ids: rows.flatMap((r) => [r.invoiceId, r.lateFeeInvoiceId].filter((x): x is string => !!x)) });
    const today = await this.today();
    return rows.map((r) => {
      const i = inv.find((x) => x.id === r.invoiceId);
      const fee = inv.find((x) => x.id === r.lateFeeInvoiceId);
      const balance = i ? i.balance : r.status === 'pending' ? r.amount : '0';
      return { ...r, balance: dec(balance).toFixed(2), paymentStatus: i?.paymentStatus ?? null, lateFeeBalance: fee ? fee.balance : null,
        overdueDays: r.status === 'invoiced' && dec(balance).gt(0) ? Math.max(0, daysBetween(r.dueDate, today)) : 0 };
    });
  }
  private async writeInstallments(kind: 'lease' | 'sale', contractId: string, rows: ReturnType<typeof leaseSchedule>) {
    if (rows.length) await this.db.q.insert(installment).values(rows.map((r) => ({ id: newId(), companyId: this.db.companyId, contractKind: kind, contractId, ...r })));
  }

  // ---------- leases ----------
  async listLeases(q: { status?: string; propertyId?: string; tenantId?: string }) {
    const conds: SQL[] = [eq(lease.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(lease.status, q.status as 'active'));
    if (q.propertyId) conds.push(eq(lease.propertyId, q.propertyId));
    if (q.tenantId) conds.push(eq(lease.tenantId, q.tenantId));
    const rows = await this.db.q.select({ l: lease, propertyCode: property.code, propertyName: property.name }).from(lease).innerJoin(property, eq(property.id, lease.propertyId))
      .where(and(...conds)).orderBy(desc(lease.createdAt));
    const names = await this.names(rows.map((r) => r.l.tenantId));
    return rows.map((r) => ({ ...r.l, propertyCode: r.propertyCode, propertyName: r.propertyName, tenantName: names.get(r.l.tenantId) ?? '—' }));
  }
  async getLease(id: string) {
    const [r] = await this.db.q.select({ l: lease, propertyCode: property.code, propertyName: property.name }).from(lease).innerJoin(property, eq(property.id, lease.propertyId))
      .where(and(eq(lease.id, id), eq(lease.companyId, this.db.companyId)));
    if (!r) throw notFound('Contrato de arriendo', id);
    const names = await this.names([r.l.tenantId]);
    const schedule = r.l.status === 'draft'
      ? leaseSchedule({ startDate: r.l.startDate, endDate: r.l.endDate, rent: r.l.rent, increasePct: r.l.increasePct, increaseEveryMonths: r.l.increaseEveryMonths })
        .map((x) => ({ ...x, id: `preview-${x.seq}`, status: 'preview', balance: x.amount, invoiceNumber: null, overdueDays: 0 }))
      : await this.installments('lease', id);
    return { ...r.l, propertyCode: r.propertyCode, propertyName: r.propertyName, tenantName: names.get(r.l.tenantId) ?? '—', installments: schedule };
  }
  async saveLease(id: string | null, input: LeaseInput) {
    if (input.endDate < input.startDate) throw fail('endDate', 'La fecha de fin es anterior al inicio');
    await this.getProperty(input.propertyId);
    await this.assertCustomer(input.tenantId, 'tenantId');
    if (dec(input.lateFeePct || 0).gt(0) && !input.lateFeeProductId) throw fail('lateFeeProductId', 'Indique el servicio con el que se factura la mora');
    const values = { propertyId: input.propertyId, tenantId: input.tenantId, startDate: input.startDate, endDate: input.endDate, rent: input.rent, billingProductId: input.billingProductId,
      paymentTermsDays: input.paymentTermsDays ?? 5, depositAmount: input.depositAmount ?? '0', increasePct: input.increasePct ?? '0', increaseEveryMonths: input.increaseEveryMonths ?? 12,
      lateFeePct: input.lateFeePct ?? '0', lateGraceDays: input.lateGraceDays ?? 0, lateFeeProductId: input.lateFeeProductId ?? null, notes: input.notes ?? null,
      updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    if (id) {
      const cur = await this.getLease(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se modifican contratos en borrador', 'business_rule');
      await this.db.q.update(lease).set({ ...values, version: sql`${lease.version} + 1` }).where(eq(lease.id, id));
      return this.getLease(id);
    }
    const lid = newId();
    await this.db.q.insert(lease).values({ id: lid, companyId: this.db.companyId, number: await this.nextNumber(REAL_ESTATE_ENTITIES.lease, input.startDate), ...values, createdBy: this.db.ctx.userId });
    return this.getLease(lid);
  }

  /** Activation freezes the schedule (rent with yearly increases) and marks the property as rented. */
  async activateLease(id: string) {
    const l = await this.getLease(id);
    if (l.status !== 'draft') throw new DomainError('NOT_DRAFT', 'El contrato ya fue activado', 'business_rule');
    const [p] = await this.db.q.select().from(property).where(eq(property.id, l.propertyId)).for('update');
    if (!p || !['available', 'reserved'].includes(p.status)) throw new DomainError('PROPERTY_NOT_AVAILABLE', `La propiedad ${p?.code ?? ''} no está disponible (${p?.status ?? '—'})`, 'business_rule');
    await this.writeInstallments('lease', id, leaseSchedule({ startDate: l.startDate, endDate: l.endDate, rent: l.rent, increasePct: l.increasePct, increaseEveryMonths: l.increaseEveryMonths }));
    await this.db.q.update(lease).set({ status: 'active', updatedAt: new Date().toISOString() }).where(eq(lease.id, id));
    await this.setPropertyStatus(l.propertyId, 'rented');
    await this.events.publish(LeaseActivated, { aggregateId: id, payload: { leaseId: id, number: l.number, propertyId: l.propertyId, tenantId: l.tenantId, rent: dec(l.rent).toString() } });
    return this.getLease(id);
  }

  /**
   * Renewal in one step: a new contract for the same tenant and property starts the day after the current one ends,
   * with the same terms, the given duration (default: same as before) and rent (default: last rent plus the increase).
   * It is activated right away (the property stays rented) and the deposit already collected carries over.
   */
  async renewLease(id: string, input: { months?: number | null; rent?: string | null; increasePct?: string | null; notes?: string | null }) {
    const l = await this.getLease(id);
    if (!['active', 'ended'].includes(l.status)) throw new DomainError('NOT_ACTIVE', 'Solo se renuevan contratos activos o terminados al vencer', 'business_rule');
    const [taken] = await this.db.q.select({ number: lease.number }).from(lease).where(and(eq(lease.renewedFromId, id), ne(lease.status, 'terminated')));
    if (taken) throw new DomainError('ALREADY_RENEWED', `El contrato ya fue renovado con el ${taken.number}`, 'business_rule');
    const prevMonths = Math.max(1, Math.round(daysBetween(l.startDate, addDays(l.endDate, 1)) / 30.4375));
    const months = input.months ?? prevMonths;
    const start = addDays(l.endDate, 1);
    const end = addDays(addMonths(start, months), -1);
    // current monthly rent: the highest of the schedule (yearly increases only go up; the last installment may be prorated)
    const lastRent = l.installments.filter((x) => x.status !== 'cancelled').reduce((m, x) => (dec(x.amount).gt(m) ? dec(x.amount) : m), dec(l.rent)).toString();
    const rent = input.rent ?? dec(lastRent).times(dec(100).plus(input.increasePct ?? 0)).dividedBy(100).toDecimalPlaces(2).toString();
    const n = await this.saveLease(null, {
      propertyId: l.propertyId, tenantId: l.tenantId, startDate: start, endDate: end, rent, billingProductId: l.billingProductId, paymentTermsDays: l.paymentTermsDays,
      depositAmount: l.depositAmount, increasePct: l.increasePct, increaseEveryMonths: l.increaseEveryMonths, lateFeePct: l.lateFeePct, lateGraceDays: l.lateGraceDays,
      lateFeeProductId: l.lateFeeProductId, notes: input.notes ?? `Renovación del contrato ${l.number}`,
    });
    await this.db.q.update(lease).set({ renewedFromId: id, depositCollectionId: l.depositCollectionId, depositCollectedAt: l.depositCollectedAt }).where(eq(lease.id, n.id));
    await this.writeInstallments('lease', n.id, leaseSchedule({ startDate: start, endDate: end, rent, increasePct: l.increasePct, increaseEveryMonths: l.increaseEveryMonths }));
    await this.db.q.update(lease).set({ status: 'active', updatedAt: new Date().toISOString() }).where(eq(lease.id, n.id));
    await this.setPropertyStatus(l.propertyId, 'rented');
    await this.events.publish(LeaseActivated, { aggregateId: n.id, payload: { leaseId: n.id, number: n.number, propertyId: l.propertyId, tenantId: l.tenantId, rent: dec(rent).toString() } });
    return this.getLease(n.id);
  }

  /** The deposit is a payment without invoice: it stays as a customer advance (a liability) until it is applied or returned. */
  async collectDeposit(id: string, input: { date: string; method: Method; bankAccountId?: string | null; reference?: string | null }) {
    const l = await this.getLease(id);
    if (l.status === 'draft') throw new DomainError('NOT_ACTIVE', 'Active el contrato antes de cobrar la garantía', 'business_rule');
    if (l.depositCollectionId) throw new DomainError('ALREADY_COLLECTED', 'La garantía ya fue cobrada', 'business_rule');
    if (dec(l.depositAmount).lte(0)) throw new DomainError('NO_DEPOSIT', 'El contrato no tiene garantía', 'business_rule');
    const c = await (await this.sales()).collect({ customerId: l.tenantId, docDate: input.date, method: input.method, amount: dec(l.depositAmount).toFixed(2), bankAccountId: input.bankAccountId ?? null,
      reference: input.reference ?? null, notes: `Garantía del contrato ${l.number}`, allocations: [] });
    await this.db.q.update(lease).set({ depositCollectionId: c.id, depositCollectedAt: input.date }).where(eq(lease.id, id));
    return this.getLease(id);
  }

  /** Early termination: future installments not yet invoiced are cancelled and the property is available again. */
  async terminateLease(id: string, input: { date: string; reason: string }) {
    const l = await this.getLease(id);
    if (l.status !== 'active') throw new DomainError('NOT_ACTIVE', 'Solo se terminan contratos activos', 'business_rule');
    await this.db.q.update(installment).set({ status: 'cancelled' })
      .where(and(eq(installment.contractKind, 'lease'), eq(installment.contractId, id), eq(installment.status, 'pending'), sql`${installment.dueDate} > ${input.date}`));
    const status = input.date >= l.endDate ? 'ended' : 'terminated';
    await this.db.q.update(lease).set({ status, terminatedAt: input.date, terminationReason: input.reason, updatedAt: new Date().toISOString() }).where(eq(lease.id, id));
    // another active contract on the property (its renewal, or the lease a renewal follows) keeps it rented
    const [other] = await this.db.q.select({ id: lease.id }).from(lease).where(and(eq(lease.propertyId, l.propertyId), eq(lease.status, 'active'), ne(lease.id, id)));
    if (!other) await this.setPropertyStatus(l.propertyId, 'available');
    await this.events.publish(LeaseEnded, { aggregateId: id, payload: { leaseId: id, number: l.number, propertyId: l.propertyId, reason: input.reason } });
    return this.getLease(id);
  }

  // ---------- sales on installments ----------
  async listSales(q: { status?: string; propertyId?: string }) {
    const conds: SQL[] = [eq(saleContract.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(saleContract.status, q.status as 'active'));
    if (q.propertyId) conds.push(eq(saleContract.propertyId, q.propertyId));
    const rows = await this.db.q.select({ s: saleContract, propertyCode: property.code, propertyName: property.name }).from(saleContract).innerJoin(property, eq(property.id, saleContract.propertyId))
      .where(and(...conds)).orderBy(desc(saleContract.createdAt));
    const names = await this.names(rows.map((r) => r.s.buyerId));
    return rows.map((r) => ({ ...r.s, propertyCode: r.propertyCode, propertyName: r.propertyName, buyerName: names.get(r.s.buyerId) ?? '—' }));
  }
  private scheduleOf(s: { contractDate: string; price: string; downPayment: string; installments: number; annualRate: string; firstDueDate: string | null; everyMonths: number }) {
    return saleSchedule({ contractDate: s.contractDate, price: s.price, downPayment: s.downPayment, installments: s.installments, annualRatePct: s.annualRate,
      firstDueDate: s.firstDueDate ?? s.contractDate, everyMonths: s.everyMonths });
  }
  async getSale(id: string) {
    const [r] = await this.db.q.select({ s: saleContract, propertyCode: property.code, propertyName: property.name }).from(saleContract).innerJoin(property, eq(property.id, saleContract.propertyId))
      .where(and(eq(saleContract.id, id), eq(saleContract.companyId, this.db.companyId)));
    if (!r) throw notFound('Contrato de venta', id);
    const names = await this.names([r.s.buyerId]);
    const schedule = r.s.status === 'draft'
      ? this.scheduleOf(r.s).map((x) => ({ ...x, id: `preview-${x.seq}`, status: 'preview', balance: x.amount, invoiceNumber: null, overdueDays: 0 }))
      : await this.installments('sale', id);
    const totals = schedule.reduce((a, x) => ({ interest: a.interest.plus(x.interest), total: a.total.plus(x.amount) }), { interest: dec(0), total: dec(0) });
    return { ...r.s, propertyCode: r.propertyCode, propertyName: r.propertyName, buyerName: names.get(r.s.buyerId) ?? '—', installmentsList: schedule,
      totalInterest: totals.interest.toFixed(2), totalToPay: totals.total.toFixed(2) };
  }
  async saveSale(id: string | null, input: SaleInput) {
    if (dec(input.downPayment || 0).gt(input.price)) throw fail('downPayment', 'La entrada supera el precio');
    if (input.installments > 0 && !input.firstDueDate) throw fail('firstDueDate', 'Indique la fecha de la primera cuota');
    if (input.firstDueDate && input.firstDueDate < input.contractDate) throw fail('firstDueDate', 'La primera cuota es anterior al contrato');
    if (dec(input.annualRate || 0).gt(0) && !input.interestProductId) throw fail('interestProductId', 'Indique el servicio con el que se facturan los intereses');
    await this.getProperty(input.propertyId);
    await this.assertCustomer(input.buyerId, 'buyerId');
    const values = { propertyId: input.propertyId, buyerId: input.buyerId, contractDate: input.contractDate, price: input.price, downPayment: input.downPayment ?? '0', installments: input.installments,
      annualRate: input.annualRate ?? '0', firstDueDate: input.firstDueDate ?? null, everyMonths: input.everyMonths ?? 1, billingProductId: input.billingProductId,
      interestProductId: input.interestProductId ?? null, paymentTermsDays: input.paymentTermsDays ?? 5, lateFeePct: input.lateFeePct ?? '0', lateGraceDays: input.lateGraceDays ?? 0,
      lateFeeProductId: input.lateFeeProductId ?? null, notes: input.notes ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    if (id) {
      const cur = await this.getSale(id);
      if (cur.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se modifican contratos en borrador', 'business_rule');
      await this.db.q.update(saleContract).set({ ...values, version: sql`${saleContract.version} + 1` }).where(eq(saleContract.id, id));
      return this.getSale(id);
    }
    const sid = newId();
    await this.db.q.insert(saleContract).values({ id: sid, companyId: this.db.companyId, number: await this.nextNumber(REAL_ESTATE_ENTITIES.sale, input.contractDate), ...values, createdBy: this.db.ctx.userId });
    return this.getSale(sid);
  }
  async activateSale(id: string) {
    const s = await this.getSale(id);
    if (s.status !== 'draft') throw new DomainError('NOT_DRAFT', 'El contrato ya fue activado', 'business_rule');
    const [p] = await this.db.q.select().from(property).where(eq(property.id, s.propertyId)).for('update');
    if (!p || !['available', 'reserved'].includes(p.status)) throw new DomainError('PROPERTY_NOT_AVAILABLE', `La propiedad ${p?.code ?? ''} no está disponible (${p?.status ?? '—'})`, 'business_rule');
    await this.writeInstallments('sale', id, this.scheduleOf(s));
    await this.db.q.update(saleContract).set({ status: 'active', updatedAt: new Date().toISOString() }).where(eq(saleContract.id, id));
    await this.setPropertyStatus(s.propertyId, 'sold');
    await this.events.publish(PropertySold, { aggregateId: id, payload: { saleId: id, number: s.number, propertyId: s.propertyId, buyerId: s.buyerId, price: dec(s.price).toString() } });
    return this.getSale(id);
  }
  async cancelSale(id: string, reason: string) {
    const s = await this.getSale(id);
    if (!['draft', 'active'].includes(s.status)) throw new DomainError('NOT_CANCELLABLE', 'El contrato no se puede anular', 'business_rule');
    if (s.installmentsList.some((x) => x.status === 'invoiced')) throw new DomainError('HAS_INVOICES', 'Ya se facturaron cuotas: emita notas de crédito en Ventas antes de anular', 'business_rule');
    await this.db.q.update(installment).set({ status: 'cancelled' }).where(and(eq(installment.contractKind, 'sale'), eq(installment.contractId, id), eq(installment.status, 'pending')));
    await this.db.q.update(saleContract).set({ status: 'cancelled', cancelReason: reason, updatedAt: new Date().toISOString() }).where(eq(saleContract.id, id));
    if (s.status === 'active') await this.setPropertyStatus(s.propertyId, 'available');
    return this.getSale(id);
  }

  // ---------- recurring billing, collection, late fees ----------
  /** Invoices every pending installment due up to `date` of active contracts (idempotent: each installment is invoiced once). */
  async runBilling(date: string, opts: { issue?: boolean } = {}) {
    const due = await this.db.q.select().from(installment)
      .where(and(eq(installment.companyId, this.db.companyId), eq(installment.status, 'pending'), lte(installment.dueDate, date))).orderBy(asc(installment.dueDate), asc(installment.seq));
    const sales = await this.sales();
    const out: Array<{ installmentId: string; contract: string; seq: number; invoiceId: string; invoiceNumber: string | null; total: string }> = [];
    for (const i of due) {
      const c = i.contractKind === 'lease' ? await this.getLeaseRow(i.contractId) : await this.getSaleRow(i.contractId);
      if (!c || c.status !== 'active') continue;
      const [prop] = await this.db.q.select({ code: property.code, name: property.name }).from(property).where(eq(property.id, c.propertyId));
      const label = `${prop?.code ?? ''} ${prop?.name ?? ''}`.trim();
      const lines = i.contractKind === 'lease'
        ? [{ productId: c.billingProductId, qty: '1', unitPrice: dec(i.amount).toFixed(2), description: `Canon de arriendo ${label} · ${i.periodStart} al ${i.periodEnd}` }]
        : [
          { productId: c.billingProductId, qty: '1', unitPrice: dec(i.principal).toFixed(2), description: i.seq === 0 ? `Entrada · ${label}` : `Cuota ${i.seq} de ${'installments' in c ? c.installments : ''} · ${label}` },
          ...(dec(i.interest).gt(0) ? [{ productId: (c as { interestProductId: string | null }).interestProductId!, qty: '1', unitPrice: dec(i.interest).toFixed(2), description: `Intereses cuota ${i.seq} · ${label}` }] : []),
        ];
      const customerId = 'tenantId' in c ? c.tenantId : c.buyerId;
      const inv = await sales.createInvoice({ customerId, docDate: date, paymentMethod: 'credit', paymentTermsDays: c.paymentTermsDays, issue: opts.issue ?? true,
        notes: `${c.number} · cuota ${i.seq}`, lines });
      await this.db.q.update(installment).set({ status: 'invoiced', invoiceId: inv.id, invoiceNumber: inv.number }).where(eq(installment.id, i.id));
      await this.events.publish(InstallmentInvoiced, { aggregateId: i.id, payload: { installmentId: i.id, contractKind: i.contractKind, contractId: i.contractId, seq: i.seq, invoiceId: inv.id, amount: inv.total } });
      out.push({ installmentId: i.id, contract: c.number, seq: i.seq, invoiceId: inv.id, invoiceNumber: inv.number, total: inv.total });
    }
    await this.closePaidSales();
    return out;
  }
  private async getLeaseRow(id: string) { return (await this.db.q.select().from(lease).where(eq(lease.id, id)))[0]; }
  private async getSaleRow(id: string) { return (await this.db.q.select().from(saleContract).where(eq(saleContract.id, id)))[0]; }

  /** A sale whose installments are all invoiced and paid is closed. */
  private async closePaidSales() {
    for (const s of await this.db.q.select({ id: saleContract.id }).from(saleContract).where(and(eq(saleContract.companyId, this.db.companyId), eq(saleContract.status, 'active')))) {
      const rows = await this.installments('sale', s.id);
      if (rows.length && rows.every((r) => r.status === 'cancelled' || (r.status === 'invoiced' && dec(r.balance).isZero()))) {
        await this.db.q.update(saleContract).set({ status: 'paid' }).where(eq(saleContract.id, s.id));
      }
    }
  }

  /** Records a payment of a tenant or buyer and applies it to the oldest open installments; the rest stays as an advance. */
  async collect(input: { contractKind: 'lease' | 'sale'; contractId: string; docDate: string; method: Method; amount: string; bankAccountId?: string | null; reference?: string | null }) {
    const c = input.contractKind === 'lease' ? await this.getLease(input.contractId) : await this.getSale(input.contractId);
    const rows: Array<{ status: string; invoiceId: string | null; balance: string; dueDate: string }> = input.contractKind === 'lease'
      ? (c as Awaited<ReturnType<RealEstateService['getLease']>>).installments as never : (c as Awaited<ReturnType<RealEstateService['getSale']>>).installmentsList as never;
    const open = rows.filter((r) => r.status === 'invoiced' && r.invoiceId && dec(r.balance).gt(0))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    let left = dec(input.amount);
    const allocations: Array<{ invoiceId: string; amount: string }> = [];
    for (const r of open) {
      if (left.lte(0)) break;
      const take = left.lt(r.balance) ? left : dec(r.balance);
      allocations.push({ invoiceId: r.invoiceId!, amount: take.toFixed(2) });
      left = left.minus(take);
    }
    const customerId = 'tenantId' in c ? c.tenantId : (c as { buyerId: string }).buyerId;
    const col = await (await this.sales()).collect({ customerId, docDate: input.docDate, method: input.method, amount: dec(input.amount).toFixed(2), bankAccountId: input.bankAccountId ?? null,
      reference: input.reference ?? null, notes: `Cobro ${c.number}`, allocations });
    await this.closePaidSales();
    return { collection: col, applied: allocations };
  }

  /** Invoices the late fee of overdue installments past the grace days (once per installment). */
  async runLateFees(date: string) {
    const rows = await this.db.q.select().from(installment).where(and(eq(installment.companyId, this.db.companyId), eq(installment.status, 'invoiced'), sql`${installment.lateFeeInvoiceId} is null`,
      lte(installment.dueDate, date)));
    if (!rows.length) return [];
    const sales = await this.sales();
    const inv = new Map((await sales.invoices({ ids: rows.map((r) => r.invoiceId!) })).map((x) => [x.id, x]));
    const out: Array<{ contract: string; seq: number; fee: string; invoiceId: string }> = [];
    for (const r of rows) {
      const c = r.contractKind === 'lease' ? await this.getLeaseRow(r.contractId) : await this.getSaleRow(r.contractId);
      const i = inv.get(r.invoiceId!);
      if (!c || !i || !c.lateFeeProductId) continue;
      const fee = lateFee(i.balance, r.dueDate, date, { pct: c.lateFeePct, graceDays: c.lateGraceDays });
      if (!fee) continue;
      const customerId = 'tenantId' in c ? c.tenantId : c.buyerId;
      const f = await sales.createInvoice({ customerId, docDate: date, paymentMethod: 'credit', paymentTermsDays: 0, issue: true, notes: `Mora ${c.number} · cuota ${r.seq}`,
        lines: [{ productId: c.lateFeeProductId, qty: '1', unitPrice: fee, description: `Recargo por mora cuota ${r.seq} (${daysBetween(r.dueDate, date)} días) · factura ${i.number ?? ''}` }] });
      await this.db.q.update(installment).set({ lateFeeInvoiceId: f.id, lateFeeAmount: fee }).where(eq(installment.id, r.id));
      out.push({ contract: c.number, seq: r.seq, fee, invoiceId: f.id });
    }
    return out;
  }

  // ---------- maintenance ----------
  async listMaintenance(q: { status?: string; propertyId?: string }) {
    const conds: SQL[] = [eq(maintenance.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(maintenance.status, q.status as MaintenanceStatus));
    if (q.propertyId) conds.push(eq(maintenance.propertyId, q.propertyId));
    const rows = await this.db.q.select({ m: maintenance, propertyCode: property.code, propertyName: property.name }).from(maintenance).innerJoin(property, eq(property.id, maintenance.propertyId))
      .where(and(...conds)).orderBy(desc(maintenance.reportedDate), desc(maintenance.createdAt));
    const names = await this.names(rows.map((r) => r.m.supplierPartyId));
    return rows.map((r) => ({ ...r.m, propertyCode: r.propertyCode, propertyName: r.propertyName, supplierName: r.m.supplierPartyId ? names.get(r.m.supplierPartyId) ?? null : null }));
  }
  async getMaintenance(id: string) {
    const [r] = (await this.listMaintenance({})).filter((x) => x.id === id);
    if (!r) throw notFound('Solicitud de mantenimiento', id);
    return r;
  }
  async saveMaintenance(id: string | null, input: { propertyId: string; leaseId?: string | null; title: string; description?: string | null; priority?: 'low' | 'medium' | 'high' | 'urgent';
    supplierPartyId?: string | null; reportedDate?: string | null; cost?: string | null; chargeTo?: 'tenant' | 'owner' | 'company' }) {
    await this.getProperty(input.propertyId);
    let leaseId = input.leaseId ?? null;
    if (!leaseId) {
      const [active] = await this.db.q.select({ id: lease.id }).from(lease).where(and(eq(lease.propertyId, input.propertyId), eq(lease.status, 'active')));
      leaseId = active?.id ?? null;
    }
    if (input.chargeTo === 'tenant' && !leaseId) throw fail('chargeTo', 'La propiedad no tiene un inquilino a quien cargar el costo');
    if (input.supplierPartyId) {
      const sp = await this.parties.get(input.supplierPartyId);
      if (!sp.roles.includes('supplier')) throw fail('supplierPartyId', 'Elija un proveedor');
    }
    const values = { propertyId: input.propertyId, leaseId, title: input.title, description: input.description ?? null, priority: input.priority ?? 'medium',
      supplierPartyId: input.supplierPartyId ?? null, cost: input.cost ?? null, chargeTo: input.chargeTo ?? 'company', updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    if (id) {
      const cur = await this.getMaintenance(id);
      if (cur.invoiceId) throw new DomainError('INVOICED', 'La solicitud ya se facturó al inquilino', 'business_rule');
      await this.db.q.update(maintenance).set({ ...values, version: sql`${maintenance.version} + 1` }).where(eq(maintenance.id, id));
      return this.getMaintenance(id);
    }
    const reportedDate = input.reportedDate ?? (await this.today());
    const mid = newId();
    await this.db.q.insert(maintenance).values({ id: mid, companyId: this.db.companyId, number: await this.nextNumber(REAL_ESTATE_ENTITIES.maintenance, reportedDate), reportedDate, ...values,
      createdBy: this.db.ctx.userId });
    return this.getMaintenance(mid);
  }
  async setMaintenanceStatus(id: string, status: MaintenanceStatus, input: { completedDate?: string | null; cost?: string | null }) {
    const m = await this.getMaintenance(id);
    const flow: Record<MaintenanceStatus, MaintenanceStatus[]> = { open: ['in_progress', 'done', 'cancelled'], in_progress: ['done', 'cancelled'], done: [], cancelled: [] };
    if (!flow[m.status].includes(status)) throw new DomainError('INVALID_TRANSITION', `Una solicitud ${m.status} no puede pasar a ${status}`, 'business_rule');
    await this.db.q.update(maintenance).set({ status, cost: input.cost ?? m.cost, completedDate: status === 'done' ? input.completedDate ?? (await this.today()) : m.completedDate,
      updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(maintenance.id, id));
    return this.getMaintenance(id);
  }
  /** Bills the repair to the tenant when it is at their expense. */
  async chargeMaintenance(id: string, input: { productId: string; amount?: string | null; date?: string | null }) {
    const m = await this.getMaintenance(id);
    if (m.chargeTo !== 'tenant') throw new DomainError('NOT_TENANT_CHARGE', 'La solicitud no está a cargo del inquilino', 'business_rule');
    if (m.status !== 'done') throw new DomainError('NOT_DONE', 'Termine el trabajo antes de facturarlo', 'business_rule');
    if (m.invoiceId) throw new DomainError('INVOICED', `Ya se facturó (${m.invoiceNumber ?? ''})`, 'business_rule');
    const amount = input.amount ?? m.cost;
    if (!amount || dec(amount).lte(0)) throw fail('amount', 'Indique el valor a facturar');
    const l = await this.getLeaseRow(m.leaseId!);
    const inv = await (await this.sales()).createInvoice({ customerId: l!.tenantId, docDate: input.date ?? (await this.today()), paymentMethod: 'credit', paymentTermsDays: l!.paymentTermsDays,
      issue: true, notes: `Mantenimiento ${m.number}`, lines: [{ productId: input.productId, qty: '1', unitPrice: dec(amount).toFixed(2), description: `${m.title} · ${m.propertyCode}` }] });
    await this.db.q.update(maintenance).set({ invoiceId: inv.id, invoiceNumber: inv.number }).where(eq(maintenance.id, id));
    return this.getMaintenance(id);
  }

  // ---------- reports ----------
  async occupancy() {
    const rows = await this.listProperties({});
    const units = rows.filter((r) => !['building', 'project'].includes(r.kind) && r.status !== 'inactive');
    const by = (s: PropertyStatus) => units.filter((u) => u.status === s).length;
    const leasable = units.filter((u) => u.status !== 'sold');
    const today = await this.today();
    const current = await this.db.q.select({ amount: installment.amount, contractId: installment.contractId }).from(installment)
      .where(and(eq(installment.companyId, this.db.companyId), eq(installment.contractKind, 'lease'), ne(installment.status, 'cancelled'), lte(installment.periodStart, today), sql`${installment.periodEnd} >= ${today}`));
    return { units: units.length, available: by('available'), reserved: by('reserved'), rented: by('rented'), sold: by('sold'),
      occupancyPct: leasable.length ? Math.round((by('rented') / leasable.length) * 1000) / 10 : null,
      monthlyRentRoll: current.reduce((a, r) => a.plus(r.amount), dec(0)).toFixed(2),
      byKind: Object.entries(units.reduce<Record<string, number>>((a, u) => ({ ...a, [u.kind]: (a[u.kind] ?? 0) + 1 }), {})).map(([kind, count]) => ({ kind, count })) };
  }

  /** Overdue installments with balance, by tenant / buyer, with aging buckets. */
  async arrears(asOf: string) {
    const rows = await this.db.q.select({ i: installment }).from(installment).where(and(eq(installment.companyId, this.db.companyId), eq(installment.status, 'invoiced'), lte(installment.dueDate, asOf)));
    const inv = new Map((await (await this.sales()).invoices({ ids: rows.map((r) => r.i.invoiceId!) })).map((x) => [x.id, x]));
    const leases = await this.listLeases({});
    const salesRows = await this.listSales({});
    const out = rows.map((r) => {
      const i = inv.get(r.i.invoiceId!);
      const c = r.i.contractKind === 'lease' ? leases.find((l) => l.id === r.i.contractId) : salesRows.find((s) => s.id === r.i.contractId);
      const days = daysBetween(r.i.dueDate, asOf);
      return { installmentId: r.i.id, contractKind: r.i.contractKind, contractId: r.i.contractId, contract: c?.number ?? '', party: c ? ('tenantName' in c ? c.tenantName : c.buyerName) : '—',
        property: c ? `${c.propertyCode} · ${c.propertyName}` : '', seq: r.i.seq, dueDate: r.i.dueDate, invoiceNumber: i?.number ?? null, balance: i?.balance ?? '0', days, bucket: agingBucket(days),
        lateFeeInvoiced: !!r.i.lateFeeInvoiceId };
    }).filter((r) => dec(r.balance).gt(0) && r.days > 0).sort((a, b) => b.days - a.days);
    const totals = out.reduce<Record<string, string>>((a, r) => ({ ...a, [r.bucket]: dec(a[r.bucket] ?? 0).plus(r.balance).toFixed(2) }), {});
    return { asOf, rows: out, totals, total: out.reduce((a, r) => a.plus(r.balance), dec(0)).toFixed(2) };
  }

  /** Billed and collected per property in a period (rent, installments, late fees and maintenance charged to tenants). */
  async income(from: string, to: string) {
    const inst = await this.db.q.select().from(installment).where(and(eq(installment.companyId, this.db.companyId), eq(installment.status, 'invoiced')));
    const jobs = await this.db.q.select().from(maintenance).where(and(eq(maintenance.companyId, this.db.companyId), sql`${maintenance.invoiceId} is not null`));
    const ids = [...inst.flatMap((i) => [i.invoiceId!, i.lateFeeInvoiceId].filter((x): x is string => !!x)), ...jobs.map((j) => j.invoiceId!)];
    const inv = new Map((await (await this.sales()).invoices({ ids, from, to })).map((x) => [x.id, x]));
    const leases = await this.db.q.select({ id: lease.id, propertyId: lease.propertyId }).from(lease).where(eq(lease.companyId, this.db.companyId));
    const salesRows = await this.db.q.select({ id: saleContract.id, propertyId: saleContract.propertyId }).from(saleContract).where(eq(saleContract.companyId, this.db.companyId));
    const acc = new Map<string, { billed: ReturnType<typeof dec>; collected: ReturnType<typeof dec>; maintenanceCost: ReturnType<typeof dec> }>();
    const add = (propertyId: string, i: SalesInvoiceSummary | undefined) => {
      if (!i || i.status !== 'posted') return;
      const a = acc.get(propertyId) ?? { billed: dec(0), collected: dec(0), maintenanceCost: dec(0) };
      a.billed = a.billed.plus(i.subtotal);
      a.collected = a.collected.plus(dec(i.total).isZero() ? 0 : dec(i.paidAmount).times(i.subtotal).dividedBy(i.total));
      acc.set(propertyId, a);
    };
    for (const i of inst) {
      const pid = (i.contractKind === 'lease' ? leases : salesRows).find((c) => c.id === i.contractId)?.propertyId;
      if (!pid) continue;
      add(pid, inv.get(i.invoiceId!));
      if (i.lateFeeInvoiceId) add(pid, inv.get(i.lateFeeInvoiceId));
    }
    for (const j of jobs) add(j.propertyId, inv.get(j.invoiceId!));
    for (const j of await this.db.q.select().from(maintenance).where(and(eq(maintenance.companyId, this.db.companyId), eq(maintenance.status, 'done'), sql`${maintenance.completedDate} between ${from} and ${to}`))) {
      if (j.chargeTo === 'tenant') continue;
      const a = acc.get(j.propertyId) ?? { billed: dec(0), collected: dec(0), maintenanceCost: dec(0) };
      a.maintenanceCost = a.maintenanceCost.plus(j.cost ?? 0);
      acc.set(j.propertyId, a);
    }
    const props = await this.db.q.select({ id: property.id, code: property.code, name: property.name }).from(property).where(eq(property.companyId, this.db.companyId));
    return [...acc.entries()].map(([pid, a]) => {
      const p = props.find((x) => x.id === pid);
      return { propertyId: pid, code: p?.code ?? '', name: p?.name ?? '', billed: a.billed.toFixed(2), collected: a.collected.toFixed(2), maintenanceCost: a.maintenanceCost.toFixed(2),
        net: a.collected.minus(a.maintenanceCost).toFixed(2) };
    }).sort((x, y) => x.code.localeCompare(y.code));
  }
}
