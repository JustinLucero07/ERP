import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { coreTables, EntityRegistry, EventBus } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { CollectionPosted, CollectionVoided, SALES_ENTITIES } from '../contracts/index.js';
import { collection, collectionAllocation, creditNote, customerProfile, invoice, priceList, priceListItem } from '../infrastructure/schema.js';
import { SalesCommon } from './common.service.js';

export interface CollectionInput {
  customerId: string;
  docDate: string;
  method: 'cash' | 'transfer' | 'check' | 'card' | 'withholding' | 'other';
  reference?: string | null;
  amount: string;
  notes?: string | null;
  bankAccountId?: string | null;
  allocations: Array<{ invoiceId: string; amount: string }>;
}

const BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
const bucket = (due: string, asOf: string) => {
  const days = Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
  return days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90_plus';
};
const status = (total: string, settled: ReturnType<typeof dec>) => (settled.isZero() ? 'open' : settled.greaterThanOrEqualTo(total) ? 'paid' : 'partial') as 'open' | 'partial' | 'paid';

@Injectable()
export class ReceivablesService implements OnModuleInit {
  constructor(private readonly c: SalesCommon, private readonly entities: EntityRegistry, private readonly events: EventBus) {}
  private get db() { return this.c.db; }

  onModuleInit() {
    this.entities.register({
      entity: SALES_ENTITIES.collection, moduleCode: 'sales', label: 'Cobro', readPermission: 'sales.collection.read', writePermission: 'sales.collection.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'amount', label: 'Monto', type: 'money' }],
      load: async (id) => this.get(id).catch(() => null), title: (r) => `Cobro ${r.number}`, link: (id) => `/sales/collections?id=${id}`,
    });
  }

  // ---------- customer terms & price lists ----------
  async profile(partyId: string) {
    const [p] = await this.db.q.select().from(customerProfile).where(eq(customerProfile.partyId, partyId));
    return { ...(p ?? { partyId, paymentTermsDays: 0, creditLimit: null, priceListId: null, notes: null }), openBalance: await this.c.openBalance(partyId) };
  }

  async saveProfile(partyId: string, input: { paymentTermsDays: number; creditLimit?: string | null; priceListId?: string | null; notes?: string | null }) {
    await this.c.assertCustomer(partyId);
    const values = { paymentTermsDays: input.paymentTermsDays, creditLimit: input.creditLimit ?? null, priceListId: input.priceListId ?? null, notes: input.notes ?? null, updatedBy: this.db.ctx.userId };
    await this.db.q.insert(customerProfile).values({ partyId, companyId: this.db.companyId, ...values })
      .onConflictDoUpdate({ target: customerProfile.partyId, set: { ...values, updatedAt: new Date().toISOString() } });
    return this.profile(partyId);
  }

  priceLists() {
    return this.db.q.select({ id: priceList.id, code: priceList.code, name: priceList.name, currency: priceList.currency, isDefault: priceList.isDefault, isActive: priceList.isActive,
      items: sql<number>`(select count(*)::int from sales.price_list_item i where i.price_list_id = ${priceList.id})` })
      .from(priceList).where(eq(priceList.companyId, this.db.companyId)).orderBy(asc(priceList.code));
  }

  async priceListItems(id: string) {
    return this.db.q.select({ id: priceListItem.id, productId: priceListItem.productId, uomId: priceListItem.uomId, minQty: priceListItem.minQty, price: priceListItem.price,
      productCode: sql<string>`(select p.code from inventory.product p where p.id = ${priceListItem.productId})`,
      productName: sql<string>`(select p.name from inventory.product p where p.id = ${priceListItem.productId})`,
      uom: sql<string>`(select u.code from inventory.uom u where u.id = ${priceListItem.uomId})` })
      .from(priceListItem).where(eq(priceListItem.priceListId, id)).orderBy(asc(priceListItem.productId), asc(priceListItem.minQty));
  }

