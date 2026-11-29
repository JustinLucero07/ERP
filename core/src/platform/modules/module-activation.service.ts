import { and, eq } from 'drizzle-orm';
import type { DbService } from '../db/db.service.js';
import { company, companyModule } from '../db/schema.js';
import type { ModuleRegistry } from './module-registry.js';

/** Answers "is module X enabled for company Y?" (memoized per transaction). */
export class ModuleActivationService {
  constructor(private readonly db: DbService, private readonly registry: ModuleRegistry) {}

  async enabledModules(companyId: string): Promise<Set<string>> {
    return this.db.memo(`modules:${companyId}`, async () => {
      const rows = await this.db.system(() =>
        this.db.q.select({ code: companyModule.moduleCode }).from(companyModule)
          .where(and(eq(companyModule.companyId, companyId), eq(companyModule.enabled, true))));
      const set = new Set(rows.map((r) => r.code).filter((c) => this.registry.has(c)));
      for (const c of this.registry.alwaysEnabled) set.add(c);
      return set;
    });
  }

  async isEnabled(companyId: string, moduleCode: string): Promise<boolean> {
    if (this.registry.has(moduleCode) && this.registry.get(moduleCode).alwaysEnabled) return true;
    return (await this.enabledModules(companyId)).has(moduleCode);
  }

  async localizationCode(companyId: string): Promise<string | null> {
    return this.db.memo(`loc:${companyId}`, async () => {
      const [row] = await this.db.system(() =>
        this.db.q.select({ code: company.localizationCode }).from(company).where(eq(company.id, companyId)));
      return row?.code ?? null;
    });
  }

  invalidate(companyId: string): void {
    this.db.invalidate(`modules:${companyId}`);
    this.db.invalidate(`loc:${companyId}`);
  }
}
