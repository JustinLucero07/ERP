import { Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import {
  calculateLine, coreTables, DbService, FinanceService, type LineResult, NumberingService, PartiesService, PermissionService, PortRegistryService, summarizeLines,
} from '@erp/core';
import { dec, DomainError, todayIn } from '@erp/kernel';
import { type InventoryPort, InventoryPortToken } from '@erp/inventory/contracts';
import type { FiscalDocumentSnapshot } from '../contracts/index.js';
import { assertCreditAvailable, pickPrice } from '../domain/pricing.js';
import { customerProfile, invoice, priceList, priceListItem } from '../infrastructure/schema.js';

export interface SalesLineInput { qty: string; unitPrice: string; discountPct?: string | null; taxIds?: string[] | null }
type Tax = typeof coreTables.tax.$inferSelect;

@Injectable()
export class SalesCommon {
  constructor(
    readonly db: DbService,
    readonly numbering: NumberingService,
    private readonly permissions: PermissionService,
    private readonly ports: PortRegistryService,
    readonly parties: PartiesService,
    private readonly finance: FinanceService,
  ) {}

  inventory(): Promise<InventoryPort> { return this.ports.resolve(InventoryPortToken); }

  company() {
    return this.db.memo(`sales-company:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select().from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return { baseCurrency: c!.baseCurrency, timezone: c!.timezone, decimals: Number((c!.settings as { amountDecimals?: number }).amountDecimals ?? 2), legalName: c!.legalName, tradeName: c!.tradeName };
    });
  }

  async customerEmail(partyId: string): Promise<string | null> { return (await this.parties.get(partyId)).email ?? null; }
  async today() { return todayIn((await this.company()).timezone); }

  addDays(date: string, days: number) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  async assertCustomer(partyId: string) {
    const p = await this.parties.get(partyId).catch(() => null);
    if (!p || !p.roles.includes('customer')) throw new DomainError('NOT_A_CUSTOMER', 'El tercero no es un cliente', 'validation', { issues: [{ path: 'customerId', message: 'No es cliente' }] });
    if (p.status === 'blocked') throw new DomainError('CUSTOMER_BLOCKED', `El cliente ${p.legalName} está bloqueado`, 'business_rule');
    const [profile] = await this.db.q.select().from(customerProfile).where(eq(customerProfile.partyId, partyId));
    return { party: p, paymentTermsDays: profile?.paymentTermsDays ?? 0, creditLimit: profile?.creditLimit ?? null, priceListId: profile?.priceListId ?? null };
  }

  async exchangeRate(currency: string, date: string) {
    const { baseCurrency } = await this.company();
    return currency === baseCurrency ? '1' : (await this.finance.effectiveRate(currency, baseCurrency, date)).rate;
  }

  async taxes(ids: string[]): Promise<Tax[]> {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const rows = await this.db.q.select().from(coreTables.tax).where(and(inArray(coreTables.tax.id, unique), isNull(coreTables.tax.deletedAt)));
    if (rows.length !== unique.length) throw new DomainError('VALIDATION', 'Algún impuesto no existe', 'validation', { issues: [{ path: 'lines', message: 'Impuesto inválido' }] });
    return rows;
  }

  /** Prices lines (several taxes per line, ICE before IVA) and returns per-line results and totals. */
  async price(lines: SalesLineInput[]) {
    const { decimals } = await this.company();
    const taxes = await this.taxes(lines.flatMap((l) => l.taxIds ?? []));
    const results: LineResult[] = lines.map((l) => calculateLine({
      qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct ?? 0,
      taxes: (l.taxIds ?? []).map((id) => {
        const t = taxes.find((x) => x.id === id)!;
        return { taxId: t.id, code: t.code, rate: t.rate, includedInPrice: t.isIncludedInPrice, kind: t.kind, calcBase: t.calcBase };
      }),
    }, decimals));
    return { lines: results, totals: summarizeLines(results, decimals), taxes };
  }

  /** List price for a customer (their list, else the default list), else the product's sale price × unit factor. */
  async resolvePrice(customerId: string | null, productId: string, uomId: string, qty: string) {
    let listId: string | null = null;
    if (customerId) listId = (await this.db.q.select({ id: customerProfile.priceListId }).from(customerProfile).where(eq(customerProfile.partyId, customerId)))[0]?.id ?? null;
    listId ??= (await this.db.q.select({ id: priceList.id }).from(priceList).where(and(eq(priceList.companyId, this.db.companyId), eq(priceList.isDefault, true), eq(priceList.isActive, true))))[0]?.id ?? null;
    if (listId) {
      const items = await this.db.q.select().from(priceListItem).where(and(eq(priceListItem.priceListId, listId), eq(priceListItem.productId, productId)));
      const p = pickPrice(items, uomId, qty);
      if (p !== null) return { price: p, source: 'list' as const, priceListId: listId };
    }
    const [product] = await (await this.inventory()).getProducts([productId]);
    const factor = product?.uoms.find((u) => u.uomId === uomId)?.factor ?? '1';
    const salePrice = (await this.db.q.execute<{ sale_price: string | null }>(sql`select sale_price from inventory.product where id = ${productId}`)).rows[0]?.sale_price;
    return { price: salePrice ? dec(salePrice).times(factor).toDecimalPlaces(6).toString() : '0', source: 'product' as const, priceListId: null };
  }

  async openBalance(customerId: string): Promise<string> {
    const [r] = await this.db.q.select({ v: sql<string>`coalesce(sum(${invoice.balance}), 0)` }).from(invoice)
      .where(and(eq(invoice.customerId, customerId), eq(invoice.status, 'posted'), gt(invoice.balance, '0')));
    return r?.v ?? '0';
  }

  /** Credit limit check; users with sales.credit.override may sell over the limit. */
  async checkCredit(customerId: string, amount: string, onCredit: boolean) {
    if (!onCredit) return;
    const c = await this.assertCustomer(customerId);
    if (await this.permissions.can('sales.credit.override')) return;
    assertCreditAvailable(c.creditLimit, await this.openBalance(customerId), amount, onCredit);
  }

  async nextNumber(entity: string, branchId?: string, date?: string) {
    const type = await this.numbering.typeForEntity(entity);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de este documento en Personalización › Documentos', 'business_rule');
    return (await this.numbering.next(type.id, { branchId, date })).number;
  }

  async warehouse(warehouseId: string) {
    const [w] = await this.db.q.select().from(coreTables.warehouse).where(and(eq(coreTables.warehouse.id, warehouseId), isNull(coreTables.warehouse.deletedAt)));
    if (!w) throw new DomainError('VALIDATION', 'Bodega inexistente', 'validation', { issues: [{ path: 'warehouseId', message: 'Bodega inexistente' }] });
    return w;
  }

  assertScope(permission: string, target: { branchId?: string; warehouseId?: string }) { return this.permissions.assertCan(permission, target); }
  can(permission: string) { return this.permissions.can(permission); }

  /** Builds the fiscal snapshot carried by `sales.invoice.issued` / `sales.credit_note.issued`. */
  async snapshot(input: {
    kind: 'invoice' | 'credit_note' | 'debit_note'; documentId: string; number: string; date: string; dueDate: string | null; currency: string; branchId: string; customerId: string;
    subtotal: string; discount: string; taxTotal: string; total: string; paymentMethod: string; paymentTermsDays: number;
    lines: Array<{ id: string; productId?: string | null; code: string | null; description: string; qty: string; unitPrice: string; discount: string; subtotal: string }>;
    lineTaxes: Array<{ lineId: string | null; taxId: string; code: string; rate: string; base: string; amount: string }>;
    modifies: FiscalDocumentSnapshot['modifies']; reason: string | null;
  }): Promise<FiscalDocumentSnapshot> {
    const [b] = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.id, input.branchId));
    const customer = await this.parties.get(input.customerId);
    const addr = customer.addresses.find((a) => a.isDefault) ?? customer.addresses[0];
    const taxes = await this.taxes(input.lineTaxes.map((t) => t.taxId));
    const withLoc = (t: (typeof input.lineTaxes)[number]) => {
      const def = taxes.find((x) => x.id === t.taxId)!;
      return { taxId: t.taxId, code: t.code, kind: def.kind, rate: dec(t.rate).toString(), base: dec(t.base).toFixed(2), amount: dec(t.amount).toFixed(2), locData: def.locData };
    };
    const money = (v: string) => dec(v).toFixed(2);
    return {
      documentId: input.documentId, kind: input.kind, number: input.number, date: input.date, dueDate: input.dueDate, currency: input.currency,
      branch: { id: b!.id, code: b!.code, name: b!.name, address: (b!.address as { line1?: string }).line1 ?? null },
      customer: { partyId: customer.id, idType: customer.idType, idNumber: customer.idNumber, legalName: customer.legalName, email: customer.email, address: addr?.line1 ?? null, phone: customer.phone },
      subtotal: money(input.subtotal), discount: money(input.discount), taxTotal: money(input.taxTotal), total: money(input.total),
      lines: input.lines.map((l) => ({
        productId: l.productId ?? null, code: l.code ?? 'S/C', description: l.description, qty: dec(l.qty).toString(), unitPrice: dec(l.unitPrice).toString(), discount: money(l.discount), subtotal: money(l.subtotal),
        taxes: input.lineTaxes.filter((t) => t.lineId === l.id).map(withLoc),
      })),
      taxes: input.lineTaxes.filter((t) => t.lineId === null).map(withLoc),
      payments: [{ method: input.paymentMethod, amount: money(input.total), termDays: input.paymentTermsDays }],
      modifies: input.modifies, reason: input.reason,
      additionalInfo: Object.fromEntries(Object.entries({ Email: customer.email ?? '', Teléfono: customer.phone ?? '', Dirección: addr?.line1 ?? '' }).filter(([, v]) => v)),
    };
  }
}
