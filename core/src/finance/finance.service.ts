import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, type SQL } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { currency, exchangeRate, tax, taxGroup, taxGroupItem } from '../platform/db/schema.js';

export interface TaxInput {
  code: string;
  name: string;
  kind: 'vat' | 'excise' | 'withholding_income' | 'withholding_vat' | 'other';
  rate: string;
  calcBase?: 'subtotal' | 'subtotal_plus_excise' | 'tax_amount' | 'fixed_per_unit';
  isIncludedInPrice?: boolean;
  validFrom?: string;
  validTo?: string | null;
  locData?: Record<string, unknown>;
  isActive?: boolean;
}

@Injectable()
export class FinanceService {
  constructor(private readonly db: DbService) {}

  currencies() {
    return this.db.q.select().from(currency).orderBy(asc(currency.code));
  }

  // ---------- exchange rates ----------
  listRates(q: { from?: string; to?: string; dateFrom?: string; dateTo?: string }) {
    const conds: SQL[] = [eq(exchangeRate.companyId, this.db.companyId)];
    if (q.from) conds.push(eq(exchangeRate.fromCode, q.from));
    if (q.to) conds.push(eq(exchangeRate.toCode, q.to));
    if (q.dateFrom) conds.push(gte(exchangeRate.rateDate, q.dateFrom));
    if (q.dateTo) conds.push(lte(exchangeRate.rateDate, q.dateTo));
    return this.db.q.select().from(exchangeRate).where(and(...conds)).orderBy(desc(exchangeRate.rateDate)).limit(500);
  }

  async upsertRate(input: { fromCode: string; toCode: string; rateDate: string; rate: string }) {
    const [row] = await this.db.q.insert(exchangeRate).values({
      id: newId(), companyId: this.db.companyId, ...input, createdBy: this.db.ctx.userId,
    }).onConflictDoUpdate({ target: [exchangeRate.companyId, exchangeRate.fromCode, exchangeRate.toCode, exchangeRate.rateDate], set: { rate: input.rate } })
      .returning();
    return row;
  }

  /** Latest rate on or before `date`. Same currency => 1. */
  async effectiveRate(fromCode: string, toCode: string, date: string) {
    if (fromCode === toCode) return { fromCode, toCode, rate: '1', rateDate: date };
    const [row] = await this.db.q.select().from(exchangeRate)
      .where(and(eq(exchangeRate.companyId, this.db.companyId), eq(exchangeRate.fromCode, fromCode), eq(exchangeRate.toCode, toCode), lte(exchangeRate.rateDate, date)))
      .orderBy(desc(exchangeRate.rateDate)).limit(1);
    if (!row) throw new DomainError('NO_EXCHANGE_RATE', `No hay tipo de cambio ${fromCode}→${toCode} al ${date}`, 'business_rule');
    return { fromCode, toCode, rate: row.rate, rateDate: row.rateDate };
  }

  // ---------- taxes ----------
  listTaxes(q: { kind?: string; active?: boolean }) {
    const conds: SQL[] = [eq(tax.companyId, this.db.companyId), isNull(tax.deletedAt)];
    if (q.kind) conds.push(eq(tax.kind, q.kind));
    if (q.active !== undefined) conds.push(eq(tax.isActive, q.active));
    return this.db.q.select().from(tax).where(and(...conds)).orderBy(asc(tax.kind), asc(tax.code));
  }

  async getTax(id: string) {
    const [row] = await this.db.q.select().from(tax).where(and(eq(tax.id, id), isNull(tax.deletedAt)));
    if (!row) throw notFound('Impuesto', id);
    return row;
  }

  async createTax(input: TaxInput) {
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(tax).values({
      id, companyId: this.db.companyId, code: input.code, name: input.name, kind: input.kind, rate: input.rate,
      calcBase: input.calcBase ?? 'subtotal', isIncludedInPrice: input.isIncludedInPrice ?? false,
      validFrom: input.validFrom ?? '2000-01-01', validTo: input.validTo ?? null, locData: input.locData ?? {},
      isActive: input.isActive ?? true, createdBy: userId, updatedBy: userId,
    });
    return this.getTax(id);
  }

  async updateTax(id: string, input: Partial<TaxInput> & { version?: number }) {
    const { version, ...values } = input;
    await updateVersioned(this.db, tax, id, version, values, 'Impuesto', isNull(tax.deletedAt));
    return this.getTax(id);
  }

  async deleteTax(id: string) {
    await this.getTax(id);
    await this.db.q.update(tax).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(tax.id, id));
  }

  // ---------- tax groups ----------
  async listTaxGroups() {
    const groups = await this.db.q.select().from(taxGroup).where(and(eq(taxGroup.companyId, this.db.companyId), isNull(taxGroup.deletedAt))).orderBy(asc(taxGroup.code));
    if (!groups.length) return [];
    const items = await this.db.q.select({ groupId: taxGroupItem.taxGroupId, taxId: tax.id, code: tax.code, name: tax.name, rate: tax.rate, sortOrder: taxGroupItem.sortOrder })
      .from(taxGroupItem).innerJoin(tax, eq(tax.id, taxGroupItem.taxId))
      .where(inArray(taxGroupItem.taxGroupId, groups.map((g) => g.id))).orderBy(asc(taxGroupItem.sortOrder));
    return groups.map((g) => ({ ...g, taxes: items.filter((i) => i.groupId === g.id) }));
  }

  async createTaxGroup(input: { code: string; name: string; taxIds: string[] }) {
    const id = newId();
    const userId = this.db.ctx.userId;
    await this.db.q.insert(taxGroup).values({ id, companyId: this.db.companyId, code: input.code, name: input.name, createdBy: userId, updatedBy: userId });
    await this.setGroupTaxes(id, input.taxIds);
    return (await this.listTaxGroups()).find((g) => g.id === id)!;
  }

  async updateTaxGroup(id: string, input: { name?: string; taxIds?: string[]; version?: number }) {
    const { taxIds, version, ...values } = input;
    await updateVersioned(this.db, taxGroup, id, version, values, 'Grupo de impuestos', isNull(taxGroup.deletedAt));
    if (taxIds) await this.setGroupTaxes(id, taxIds);
    return (await this.listTaxGroups()).find((g) => g.id === id)!;
  }

  async deleteTaxGroup(id: string) {
    await updateVersioned(this.db, taxGroup, id, undefined, { deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }, 'Grupo de impuestos', isNull(taxGroup.deletedAt));
  }

  private async setGroupTaxes(groupId: string, taxIds: string[]) {
    const unique = [...new Set(taxIds)];
    if (unique.length) {
      const found = await this.db.q.select({ id: tax.id }).from(tax).where(and(inArray(tax.id, unique), isNull(tax.deletedAt)));
      if (found.length !== unique.length) throw new DomainError('INVALID_TAX', 'Algún impuesto del grupo no existe', 'validation');
    }
    await this.db.q.delete(taxGroupItem).where(eq(taxGroupItem.taxGroupId, groupId));
    if (unique.length) {
      await this.db.q.insert(taxGroupItem).values(unique.map((taxId, i) => ({ taxGroupId: groupId, taxId, companyId: this.db.companyId, sortOrder: i })));
    }
  }
}
