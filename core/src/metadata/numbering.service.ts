import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { branch, company, documentSeries, documentType } from '../platform/db/schema.js';
import { EntityRegistry } from './entity-registry.js';
import { formatNumber, validatePattern } from './numbering-format.js';

export interface SeriesInput {
  branchId?: string | null;
  code: string;
  emissionPoint?: string | null;
  pattern: string;
  nextNumber?: number;
  rangeEnd?: number | null;
  gapless?: boolean;
  isDefault?: boolean;
  isActive?: boolean;
  validFrom?: string | null;
  validTo?: string | null;
}

export interface IssuedNumber {
  number: string;
  seq: number;
  seriesId: string;
}

type Series = typeof documentSeries.$inferSelect;

@Injectable()
export class NumberingService {
  constructor(private readonly db: DbService, private readonly entities: EntityRegistry) {}

  // ---------- document types ----------
  async listTypes() {
    const types = await this.db.q.select().from(documentType)
      .where(and(eq(documentType.companyId, this.db.companyId), isNull(documentType.deletedAt))).orderBy(asc(documentType.code));
    const series = await this.db.q.select().from(documentSeries).where(eq(documentSeries.companyId, this.db.companyId)).orderBy(asc(documentSeries.code));
    return types.map((t) => ({ ...t, series: series.filter((s) => s.documentTypeId === t.id) }));
  }

  async getType(id: string) {
    const [row] = await this.db.q.select().from(documentType).where(and(eq(documentType.id, id), isNull(documentType.deletedAt)));
    if (!row) throw notFound('Tipo de documento', id);
    return row;
  }

