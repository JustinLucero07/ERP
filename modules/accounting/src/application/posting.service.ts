import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { coreTables, DbService, FinanceService, matchesLogic, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { dec, DomainError } from '@erp/kernel';
import type { DomainEvent } from '@erp/module-sdk';
import type { SupplierInvoicePosted, SupplierPaymentPosted } from '@erp/purchasing/contracts';
import type { CollectionPosted, CreditNoteIssued, DebitNoteIssued, SalesInvoiceIssued } from '@erp/sales/contracts';
import type { z } from 'zod';
import { VOID_EVENTS } from '../domain/default-rules.js';
import { buildEntryLines, expandRule, type PostingDoc, type ResolveContext, type ResolvedLine, ROUNDING_TOLERANCE, ruleApplies, type RuleDefinition, type Values } from '../domain/posting.js';
import { ChartService } from './chart.service.js';
import { JournalService } from './journal.service.js';
import { PeriodsService } from './periods.service.js';

type P<T extends { schema: z.ZodType }> = z.infer<T['schema']>;

/** Event types the posting engine understands (adapters below) — also the list offered in the rule editor. */
export const POSTABLE_EVENTS: Record<string, string> = {
  'sales.invoice.issued': 'Factura de venta emitida',
  'sales.credit_note.issued': 'Nota de crédito emitida',
  'sales.debit_note.issued': 'Nota de débito emitida',
  'sales.payment.received': 'Cobro registrado',
  'purchasing.invoice.posted': 'Factura de proveedor contabilizada',
  'purchasing.payment.posted': 'Pago a proveedor',
  'inventory.movement.posted': 'Movimiento de inventario',
  'banking.movement.posted': 'Movimiento bancario',
  'payroll.payroll_run.approved': 'Rol de pagos aprobado',
  'payroll.payment.posted': 'Pago del rol de pagos',
  'banking.transfer.posted': 'Transferencia entre cuentas',
};

/**
 * Translates business events into journal entries using the company's posting rules and account matrix.
 * Runs as a SYNC subscriber: the entry commits (or fails) together with the business document.
 */
@Injectable()
export class PostingService {
  private readonly logger = new Logger('Accounting');

  constructor(
    private readonly db: DbService,
    private readonly chart: ChartService,
    private readonly journal: JournalService,
    private readonly periods: PeriodsService,
    private readonly finance: FinanceService,
    private readonly ports: PortRegistryService,
  ) {}

  /** Posts every applicable rule for the event. Idempotent per (event, rule). Returns the ids of the entries created. */
  async handle(event: DomainEvent): Promise<string[]> {
    if (VOID_EVENTS[event.type]) return this.reverseFor(event);
    if (event.type === 'accounting.reversal.requested') {
      const p = event.payload as { sourceEntity: string; sourceId: string; eventTypes: string[]; reason: string };
      return this.reverseEntries(event, p.sourceEntity, p.sourceId, p.eventTypes, p.reason);
    }
    // generic request: the normalized document comes in the payload and the rules are those of its own eventType
    const generic = event.type === 'accounting.posting.requested' ? (event.payload as PostingDoc & { currency?: string }) : null;
    const adapter = ADAPTERS[event.type];
    if (!adapter && !generic) return [];
    const rules = await this.chart.activeRules(generic ? generic.eventType : event.type);
    if (!rules.length) return [];
    const doc = generic
      ? { ...generic, currency: generic.currency ?? (await this.baseCurrency()), rate: generic.currency ? await this.rate(generic.currency, generic.date) : '1', collections: generic.collections ?? {} }
      : await adapter!(this, event.payload as never);
    if (!doc) return [];
    const created: string[] = [];
    for (const rule of rules) {
      const def = rule.definition as RuleDefinition;
      if (!ruleApplies(doc, def, matchesLogic as never)) continue;
      if (await this.journal.existsForEvent(event.id, rule.id)) continue;
      let drafts;
      try {
        drafts = expandRule(doc, def, matchesLogic as never);
      } catch (e) {
        throw new DomainError('POSTING_RULE_ERROR', `Regla contable «${rule.name}»: ${(e as Error).message}`, 'business_rule');
      }
      if (!drafts.length) continue;
      const resolved: ResolvedLine[] = [];
      for (const d of drafts) resolved.push({ ...d, accountId: d.accountId ?? (await this.resolveAccount(d.role!, d.ctx)) });
      const base = await this.journal.baseCurrency();
      const { lines, difference } = buildEntryLines(resolved, doc.rate, 2, doc.currency !== base);
      if (!lines.length) continue;
      if (!difference.isZero()) {
        if (difference.abs().gt(ROUNDING_TOLERANCE)) {
          throw new DomainError('ENTRY_UNBALANCED', `La regla contable «${rule.name}» genera un asiento descuadrado por ${difference.toFixed(2)}: revise la regla`, 'business_rule');
        }
        lines.push({ accountId: await this.resolveAccount('rounding', {}), role: 'rounding', side: difference.isNegative() ? 'debit' : 'credit', amount: difference.abs().toFixed(2),
          amountCurrency: null, description: 'Diferencia de redondeo', partyId: null, ctx: {} });
      }
      const id = await this.journal.create({
        entryDate: doc.date, description: fillHeader(def.description, doc.header) || rule.name, kind: 'auto',
        currency: doc.currency, exchangeRate: doc.rate, branchId: doc.header.branchId ?? null, partyId: doc.header.partyId ?? null,
        source: { entity: doc.sourceEntity, id: doc.sourceId, number: doc.sourceNumber, eventId: event.id, eventType: generic ? generic.eventType : event.type, ruleId: rule.id },
        lines: lines.map((l) => ({
          accountId: l.accountId, debit: l.side === 'debit' ? l.amount : '0', credit: l.side === 'credit' ? l.amount : '0', description: l.description, partyId: l.partyId,
          amountCurrency: l.amountCurrency, role: l.role, branchId: l.ctx.branchId ?? null,
        })),
      }, true);
      created.push(id);
    }
    return created;
  }

  /** `*.voided`: reverse the entries the original document produced (never deletes anything). */
  private async reverseFor(event: DomainEvent): Promise<string[]> {
    const conf = VOID_EVENTS[event.type]!;
    const sourceId = (event.payload as Record<string, string>)[conf.idField];
    if (!sourceId) return [];
    return this.reverseEntries(event, conf.sourceEntity, sourceId, conf.originEvents, (event.payload as { reason?: string }).reason ?? 'Documento anulado');
  }

  private async reverseEntries(event: DomainEvent, sourceEntity: string, sourceId: string, eventTypes: string[], reason: string): Promise<string[]> {
    // entries of a generic request are recorded with the business event type they stand for
    const entries = await this.journal.reversibleEntries(sourceEntity, sourceId, [...eventTypes, 'accounting.posting.requested']);
    const date = await this.periods.today();
    const out: string[] = [];
    for (const e of entries) out.push(await this.journal.reverse(e.id, date, reason, { eventId: event.id, eventType: event.type }));
    return out;
  }

  /** Most specific mapping wins: product → category → tax → tax kind → party → bank account → payment method → warehouse → branch → default. */
  async resolveAccount(role: string, ctx: ResolveContext): Promise<string> {
    const maps = await this.chart.mappings();
    const find = (scopeType: string, scopeId: string | null | undefined) =>
      scopeId ? maps.find((m) => m.role === role && m.scopeType === scopeType && m.scopeId === scopeId)?.accountId : undefined;
    const id = find('product', ctx.productId) ?? find('product_category', ctx.categoryId) ?? find('tax', ctx.taxId) ?? find('tax', ctx.taxKind ? `kind:${ctx.taxKind}` : null)
      ?? find('party', ctx.partyId) ?? find('bank_account', ctx.bankAccountId) ?? find('payment_method', ctx.paymentMethod) ?? find('warehouse', ctx.warehouseId)
      ?? find('branch', ctx.branchId) ?? maps.find((m) => m.role === role && m.scopeType === 'default')?.accountId;
    if (!id) {
      throw new DomainError('ACCOUNT_MAPPING_MISSING', `Falta configurar la cuenta contable de «${await this.chart.roleName(role)}» en la matriz contable (Contabilidad › Matriz contable)`, 'business_rule', { role });
    }
    return id;
  }

  // ---------- helpers used by adapters ----------

  baseCurrency() { return this.journal.baseCurrency(); }

  async rate(currency: string, date: string) {
    const base = await this.journal.baseCurrency();
    if (currency === base) return '1';
    return (await this.finance.effectiveRate(currency, base, date)).rate;
  }

  partyName(id: string | null | undefined) {
    if (!id) return Promise.resolve(null);
    return this.db.memo(`acc:party:${id}`, async () => {
      const [p] = await this.db.q.select({ n: coreTables.party.legalName }).from(coreTables.party).where(eq(coreTables.party.id, id));
      return p?.n ?? null;
    });
  }

  async taxKinds(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db.q.select({ id: coreTables.tax.id, kind: coreTables.tax.kind }).from(coreTables.tax).where(inArray(coreTables.tax.id, ids));
    return new Map(rows.map((r) => [r.id, r.kind]));
  }

  /** product id -> category id (empty when inventory is not active for the company). */
  async categories(productIds: Array<string | null | undefined>): Promise<Map<string, string | null>> {
    const ids = [...new Set(productIds.filter((x): x is string => Boolean(x)))];
    if (!ids.length) return new Map();
    try {
      const inventory = await this.ports.resolve(InventoryPortToken);
      return new Map((await inventory.getProducts(ids)).map((p) => [p.id, p.categoryId]));
    } catch {
      return new Map();
    }
  }

  async warehouseBranches(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db.q.select({ id: coreTables.warehouse.id, branchId: coreTables.warehouse.branchId }).from(coreTables.warehouse).where(inArray(coreTables.warehouse.id, ids));
    return new Map(rows.map((r) => [r.id, r.branchId]));
  }

  // ---------- re-posting from the event history ----------

  /**
   * Re-plays the company's events of a date range (e.g. accounting was enabled after operating for a while, or a rule was
   * fixed). Already posted (event, rule) pairs are skipped; each event runs in its own transaction so one failure does
   * not stop the rest.
   */
  async repost(from: string, to: string) {
    const types = [...Object.keys(ADAPTERS), ...Object.keys(VOID_EVENTS)];
    const rows = await this.db.q.select().from(coreTables.outboxEvent)
      .where(and(eq(coreTables.outboxEvent.companyId, this.db.companyId), inArray(coreTables.outboxEvent.type, types),
        gte(coreTables.outboxEvent.occurredAt, `${from}T00:00:00Z`), lt(coreTables.outboxEvent.occurredAt, sql`(${to}::date + 1)::timestamptz`)))
      .orderBy(asc(coreTables.outboxEvent.occurredAt));
    const result = { events: rows.length, entries: 0, failed: [] as Array<{ eventId: string; type: string; error: string }> };
    for (const r of rows) {
      const event: DomainEvent = { id: r.id, type: r.type, version: r.version, companyId: r.companyId, aggregateType: r.aggregateType, aggregateId: r.aggregateId,
        payload: r.payload, occurredAt: r.occurredAt, userId: r.userId, requestId: r.requestId };
      try {
        const ids = await this.db.runIsolated(this.db.ctx, () => this.handle(event));
        result.entries += ids.length;
      } catch (e) {
        result.failed.push({ eventId: r.id, type: r.type, error: (e as Error).message });
      }
    }
    this.logger.log(`Re-contabilización ${from}..${to}: ${result.events} eventos, ${result.entries} asientos, ${result.failed.length} errores`);
    return result;
  }
}

function fillHeader(template: string, header: Values) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => header[k] ?? '').replace(/\s+·\s*$/, '').trim();
}

