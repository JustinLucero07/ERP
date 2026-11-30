import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WidgetData, WidgetDef, WidgetProvider } from '@erp/module-sdk';
import { notFound } from '@erp/kernel';
import { sql } from 'drizzle-orm';
import { DbService } from '../platform/db/db.service.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';

/** The company's local date (indicators speak in the company's calendar, not the server's). */
export const companyToday = async (db: DbService): Promise<string> => db.memo(`today:${db.companyId}`, async () => {
  const r = await db.q.execute(sql`select (now() at time zone coalesce((select timezone from core.company where id = ${db.companyId}), 'UTC'))::date::text as d`);
  return (r.rows[0] as { d: string }).d;
});

export interface WidgetResult { code: string; module: string; label: string; size: 'sm' | 'md' | 'lg'; data: WidgetData | null; error: string | null }

/** Home dashboard: the indicators declared by the company's enabled modules that the user is allowed to see. */
@Injectable()
export class DashboardService {
  private readonly logger = new Logger('Dashboard');
  constructor(
    private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService, private readonly moduleRef: ModuleRef,
  ) {}

  private async visible(): Promise<Array<WidgetDef & { module: string }>> {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const out: Array<WidgetDef & { module: string }> = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const w of m.widgets ?? []) if (await this.permissions.can(w.permission)) out.push({ ...w, module: m.code });
    }
    return out.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  /** Each widget runs in its own savepoint: a failing one shows its error and the rest still load. */
  private async load(w: WidgetDef & { module: string }): Promise<WidgetResult> {
    const base = { code: w.code, module: w.module, label: w.label, size: w.size ?? 'sm' };
    try {
      const data = await this.db.savepoint(() => this.moduleRef.get<WidgetProvider>(w.provider as never, { strict: false }).load());
      return { ...base, data, error: null };
    } catch (e) {
      this.logger.warn(`Widget ${w.code}: ${(e as Error).message}`);
      return { ...base, data: null, error: 'No se pudo calcular este indicador' };
    }
  }

  async all(): Promise<WidgetResult[]> {
    const out: WidgetResult[] = [];
    for (const w of await this.visible()) out.push(await this.load(w));   // one connection per request: sequential on purpose
    return out;
  }

  async one(code: string): Promise<WidgetResult> {
    const w = (await this.visible()).find((x) => x.code === code);
    if (!w) throw notFound('Indicador', code);
    return this.load(w);
  }
}