  async createType(input: { entity: string; code: string; name: string; settings?: Record<string, unknown> }) {
    this.entities.get(input.entity);
    const id = newId();
    await this.db.q.insert(documentType).values({
      id, companyId: this.db.companyId, entity: input.entity, code: input.code, name: input.name, settings: input.settings ?? {},
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    return this.getType(id);
  }

  async updateType(id: string, input: { name?: string; isActive?: boolean; defaultTemplateId?: string | null; settings?: Record<string, unknown>; version?: number }) {
    const { version, ...values } = input;
    await updateVersioned(this.db, documentType, id, version, values, 'Tipo de documento', isNull(documentType.deletedAt));
    return this.getType(id);
  }

  // ---------- series ----------
  async createSeries(documentTypeId: string, input: SeriesInput) {
    await this.getType(documentTypeId);
    this.assertPattern(input.pattern);
    const id = newId();
    await this.db.q.insert(documentSeries).values({
      id, companyId: this.db.companyId, documentTypeId, branchId: input.branchId ?? null, code: input.code,
      emissionPoint: input.emissionPoint ?? null, pattern: input.pattern, nextNumber: input.nextNumber ?? 1, rangeEnd: input.rangeEnd ?? null,
      gapless: input.gapless ?? true, isDefault: input.isDefault ?? false, isActive: input.isActive ?? true,
      validFrom: input.validFrom ?? null, validTo: input.validTo ?? null, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    return this.getSeries(id);
  }

  async updateSeries(id: string, input: Partial<SeriesInput> & { version?: number }) {
    const current = await this.getSeries(id);
    if (input.pattern) this.assertPattern(input.pattern);
    if (input.nextNumber !== undefined && input.nextNumber < current.nextNumber) {
      // going back would issue the same number twice
      throw new DomainError('SEQUENCE_BACKWARDS', `El siguiente número no puede ser menor a ${current.nextNumber}`, 'business_rule');
    }
    const { version, ...values } = input;
    await updateVersioned(this.db, documentSeries, id, version, values, 'Serie');
    return this.getSeries(id);
  }

  async getSeries(id: string): Promise<Series> {
    const [row] = await this.db.q.select().from(documentSeries).where(eq(documentSeries.id, id));
    if (!row) throw notFound('Serie', id);
    return row;
  }

  /** The number the series would issue next, without consuming it. */
  async preview(seriesId: string, date?: string) {
    const s = await this.getSeries(seriesId);
    return { number: formatNumber(s.pattern, await this.context(s, s.nextNumber, date)), seq: s.nextNumber };
  }

  /** First active document type for an entity (e.g. the one that numbers parties), if any. */
  async typeForEntity(entity: string) {
    const [row] = await this.db.q.select().from(documentType)
      .where(and(eq(documentType.companyId, this.db.companyId), eq(documentType.entity, entity), eq(documentType.isActive, true), isNull(documentType.deletedAt)))
      .orderBy(asc(documentType.code)).limit(1);
    return row ?? null;
  }

  /**
   * Issues the next number of a document type for a branch and date.
   * Series choice: active default series of the branch, else the company-wide one (branch null), valid at `date`.
   *  - gapless series: the row is locked (SELECT … FOR UPDATE) inside the business transaction, so a rollback
   *    also "returns" the number — no gaps, at the cost of serializing concurrent issuers of that series.
   *  - non-gapless series: the counter is advanced in a separate short transaction (no contention; a rollback
   *    of the business operation leaves a gap).
   */
  async next(documentTypeId: string, opts: { branchId?: string | null; date?: string } = {}): Promise<IssuedNumber> {
    const date = opts.date ?? (await this.today());
    const candidate = await this.pickSeries(documentTypeId, opts.branchId ?? null, date);
    const issue = async () => {
      const [s] = await this.db.q.select().from(documentSeries).where(eq(documentSeries.id, candidate.id)).for('update');
      if (!s) throw notFound('Serie', candidate.id);
      if (s.rangeEnd !== null && s.nextNumber > s.rangeEnd) {
        throw new DomainError('SERIES_EXHAUSTED', `La serie ${s.code} llegó a su número máximo (${s.rangeEnd})`, 'business_rule');
      }
      await this.db.q.update(documentSeries).set({ nextNumber: sql`${documentSeries.nextNumber} + 1` }).where(eq(documentSeries.id, s.id));
      return s;
    };
    const s = candidate.gapless ? await issue() : await this.db.runIsolated(this.db.ctx, issue);
    return { number: formatNumber(s.pattern, await this.context(s, s.nextNumber, date)), seq: s.nextNumber, seriesId: s.id };
  }

  private async pickSeries(documentTypeId: string, branchId: string | null, date: string): Promise<Series> {
    const rows = await this.db.q.select().from(documentSeries).where(and(
      eq(documentSeries.documentTypeId, documentTypeId), eq(documentSeries.isActive, true), eq(documentSeries.isDefault, true),
      branchId ? or(eq(documentSeries.branchId, branchId), isNull(documentSeries.branchId)) : isNull(documentSeries.branchId),
      or(isNull(documentSeries.validFrom), sql`${documentSeries.validFrom} <= ${date}`),
      or(isNull(documentSeries.validTo), sql`${documentSeries.validTo} >= ${date}`),
    )).orderBy(desc(sql`${documentSeries.branchId} is not null`));
    if (!rows[0]) throw new DomainError('NO_SERIES', 'No hay una serie activa y predeterminada para este documento', 'business_rule', { documentTypeId, branchId });
    return rows[0];
  }

  private async context(s: Series, seq: number, date?: string) {
    let branchCode: string | null = null;
    if (s.branchId) {
      const [b] = await this.db.q.select({ code: branch.code }).from(branch).where(eq(branch.id, s.branchId));
      branchCode = b?.code ?? null;
    }
    return { seq, date: date ?? (await this.today()), branchCode, emissionPoint: s.emissionPoint };
  }

  private async today() {
    const [c] = await this.db.q.select({ tz: company.timezone }).from(company).where(eq(company.id, this.db.companyId));
    return todayIn(c?.tz ?? 'America/Guayaquil');
  }

  private assertPattern(pattern: string) {
    const problem = validatePattern(pattern);
    if (problem) throw new DomainError('VALIDATION', problem, 'validation', { issues: [{ path: 'pattern', message: problem }] });
  }
}
