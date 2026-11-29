import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DomainError } from '@erp/kernel';
import { requiredDependencies } from '@erp/module-sdk';
import { ModuleDisabled, ModuleEnabled } from '../contracts/events.js';
import { DbService } from '../platform/db/db.service.js';
import { companyModule, plan, planModule } from '../platform/db/schema.js';
import { EventBus } from '../platform/events/event-bus.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { CompaniesService } from './companies.service.js';

@Injectable()
export class CompanyModulesService {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly events: EventBus,
    private readonly companies: CompaniesService,
  ) {}

  catalog() {
    return this.registry.all.map((m) => ({
      code: m.code, kind: m.kind, label: m.label, version: m.version, dependsOn: m.dependsOn ?? [],
      alwaysEnabled: m.alwaysEnabled ?? false, localizationCode: m.localizationCode ?? null,
    }));
  }

  async plans() {
    const plans = await this.db.q.select().from(plan).orderBy(plan.sortOrder);
    const items = await this.db.q.select().from(planModule);
    return plans.map((p) => ({
      ...p,
      modules: items.filter((i) => i.planCode === p.code).map((i) => ({ code: i.moduleCode, installed: this.registry.has(i.moduleCode) })),
    }));
  }

  async list(companyId: string) {
    await this.companies.assertAccess(companyId);
    return this.db.withCompany(companyId, async () => {
      const rows = await this.db.q.select().from(companyModule).where(eq(companyModule.companyId, companyId));
      return this.catalog().map((m) => {
        const row = rows.find((r) => r.moduleCode === m.code);
        return { ...m, enabled: m.alwaysEnabled || (row?.enabled ?? false), enabledAt: row?.enabledAt ?? null, settings: row?.settings ?? {} };
      });
    });
  }

  async enable(companyId: string, code: string) {
    await this.companies.assertManage(companyId, 'core.module.manage');
    const manifest = this.registry.has(code) ? this.registry.get(code) : undefined;
    if (!manifest) throw new DomainError('MODULE_NOT_INSTALLED', `Módulo no instalado: ${code}`, 'not_found');
    return this.db.withCompany(companyId, async () => {
      if (manifest.kind === 'localization') {
        const loc = await this.activation.localizationCode(companyId);
        if (loc !== manifest.localizationCode) {
          throw new DomainError('LOCALIZATION_MISMATCH', 'La localización no corresponde al país configurado de la empresa', 'business_rule');
        }
      }
      const enabled = await this.activation.enabledModules(companyId);
      const missing = requiredDependencies(manifest).filter((d) => !enabled.has(d));
      if (missing.length) {
        throw new DomainError('MISSING_DEPENDENCIES', `Active primero: ${missing.join(', ')}`, 'business_rule', { missing });
      }
      if (enabled.has(code)) return this.list(companyId);
      const settings = (manifest.settings?.parse({}) ?? {}) as Record<string, unknown>;
      await this.db.q.insert(companyModule).values({ companyId, moduleCode: code, enabled: true, settings, enabledBy: this.db.ctx.userId })
        .onConflictDoUpdate({ target: [companyModule.companyId, companyModule.moduleCode], set: { enabled: true, enabledAt: new Date().toISOString(), enabledBy: this.db.ctx.userId } });
      this.activation.invalidate(companyId);
      await this.events.publish(ModuleEnabled, { companyId, aggregateId: companyId, payload: { moduleCode: code } });
      return this.list(companyId);
    });
  }

  async disable(companyId: string, code: string) {
    await this.companies.assertManage(companyId, 'core.module.manage');
    const manifest = this.registry.has(code) ? this.registry.get(code) : undefined;
    if (!manifest) throw new DomainError('MODULE_NOT_INSTALLED', `Módulo no instalado: ${code}`, 'not_found');
    if (manifest.alwaysEnabled) throw new DomainError('MODULE_REQUIRED', 'Este módulo no se puede desactivar', 'business_rule');
    return this.db.withCompany(companyId, async () => {
      if (manifest.kind === 'localization' && (await this.activation.localizationCode(companyId)) === manifest.localizationCode) {
        throw new DomainError('MODULE_REQUIRED', 'La localización de la empresa no se puede desactivar', 'business_rule');
      }
      const enabled = await this.activation.enabledModules(companyId);
      const dependents = this.registry.dependents(code).filter((d) => enabled.has(d));
      if (dependents.length) {
        throw new DomainError('DEPENDENT_MODULES', `Desactive primero: ${dependents.join(', ')}`, 'business_rule', { dependents });
      }
      await this.db.q.update(companyModule).set({ enabled: false })
        .where(and(eq(companyModule.companyId, companyId), eq(companyModule.moduleCode, code)));
      this.activation.invalidate(companyId);
      await this.events.publish(ModuleDisabled, { companyId, aggregateId: companyId, payload: { moduleCode: code } });
      return this.list(companyId);
    });
  }

  async updateSettings(companyId: string, code: string, settings: unknown) {
    await this.companies.assertManage(companyId, 'core.module.manage');
    const manifest = this.registry.get(code);
    if (!manifest.settings) throw new DomainError('NO_SETTINGS', 'Este módulo no tiene parámetros', 'validation');
    const parsed = manifest.settings.parse(settings) as Record<string, unknown>;
    return this.db.withCompany(companyId, async () => {
      const rows = await this.db.q.update(companyModule).set({ settings: parsed })
        .where(and(eq(companyModule.companyId, companyId), eq(companyModule.moduleCode, code), eq(companyModule.enabled, true))).returning();
      if (!rows.length) throw new DomainError('MODULE_DISABLED', 'El módulo no está activo', 'business_rule');
      return parsed;
    });
  }
}
