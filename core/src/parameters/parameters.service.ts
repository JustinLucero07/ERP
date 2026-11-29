import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { addDays, DomainError, newId, todayIn } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { company, parameter } from '../platform/db/schema.js';

export interface EffectiveParameter {
  namespace: string;
  key: string;
  value: unknown;
  validFrom: string;
  validTo: string | null;
  source: string;
  scope: 'company' | 'global';
}

/**
 * Effective-dated parameters. A value is looked up "as of" a date; company rows override global (localization) rows.
 * Legal values (tax rates, minimum wage, contribution percentages...) live here, never in code.
 */
@Injectable()
export class ParametersService {
  constructor(private readonly db: DbService) {}

  async effective(namespace?: string, at?: string): Promise<EffectiveParameter[]> {
    const date = at ?? (await this.today());
    const nsFilter = namespace ? sql`and namespace = ${namespace}` : sql``;
    const { rows } = await this.db.q.execute<Record<string, unknown>>(sql`
      select distinct on (namespace, key) namespace, key, value, valid_from, valid_to, source,
             case when company_id is null then 'global' else 'company' end as scope
      from core.parameter
      where valid_from <= ${date} and (valid_to is null or valid_to >= ${date}) ${nsFilter}
      order by namespace, key, (company_id is null), valid_from desc`);
    return rows.map((r) => ({
      namespace: r.namespace as string, key: r.key as string, value: r.value, validFrom: r.valid_from as string,
      validTo: (r.valid_to as string | null) ?? null, source: r.source as string, scope: r.scope as 'company' | 'global',
    }));
  }

  /** Typed accessor for other modules: throws if the parameter has no value at that date. */
  async get<T = unknown>(namespace: string, key: string, at?: string): Promise<T> {
    const found = (await this.effective(namespace, at)).find((p) => p.key === key);
    if (!found) throw new DomainError('PARAMETER_MISSING', `Falta el parámetro ${namespace}.${key} vigente a la fecha`, 'business_rule', { namespace, key, at });
    return found.value as T;
  }

  history(namespace: string, key: string) {
    return this.db.q.select().from(parameter)
      .where(and(eq(parameter.namespace, namespace), eq(parameter.key, key)))
      .orderBy(asc(parameter.companyId), asc(parameter.validFrom));
  }

  /**
   * Sets a company value from `validFrom` on. The currently open company row (if it started earlier) is closed
   * the day before; if a later row exists, the new one ends the day before it.
   */
  async set(input: { namespace: string; key: string; value: unknown; validFrom: string }) {
    const companyId = this.db.companyId;
    const base = and(eq(parameter.companyId, companyId), eq(parameter.namespace, input.namespace), eq(parameter.key, input.key));
    const [sameStart] = await this.db.q.select().from(parameter).where(and(base, eq(parameter.validFrom, input.validFrom)));
    if (sameStart) {
      await this.db.q.update(parameter).set({ value: input.value }).where(eq(parameter.id, sameStart.id));
      return this.history(input.namespace, input.key);
    }
    const [covering] = await this.db.q.select().from(parameter)
      .where(and(base, lte(parameter.validFrom, input.validFrom), or(isNull(parameter.validTo), sql`${parameter.validTo} >= ${input.validFrom}`)));
    if (covering) await this.db.q.update(parameter).set({ validTo: addDays(input.validFrom, -1) }).where(eq(parameter.id, covering.id));
    const [next] = await this.db.q.select().from(parameter).where(and(base, gt(parameter.validFrom, input.validFrom))).orderBy(asc(parameter.validFrom)).limit(1);
    await this.db.q.insert(parameter).values({
      id: newId(), companyId, namespace: input.namespace, key: input.key, value: input.value, validFrom: input.validFrom,
      validTo: next ? addDays(next.validFrom, -1) : (covering?.validTo ?? null), source: 'user', createdBy: this.db.ctx.userId,
    });
    return this.history(input.namespace, input.key);
  }

  private async today(): Promise<string> {
    const [c] = await this.db.q.select({ tz: company.timezone }).from(company).where(eq(company.id, this.db.companyId));
    return todayIn(c?.tz ?? 'America/Guayaquil');
  }
}