  async savePriceList(id: string | null, input: { code: string; name: string; currency?: string; isDefault?: boolean; isActive?: boolean; items: Array<{ productId: string; uomId: string; minQty?: string; price: string }> }) {
    const docId = id ?? newId();
    if (input.isDefault) await this.db.q.update(priceList).set({ isDefault: false }).where(and(eq(priceList.companyId, this.db.companyId), eq(priceList.isDefault, true)));
    const values = { code: input.code, name: input.name, currency: input.currency ?? (await this.c.company()).baseCurrency, isDefault: input.isDefault ?? false, isActive: input.isActive ?? true };
    if (id) await this.db.q.update(priceList).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(priceList.id, id));
    else await this.db.q.insert(priceList).values({ id: docId, companyId: this.db.companyId, ...values });
    await this.db.q.delete(priceListItem).where(eq(priceListItem.priceListId, docId));
    if (input.items.length) await this.db.q.insert(priceListItem).values(input.items.map((i) => ({ id: newId(), companyId: this.db.companyId, priceListId: docId, productId: i.productId, uomId: i.uomId, minQty: i.minQty ?? '1', price: i.price })));
    return { ...(await this.priceLists()).find((p) => p.id === docId)!, items: await this.priceListItems(docId) };
  }

  // ---------- collections ----------
  list(q: { customerId?: string }) {
    const conds: SQL[] = [eq(collection.companyId, this.db.companyId)];
    if (q.customerId) conds.push(eq(collection.customerId, q.customerId));
    return this.db.q.select({ id: collection.id, number: collection.number, docDate: collection.docDate, method: collection.method, reference: collection.reference, amount: collection.amount,
      unallocated: collection.unallocated, status: collection.status, customerId: collection.customerId, customerName: coreTables.party.legalName })
      .from(collection).innerJoin(coreTables.party, eq(coreTables.party.id, collection.customerId)).where(and(...conds)).orderBy(desc(collection.id)).limit(300);
  }

  async get(id: string) {
    const [h] = await this.db.q.select({ c: collection, customerName: coreTables.party.legalName }).from(collection).innerJoin(coreTables.party, eq(coreTables.party.id, collection.customerId)).where(eq(collection.id, id));
    if (!h) throw notFound('Cobro', id);
    const allocations = await this.db.q.select({ id: collectionAllocation.id, invoiceId: collectionAllocation.invoiceId, amount: collectionAllocation.amount, allocatedAt: collectionAllocation.allocatedAt,
      voidedAt: collectionAllocation.voidedAt, invoiceNumber: invoice.number }).from(collectionAllocation).innerJoin(invoice, eq(invoice.id, collectionAllocation.invoiceId)).where(eq(collectionAllocation.collectionId, id));
    return { ...h.c, customerName: h.customerName, allocations };
  }

  async create(input: CollectionInput) {
    await this.c.assertCustomer(input.customerId);
    const id = newId();
    const number = await this.c.nextNumber(SALES_ENTITIES.collection);
    const currency = (await this.c.company()).baseCurrency;
    await this.db.q.insert(collection).values({
      id, companyId: this.db.companyId, number, customerId: input.customerId, docDate: input.docDate, method: input.method, reference: input.reference ?? null, currency,
      amount: input.amount, allocated: '0', unallocated: input.amount, bankAccountId: input.bankAccountId ?? null, notes: input.notes ?? null, postedBy: this.db.ctx.userId, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    await this.allocate(id, input.allocations, input.docDate);
    const col = await this.get(id);
    await this.events.publish(CollectionPosted, { aggregateId: id, payload: { collectionId: id, number, customerId: input.customerId, docDate: input.docDate, method: input.method,
      amount: dec(input.amount).toString(), currency, allocations: input.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: dec(a.amount).toString() })), unallocated: dec(col.unallocated).toString(), bankAccountId: input.bankAccountId ?? null } });
    return col;
  }

  async apply(id: string, allocations: CollectionInput['allocations']) {
    const col = await this.get(id);
    if (col.status !== 'posted') throw new DomainError('NOT_POSTED', 'El cobro está anulado', 'business_rule');
    await this.allocate(id, allocations, await this.c.today());
    return this.get(id);
  }

  async void(id: string, reason: string) {
    const col = await this.get(id);
    if (col.status !== 'posted') throw new DomainError('NOT_POSTED', 'El cobro ya está anulado', 'business_rule');
    for (const a of col.allocations.filter((x) => !x.voidedAt)) {
      const [inv] = await this.db.q.select().from(invoice).where(eq(invoice.id, a.invoiceId)).for('update');
      const paid = dec(inv!.paidAmount).minus(a.amount);
      const balance = dec(inv!.balance).plus(a.amount);
      await this.db.q.update(invoice).set({ paidAmount: paid.toString(), balance: balance.toString(), paymentStatus: status(inv!.total, paid.plus(inv!.creditedAmount)) }).where(eq(invoice.id, a.invoiceId));
      await this.db.q.update(collectionAllocation).set({ voidedAt: new Date().toISOString() }).where(eq(collectionAllocation.id, a.id));
    }
    await this.db.q.update(collection).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(collection.id, id));
    await this.events.publish(CollectionVoided, { aggregateId: id, payload: { collectionId: id, number: col.number, reason } });
    return this.get(id);
  }

  private async allocate(collectionId: string, allocations: CollectionInput['allocations'], date: string) {
    if (!allocations.length) return;
    const [col] = await this.db.q.select().from(collection).where(eq(collection.id, collectionId)).for('update');
    const invoices = await this.db.q.select().from(invoice).where(and(inArray(invoice.id, allocations.map((a) => a.invoiceId)), eq(invoice.status, 'posted'))).for('update');
    if (invoices.length !== new Set(allocations.map((a) => a.invoiceId)).size || invoices.length !== allocations.length) throw new DomainError('INVALID_INVOICE', 'Alguna factura no existe, no está emitida o está repetida', 'validation');
    let sum = dec(0);
    for (const a of allocations) {
      const inv = invoices.find((i) => i.id === a.invoiceId)!;
      if (inv.customerId !== col!.customerId) throw new DomainError('WRONG_CUSTOMER', 'La factura es de otro cliente', 'validation');
      if (dec(a.amount).lessThanOrEqualTo(0)) throw new DomainError('INVALID_AMOUNT', 'Los montos aplicados deben ser positivos', 'validation');
      if (dec(a.amount).greaterThan(inv.balance)) throw new DomainError('OVERPAYMENT', `El monto aplicado supera el saldo de la factura ${inv.number} (${dec(inv.balance).toFixed(2)})`, 'business_rule');
      sum = sum.plus(a.amount);
    }
    if (sum.greaterThan(col!.unallocated)) throw new DomainError('ALLOCATION_EXCEEDS_PAYMENT', 'Lo aplicado supera el monto disponible del cobro', 'business_rule');
    for (const a of allocations) {
      const inv = invoices.find((i) => i.id === a.invoiceId)!;
      const paid = dec(inv.paidAmount).plus(a.amount);
      const balance = dec(inv.balance).minus(a.amount);
      await this.db.q.update(invoice).set({ paidAmount: paid.toString(), balance: balance.toString(), paymentStatus: balance.isZero() ? 'paid' : 'partial' }).where(eq(invoice.id, inv.id));
      await this.db.q.insert(collectionAllocation).values({ id: newId(), companyId: this.db.companyId, collectionId, invoiceId: inv.id, amount: a.amount, allocatedAt: date, createdBy: this.db.ctx.userId });
    }
    await this.db.q.update(collection).set({ allocated: dec(col!.allocated).plus(sum).toString(), unallocated: dec(col!.unallocated).minus(sum).toString() }).where(eq(collection.id, collectionId));
  }

  // ---------- reports ----------
  async aging(asOf?: string) {
    const date = asOf ?? (await this.c.today());
    const rows = await this.db.q.select({ id: invoice.id, customerId: invoice.customerId, customerName: coreTables.party.legalName, number: invoice.number, dueDate: invoice.dueDate, balance: invoice.balance })
      .from(invoice).innerJoin(coreTables.party, eq(coreTables.party.id, invoice.customerId))
      .where(and(eq(invoice.companyId, this.db.companyId), eq(invoice.status, 'posted'), gt(invoice.balance, '0'), sql`${invoice.docDate} <= ${date}`)).orderBy(asc(invoice.dueDate));
    const advances = await this.db.q.select({ customerId: collection.customerId, amount: sql<string>`sum(${collection.unallocated})` }).from(collection)
      .where(and(eq(collection.companyId, this.db.companyId), eq(collection.status, 'posted'), gt(collection.unallocated, '0'))).groupBy(collection.customerId);
    const credits = await this.db.q.select({ customerId: creditNote.customerId, amount: sql<string>`sum(${creditNote.unapplied})` }).from(creditNote)
      .where(and(eq(creditNote.companyId, this.db.companyId), eq(creditNote.status, 'posted'), gt(creditNote.unapplied, '0'))).groupBy(creditNote.customerId);
    const map = new Map<string, { customerId: string; customerName: string; buckets: Record<string, string>; total: string; credit: string }>();
    for (const r of rows) {
      const c = map.get(r.customerId) ?? { customerId: r.customerId, customerName: r.customerName, buckets: Object.fromEntries(BUCKETS.map((b) => [b, '0.00'])), total: '0.00', credit: '0.00' };
      const b = bucket(r.dueDate, date);
      c.buckets[b] = dec(c.buckets[b]!).plus(r.balance).toFixed(2);
      c.total = dec(c.total).plus(r.balance).toFixed(2);
      map.set(r.customerId, c);
    }
    for (const x of [...advances, ...credits]) { const c = map.get(x.customerId); if (c) c.credit = dec(c.credit).plus(x.amount).toFixed(2); }
    const customers = [...map.values()].sort((a, b) => dec(b.total).comparedTo(a.total));
    const totals = Object.fromEntries(BUCKETS.map((b) => [b, customers.reduce((a, c) => a.plus(c.buckets[b]!), dec(0)).toFixed(2)]));
    return { asOf: date, customers, totals: { ...totals, total: customers.reduce((a, c) => a.plus(c.total), dec(0)).toFixed(2) } };
  }

  async statement(customerId: string) {
    const invs = await this.db.q.select({ id: invoice.id, date: invoice.docDate, ref: invoice.number, amount: invoice.total }).from(invoice).where(and(eq(invoice.customerId, customerId), eq(invoice.status, 'posted')));
    const cns = await this.db.q.select({ id: creditNote.id, date: creditNote.docDate, ref: creditNote.number, amount: creditNote.total }).from(creditNote).where(and(eq(creditNote.customerId, customerId), eq(creditNote.status, 'posted')));
    const cols = await this.db.q.select({ id: collection.id, date: collection.docDate, ref: collection.number, amount: collection.amount }).from(collection).where(and(eq(collection.customerId, customerId), eq(collection.status, 'posted')));
    const items = [
      ...invs.map((i) => ({ ...i, kind: 'invoice', debit: dec(i.amount).toFixed(2), credit: '0.00' })),
      ...cns.map((i) => ({ ...i, kind: 'credit_note', debit: '0.00', credit: dec(i.amount).toFixed(2) })),
      ...cols.map((i) => ({ ...i, kind: 'collection', debit: '0.00', credit: dec(i.amount).toFixed(2) })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    let bal = dec(0);
    return items.map((i) => { bal = bal.plus(i.debit).minus(i.credit); return { ...i, balance: bal.toFixed(2) }; });
  }

  async openItems(customerId: string) {
    const invs = await this.db.q.select({ id: invoice.id, number: invoice.number, dueDate: invoice.dueDate, balance: invoice.balance }).from(invoice)
      .where(and(eq(invoice.customerId, customerId), eq(invoice.status, 'posted'), gt(invoice.balance, '0'))).orderBy(asc(invoice.dueDate));
    const advances = await this.db.q.select({ id: collection.id, number: collection.number, unallocated: collection.unallocated }).from(collection)
      .where(and(eq(collection.customerId, customerId), eq(collection.status, 'posted'), gt(collection.unallocated, '0')));
    return { invoices: invs, advances, openBalance: await this.c.openBalance(customerId) };
  }
}