// ---------------------------------------------------------------------------------------------
// Adapters: business event payload -> normalized accounting document
// ---------------------------------------------------------------------------------------------

type Adapter = (svc: PostingService, payload: never) => Promise<PostingDoc | null>;

async function salesDoc(svc: PostingService, kind: 'invoice' | 'credit_note' | 'debit_note', id: string, partyId: string, snap: P<typeof SalesInvoiceIssued>['snapshot'], eventType: string): Promise<PostingDoc> {
  const cats = await svc.categories(snap.lines.map((l) => l.productId));
  return {
    eventType, date: snap.date, currency: snap.currency, rate: await svc.rate(snap.currency, snap.date),
    sourceEntity: `sales.${kind}`, sourceId: id, sourceNumber: snap.number,
    header: { number: snap.number, partyId, partyName: snap.customer.legalName, branchId: snap.branch.id ?? null, total: snap.total, subtotal: snap.subtotal,
      taxTotal: snap.taxTotal, discount: snap.discount, paymentMethod: snap.payments[0]?.method ?? null },
    collections: {
      lines: snap.lines.map((l) => ({ subtotal: l.subtotal, productId: l.productId ?? null, categoryId: l.productId ? cats.get(l.productId) ?? null : null, description: l.description, code: l.code })),
      taxes: snap.taxes.map((t) => ({ amount: t.amount, base: t.base, taxId: t.taxId, taxKind: t.kind, code: t.code })),
    },
  };
}

