import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { coreTables, DbService, PartiesService } from '@erp/core';
import { DomainError, newId, notFound, todayIn } from '@erp/kernel';
import type { PlanRule } from '../domain/commission.js';
import { commissionPlan, seller } from '../infrastructure/schema.js';

export interface PartyData { idType: 'national_id' | 'passport' | 'foreign_id'; idNumber: string; legalName: string; email?: string | null; phone?: string | null }

/** Sellers (on core parties) and commission plans; shared by POS, routes and commissions. */
@Injectable()
export class SellersService {
  constructor(private readonly db: DbService, private readonly parties: PartiesService) {}

  async today() {
    const tz = await this.db.memo(`dist:tz:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return c?.tz ?? 'America/Guayaquil';
    });
    return todayIn(tz);
  }

  async listSellers() {
    const rows = await this.db.q.select({ s: seller, name: coreTables.party.legalName, idNumber: coreTables.party.idNumber, planName: commissionPlan.name }).from(seller)
      .innerJoin(coreTables.party, eq(coreTables.party.id, seller.partyId)).leftJoin(commissionPlan, eq(commissionPlan.id, seller.commissionPlanId))
      .where(eq(seller.companyId, this.db.companyId)).orderBy(asc(coreTables.party.legalName));
    return rows.map((r) => ({ ...r.s, name: r.name, idNumber: r.idNumber, planName: r.planName }));
  }
  async getSeller(id: string) {
    const s = (await this.listSellers()).find((x) => x.id === id);
    if (!s) throw notFound('Vendedor', id);
    return s;
  }
  /** The seller linked to the logged-in user (mobile app, POS attribution). */
  async mySeller() {
    if (!this.db.ctx.userId) return null;
    const [s] = await this.db.q.select().from(seller).where(and(eq(seller.companyId, this.db.companyId), eq(seller.userId, this.db.ctx.userId), eq(seller.isActive, true)));
    return s ?? null;
  }

  async saveSeller(id: string | null, input: { partyId?: string | null; party?: PartyData | null; userId?: string | null; code: string; commissionPlanId?: string | null;
    warehouseId?: string | null; cashAccountId?: string | null; isActive?: boolean }) {
    const values = { userId: input.userId ?? null, code: input.code, commissionPlanId: input.commissionPlanId ?? null, warehouseId: input.warehouseId ?? null,
      cashAccountId: input.cashAccountId ?? null, isActive: input.isActive ?? true, updatedAt: new Date().toISOString() };
    try {
      if (id) {
        const rows = await this.db.q.update(seller).set({ ...values, version: sql`${seller.version} + 1` }).where(and(eq(seller.id, id), eq(seller.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Vendedor', id);
        return this.getSeller(id);
      }
      let partyId = input.partyId ?? null;
      if (!partyId) {
        if (!input.party) throw new DomainError('VALIDATION', 'Indique la persona', 'validation', { issues: [{ path: 'party', message: 'Obligatorio' }] });
        const [found] = await this.db.q.select({ id: coreTables.party.id }).from(coreTables.party)
          .where(and(eq(coreTables.party.companyId, this.db.companyId), eq(coreTables.party.idNumber, input.party.idNumber), sql`${coreTables.party.deletedAt} is null`));
        partyId = found?.id ?? (await this.parties.create({ kind: 'person', ...input.party, roles: ['employee'] })).id;
      }
      const sid = newId();
      await this.db.q.insert(seller).values({ id: sid, companyId: this.db.companyId, partyId, ...values });
      return this.getSeller(sid);
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', 'Ya existe un vendedor con ese código o esa persona', 'conflict');
      throw e;
    }
  }

  listPlans() { return this.db.q.select().from(commissionPlan).where(eq(commissionPlan.companyId, this.db.companyId)).orderBy(asc(commissionPlan.name)); }
  async savePlan(id: string | null, input: { code: string; name: string; basis: 'invoiced' | 'collected'; defaultRate: string; rules: PlanRule[]; isActive?: boolean }) {
    for (const [i, r] of input.rules.entries()) {
      if (!r.categoryId && !r.productId) throw new DomainError('VALIDATION', 'Cada tasa especial necesita una categoría o un producto', 'validation', { issues: [{ path: `rules.${i}`, message: 'Incompleta' }] });
    }
    const values = { code: input.code, name: input.name, basis: input.basis, defaultRate: input.defaultRate, rules: input.rules, isActive: input.isActive ?? true };
    try {
      if (id) {
        const rows = await this.db.q.update(commissionPlan).set(values).where(and(eq(commissionPlan.id, id), eq(commissionPlan.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Plan de comisiones', id);
        return rows[0]!;
      }
      const [row] = await this.db.q.insert(commissionPlan).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
      return row!;
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `Ya existe el plan ${input.code}`, 'conflict');
      throw e;
    }
  }
}
