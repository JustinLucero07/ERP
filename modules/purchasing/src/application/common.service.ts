import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  calculateLine, coreTables, DbService, FinanceService, type LineResult, NumberingService, PartiesService, PermissionService,
  PortRegistryService, summarizeLines, WorkflowService,
} from '@erp/core';
import { DomainError, todayIn } from '@erp/kernel';
import { type InventoryPort, InventoryPortToken } from '@erp/inventory/contracts';
import { supplierProfile } from '../infrastructure/schema.js';

export interface PricedLineInput {
  qty: string;
  unitPrice: string;
  discountPct?: string | null;
  taxId?: string | null;
}

/** Helpers shared by every purchasing document. */
@Injectable()
export class PurchasingCommon {
  constructor(
    readonly db: DbService,
    private readonly numbering: NumberingService,
    private readonly permissions: PermissionService,
    private readonly ports: PortRegistryService,
    private readonly parties: PartiesService,
    private readonly finance: FinanceService,
    private readonly workflows: WorkflowService,
  ) {}

  inventory(): Promise<InventoryPort> {
    return this.ports.resolve(InventoryPortToken);
  }

  async company() {
    return this.db.memo(`pur-company:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select().from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return { baseCurrency: c!.baseCurrency, timezone: c!.timezone, decimals: Number((c!.settings as { amountDecimals?: number }).amountDecimals ?? 2) };
    });
  }

  async today() {
    return todayIn((await this.company()).timezone);
  }

  /** Party must be an active supplier; for commitments (orders) it must also have finished its approval workflow, if any. */
  async assertSupplier(partyId: string, opts: { requireApproved?: boolean } = {}) {
    const p = await this.parties.get(partyId).catch(() => null);
    if (!p || !p.roles.includes('supplier')) throw new DomainError('NOT_A_SUPPLIER', 'El tercero no es un proveedor', 'validation', { issues: [{ path: 'supplierId', message: 'No es proveedor' }] });
    if (p.status === 'blocked') throw new DomainError('SUPPLIER_BLOCKED', `El proveedor ${p.legalName} está bloqueado`, 'business_rule');
    if (opts.requireApproved) {
      const wf = await this.workflows.status('core.party', partyId);
      if (wf && wf.state.kind !== 'done') throw new DomainError('SUPPLIER_NOT_APPROVED', `El proveedor ${p.legalName} aún no está aprobado (${wf.state.label})`, 'business_rule');
      if (p.status !== 'active') throw new DomainError('SUPPLIER_INACTIVE', `El proveedor ${p.legalName} está inactivo`, 'business_rule');
    }
    const [profile] = await this.db.q.select().from(supplierProfile).where(eq(supplierProfile.partyId, partyId));
    return { party: p, paymentTermsDays: profile?.paymentTermsDays ?? 0, currency: profile?.currency ?? null };
  }

  async exchangeRate(currency: string, date: string): Promise<string> {
    const { baseCurrency } = await this.company();
    if (currency === baseCurrency) return '1';
    return (await this.finance.effectiveRate(currency, baseCurrency, date)).rate;
  }

  /** Prices lines with the company's taxes (per-line rounding) and returns line results + document totals. */
  async price(lines: PricedLineInput[]) {
    const { decimals } = await this.company();
    const taxIds = [...new Set(lines.map((l) => l.taxId).filter((x): x is string => Boolean(x)))];
    const taxes = taxIds.length
      ? await this.db.q.select().from(coreTables.tax).where(and(inArray(coreTables.tax.id, taxIds), isNull(coreTables.tax.deletedAt)))
      : [];
    if (taxes.length !== taxIds.length) throw new DomainError('VALIDATION', 'Algún impuesto no existe', 'validation', { issues: [{ path: 'lines', message: 'Impuesto inválido' }] });
    const results: LineResult[] = lines.map((l) => {
      const t = taxes.find((x) => x.id === l.taxId);
      return calculateLine({ qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct ?? 0, taxes: t ? [{ taxId: t.id, code: t.code, rate: t.rate, includedInPrice: t.isIncludedInPrice, kind: t.kind, calcBase: t.calcBase }] : [] }, decimals);
    });
    return { lines: results, totals: summarizeLines(results, decimals) };
  }

  /** Fiscal series per branch (establishment, emission point 001) for documents added after the company was created. Idempotent. */
  async ensureFiscalSeries(entity: string, code: string, name: string) {
    if (await this.numbering.typeForEntity(entity)) return;
    const t = await this.numbering.createType({ entity, code, name });
    const branches = await this.db.q.select().from(coreTables.branch).where(eq(coreTables.branch.companyId, this.db.companyId));
    for (const b of branches.filter((x) => !x.deletedAt)) {
      await this.numbering.createSeries(t.id, { code: `${b.code}-001`, branchId: b.id, emissionPoint: '001', pattern: '{branch}-{point}-{seq:9}', isDefault: true, gapless: true });
    }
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

  async assertScope(permission: string, target: { branchId?: string; warehouseId?: string }) {
    await this.permissions.assertCan(permission, target);
  }

  can(permission: string) {
    return this.permissions.can(permission);
  }

  addDays(date: string, days: number) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
}