export const ADAPTERS: Record<string, Adapter> = {
  'sales.invoice.issued': (svc, p: P<typeof SalesInvoiceIssued>) => salesDoc(svc, 'invoice', p.invoiceId, p.customerId, p.snapshot, 'sales.invoice.issued'),
  'sales.credit_note.issued': (svc, p: P<typeof CreditNoteIssued>) => salesDoc(svc, 'credit_note', p.creditNoteId, p.customerId, p.snapshot, 'sales.credit_note.issued'),
  'sales.debit_note.issued': (svc, p: P<typeof DebitNoteIssued>) => salesDoc(svc, 'debit_note', p.debitNoteId, p.customerId, p.snapshot, 'sales.debit_note.issued'),

  'sales.payment.received': async (svc, p: P<typeof CollectionPosted>) => ({
    eventType: 'sales.payment.received', date: p.docDate, currency: p.currency, rate: await svc.rate(p.currency, p.docDate),
    sourceEntity: 'sales.collection', sourceId: p.collectionId, sourceNumber: p.number,
    header: { number: p.number, partyId: p.customerId, partyName: await svc.partyName(p.customerId), amount: p.amount, unallocated: p.unallocated,
      paymentMethod: p.method, bankAccountId: p.bankAccountId ?? null },
    collections: { allocations: p.allocations.map((a) => ({ amount: a.amount, invoiceId: a.invoiceId })) },
  }),

  'purchasing.invoice.posted': async (svc, p: P<typeof SupplierInvoicePosted>) => {
    const cats = await svc.categories(p.lines.map((l) => l.productId));
    const kinds = await svc.taxKinds(p.taxes.map((t) => t.taxId));
    const rate = dec(p.exchangeRate || 1);
    return {
      eventType: 'purchasing.invoice.posted', date: p.docDate, currency: p.currency, rate: rate.toString(),
      sourceEntity: 'purchasing.invoice', sourceId: p.invoiceId, sourceNumber: p.supplierNumber,
      header: { number: p.supplierNumber, internalNumber: p.number, partyId: p.supplierId, partyName: await svc.partyName(p.supplierId), branchId: p.branchId ?? null,
        total: p.total, subtotal: p.subtotal, taxTotal: p.taxTotal, balance: p.balance ?? p.total, withholdingTotal: p.withholdingTotal ?? '0' },
      collections: {
        lines: p.lines.map((l) => {
          const received = Boolean(l.receiptLineId);
          // the receipt entered the stock at its base-currency cost; express it in document currency for the rule
          const receivedValue = received ? (l.receivedCost ? dec(l.receivedCost).dividedBy(rate) : dec(l.subtotal)) : dec(0);
          return { subtotal: l.subtotal, received: received ? 'yes' : 'no', receivedValue: receivedValue.toDecimalPlaces(6).toString(),
            variance: received ? dec(l.subtotal).minus(receivedValue).toDecimalPlaces(6).toString() : '0', productId: l.productId, categoryId: l.productId ? cats.get(l.productId) ?? null : null };
        }),
        taxes: p.taxes.map((t) => ({ amount: t.amount, base: t.base, taxId: t.taxId, taxKind: kinds.get(t.taxId) ?? null, code: t.code })),
        withholdings: (p.withholdings ?? []).map((w) => ({ amount: w.amount, base: w.base, taxId: w.taxId, taxKind: w.kind, code: w.code })),
      },
    };
  },

  'purchasing.payment.posted': async (svc, p: P<typeof SupplierPaymentPosted>) => ({
    eventType: 'purchasing.payment.posted', date: p.docDate, currency: p.currency, rate: await svc.rate(p.currency, p.docDate),
    sourceEntity: 'purchasing.payment', sourceId: p.paymentId, sourceNumber: p.number,
    header: { number: p.number, partyId: p.supplierId, partyName: await svc.partyName(p.supplierId), amount: p.amount, unallocated: p.unallocated,
      paymentMethod: p.method, bankAccountId: p.bankAccountId ?? null },
    collections: { allocations: p.allocations.map((a) => ({ amount: a.amount, invoiceId: a.invoiceId })) },
  }),

  'inventory.movement.posted': async (svc, p: { sourceEntity: string; sourceId: string; sourceNumber: string | null; date: string; reason: string; detail?: string | null;
    moves: Array<{ productId: string; warehouseId: string; totalCost: string; affectsValuation: boolean }> }) => {
    const moves = p.moves.filter((m) => m.affectsValuation && !dec(m.totalCost).isZero());
    if (!moves.length) return null;
    const cats = await svc.categories(moves.map((m) => m.productId));
    const branches = await svc.warehouseBranches([...new Set(moves.map((m) => m.warehouseId))]);
    return {
      eventType: 'inventory.movement.posted', date: p.date, currency: await svc.baseCurrency(), rate: '1',
      sourceEntity: p.sourceEntity, sourceId: p.sourceId, sourceNumber: p.sourceNumber,
      header: { number: p.sourceNumber ?? '', reason: p.reason, detail: p.detail ?? null, branchId: branches.get(moves[0]!.warehouseId) ?? null },
      collections: {
        moves: moves.map((m) => ({ amount: m.totalCost, productId: m.productId, categoryId: cats.get(m.productId) ?? null, warehouseId: m.warehouseId, branchId: branches.get(m.warehouseId) ?? null })),
      },
    };
  },

  'banking.movement.posted': async (svc, p: { movementId: string; number: string; date: string; currency: string; bankAccountId: string; amount: string;
    counterpartAccountId: string | null; description: string; partyId?: string | null; branchId?: string | null; kind: string }) => {
    if (!p.counterpartAccountId) return null; // payments and collections are accounted from their own events
    return {
      eventType: 'banking.movement.posted', date: p.date, currency: p.currency, rate: await svc.rate(p.currency, p.date),
      sourceEntity: 'banking.movement', sourceId: p.movementId, sourceNumber: p.number,
      header: { number: p.number, amount: p.amount, bankAccountId: p.bankAccountId, counterpartAccountId: p.counterpartAccountId, description: p.description,
        partyId: p.partyId ?? null, partyName: await svc.partyName(p.partyId), branchId: p.branchId ?? null, kind: p.kind },
      collections: {},
    };
  },

  'payroll.payroll_run.approved': async (svc, p: { runId: string; number: string; kind: string; periodEnd: string; currency: string; net: string;
    concepts: Array<{ code: string; name: string; kind: string; amount: string; debitRole: string | null; creditRole: string | null; branchId: string }> }) => ({
    eventType: 'payroll.payroll_run.approved', date: p.periodEnd, currency: p.currency, rate: await svc.rate(p.currency, p.periodEnd),
    sourceEntity: 'payroll.run', sourceId: p.runId, sourceNumber: p.number,
    header: { number: p.number, net: p.net, description: `Rol de pagos ${p.number}`, kind: p.kind },
    collections: {
      concepts: p.concepts.map((c) => ({ amount: c.amount, code: c.code, name: c.name, kind: c.kind, debitRole: c.debitRole ?? '', creditRole: c.creditRole ?? '', branchId: c.branchId })),
    },
  }),

  'payroll.payment.posted': async (svc, p: { runId: string; number: string; date: string; currency: string; amount: string; method: string; bankAccountId: string | null }) => ({
    eventType: 'payroll.payment.posted', date: p.date, currency: p.currency, rate: await svc.rate(p.currency, p.date),
    sourceEntity: 'payroll.run', sourceId: p.runId, sourceNumber: p.number,
    header: { number: p.number, amount: p.amount, paymentMethod: p.method, bankAccountId: p.bankAccountId },
    collections: {},
  }),

  'banking.transfer.posted': async (svc, p: { transferId: string; number: string; date: string; currency: string; fromBankAccountId: string; toBankAccountId: string; amount: string; description: string }) => ({
    eventType: 'banking.transfer.posted', date: p.date, currency: p.currency, rate: await svc.rate(p.currency, p.date),
    sourceEntity: 'banking.transfer', sourceId: p.transferId, sourceNumber: p.number,
    header: { number: p.number, amount: p.amount, description: p.description },
    collections: { moves: [{ bankAccountId: p.toBankAccountId, amount: p.amount }, { bankAccountId: p.fromBankAccountId, amount: dec(p.amount).negated().toString() }] },
  }),
};

