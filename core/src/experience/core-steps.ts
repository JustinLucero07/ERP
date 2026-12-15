import { Injectable } from '@nestjs/common';
import { and, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import type { ChecklistCheck, SearchHit, SearchProvider } from '@erp/module-sdk';
import { DbService } from '../platform/db/db.service.js';
import { company, party, partyRole, userCompany } from '../platform/db/schema.js';

/** $1.234,56: the money format of the interface, for search results written on the server. */
export const moneyText = (v: string | number) => `$${new Intl.NumberFormat('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))}`;

export const likeText = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Set-up step: someone else besides the creator works in the company. */
@Injectable()
export class TeamStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() {
    const [r] = await this.db.system(() => this.db.q.select({ n: sql<number>`count(*)::int` }).from(userCompany).where(eq(userCompany.companyId, this.db.companyId)));
    return (r?.n ?? 0) > 1;
  }
}

/** Set-up step: the company chose its brand color (Configuración → Empresa). */
@Injectable()
export class BrandStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() {
    const [c] = await this.db.q.select({ settings: company.settings }).from(company).where(eq(company.id, this.db.companyId));
    return Boolean((c?.settings as { brand?: { color?: string } } | undefined)?.brand?.color);
  }
}

/** Set-up step: at least one customer. */
@Injectable()
export class FirstCustomerStep implements ChecklistCheck {
  constructor(private readonly db: DbService) {}
  async done() {
    const [r] = await this.db.q.select({ id: partyRole.partyId }).from(partyRole).where(and(eq(partyRole.companyId, this.db.companyId), eq(partyRole.roleCode, 'customer'))).limit(1);
    return Boolean(r);
  }
}

/** Global search: customers, suppliers and other parties by name, trade name, identification or code. */
@Injectable()
export class PartySearch implements SearchProvider {
  constructor(private readonly db: DbService) {}
  async search(q: string, limit: number): Promise<SearchHit[]> {
    const t = likeText(q);
    const rows = await this.db.q.select({ id: party.id, legalName: party.legalName, tradeName: party.tradeName, idNumber: party.idNumber }).from(party)
      .where(and(eq(party.companyId, this.db.companyId), isNull(party.deletedAt), or(ilike(party.legalName, t), ilike(party.tradeName, t), ilike(party.idNumber, t), ilike(party.code, t))))
      .orderBy(party.legalName).limit(limit);
    return rows.map((r) => ({ id: r.id, title: r.tradeName ?? r.legalName, subtitle: `${r.idNumber}${r.tradeName ? ` · ${r.legalName}` : ''}`, link: `/parties?id=${r.id}` }));
  }
}
