import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DomainError, forbidden, newId, notFound } from '@erp/kernel';
import { requiredDependencies } from '@erp/module-sdk';
import { CompanyCreated } from '../contracts/events.js';
import { type IdType, TaxIdValidatorPort } from '../contracts/ports.js';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { branch, company, companyModule, currency, plan, planModule, role, rolePermission, userCompany, warehouse } from '../platform/db/schema.js';
import { EventBus } from '../platform/events/event-bus.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { CoreCompanySettingsSchema } from './company-settings.js';

export interface CreateCompanyInput {
  legalName: string;
  tradeName?: string;
  taxId: string;
  taxIdType?: IdType;
  countryCode: string;
  localizationCode?: string | null;
  baseCurrency: string;
  timezone?: string;
  locale?: string;
  planCode?: string;
  mainBranch?: { code: string; name: string };
  /** explicit module selection (setup wizard); replaces the plan's modules, dependencies are added automatically */
  modules?: string[];
}

export interface UpdateCompanyInput {
  version?: number;
  legalName?: string;
  tradeName?: string | null;
  timezone?: string;
  locale?: string;
  status?: 'active' | 'inactive';
}

@Injectable()
export class CompaniesService {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly events: EventBus,
    private readonly permissions: PermissionService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Creates a company with everything it needs to start working: main branch, main warehouse, `admin` role,
   * core + plan + localization modules enabled. Publishes core.company.created so modules/localizations seed their data.
   */
  async create(input: CreateCompanyInput) {
    const ctx = this.db.ctx;
    if (!ctx.isTenantAdmin || !ctx.tenantId) throw forbidden('Solo un administrador general puede crear empresas');

    const [cur] = await this.db.q.select().from(currency).where(eq(currency.code, input.baseCurrency));
    if (!cur) throw new DomainError('INVALID_CURRENCY', `Moneda no soportada: ${input.baseCurrency}`, 'validation');
    if (input.planCode) {
      const [p] = await this.db.q.select().from(plan).where(eq(plan.code, input.planCode));
      if (!p) throw new DomainError('INVALID_PLAN', `Plan desconocido: ${input.planCode}`, 'validation');
    }
    const loc = input.localizationCode ? this.registry.localization(input.localizationCode) : undefined;
    if (input.localizationCode && !loc) {
      throw new DomainError('LOCALIZATION_NOT_INSTALLED', `Localización no instalada: ${input.localizationCode}`, 'validation');
    }

    const validatorClass = this.registry.portImplementation(TaxIdValidatorPort, input.localizationCode ?? null);
    const idType = input.taxIdType ?? 'tax_id';
    const taxCheck = validatorClass ? this.moduleRef.get(validatorClass, { strict: false }).validate(idType, input.taxId) : undefined;
    if (taxCheck && !taxCheck.valid) {
      throw new DomainError('INVALID_TAX_ID', taxCheck.message ?? 'Identificación fiscal inválida', 'validation', { field: 'taxId' });
    }

    const id = newId();
    const userId = ctx.userId;
    await this.db.q.insert(company).values({
      id, tenantId: ctx.tenantId, legalName: input.legalName, tradeName: input.tradeName ?? null,
      taxId: taxCheck?.normalized ?? input.taxId, taxIdType: idType, countryCode: input.countryCode.toUpperCase(),
      localizationCode: input.localizationCode ?? null, baseCurrency: input.baseCurrency, timezone: input.timezone ?? 'America/Guayaquil',
      locale: input.locale ?? 'es-EC', planCode: input.planCode ?? null, settings: CoreCompanySettingsSchema.parse({}),
      createdBy: userId, updatedBy: userId,
    });

    const modules = await this.initialModules(input.planCode, loc?.code, input.modules);

    await this.db.withCompany(id, async () => {
      const branchId = newId();
      await this.db.q.insert(branch).values({
        id: branchId, companyId: id, code: input.mainBranch?.code ?? '001', name: input.mainBranch?.name ?? 'Matriz',
        isMain: true, createdBy: userId, updatedBy: userId,
      });
      await this.db.q.insert(warehouse).values({
        id: newId(), companyId: id, branchId, code: 'BOD-01', name: 'Bodega principal', createdBy: userId, updatedBy: userId,
      });
      const roleId = newId();
      await this.db.q.insert(role).values({
        id: roleId, companyId: id, code: 'admin', name: 'Administrador', description: 'Acceso total a la empresa',
        isSystem: true, createdBy: userId, updatedBy: userId,
      });
      await this.db.q.insert(rolePermission).values({ roleId, companyId: id, permissionCode: '*' });
      if (userId) await this.db.q.insert(userCompany).values({ userId, companyId: id, isDefault: false }).onConflictDoNothing();
      if (modules.length > 0) {
        await this.db.q.insert(companyModule).values(modules.map((code) => ({
          companyId: id, moduleCode: code, enabled: true, enabledBy: userId,
          settings: (this.registry.get(code).settings?.parse({}) ?? {}) as Record<string, unknown>,
        })));
      }
      this.activation.invalidate(id);
      await this.events.publish(CompanyCreated, {
        companyId: id,
        aggregateId: id,
        payload: {
          companyId: id, tenantId: ctx.tenantId!, legalName: input.legalName, countryCode: input.countryCode.toUpperCase(),
          localizationCode: input.localizationCode ?? null, baseCurrency: input.baseCurrency, enabledModules: modules,
        },
      });
    });
    return { ...(await this.get(id)), taxIdWarnings: taxCheck?.warnings ?? [] };
  }

  async get(id: string) {
    await this.assertAccess(id);
    const [row] = await this.db.q.select().from(company).where(eq(company.id, id));
    if (!row) throw notFound('Empresa', id);
    return { ...row, settings: CoreCompanySettingsSchema.parse(row.settings ?? {}) };
  }

  async update(id: string, input: UpdateCompanyInput) {
    await this.assertManage(id, 'core.company.write');
    const { version, ...values } = input;
    await updateVersioned(this.db, company, id, version, values, 'Empresa');
    return this.get(id);
  }

  async updateSettings(id: string, settings: unknown) {
    await this.assertManage(id, 'core.company.write');
    const parsed = CoreCompanySettingsSchema.parse(settings);
    await this.db.q.update(company).set({ settings: parsed, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId })
      .where(eq(company.id, id));
    return parsed;
  }

  /** Access check for reading a company: tenant admin, or the active company. */
  async assertAccess(id: string): Promise<void> {
    const ctx = this.db.ctx;
    if (ctx.isTenantAdmin || ctx.companyId === id) return;
    throw forbidden('No tiene acceso a esa empresa');
  }

  /** Managing another company than the active one is reserved to tenant admins. */
  async assertManage(id: string, permission: string): Promise<void> {
    const ctx = this.db.ctx;
    if (ctx.isTenantAdmin) return;
    if (ctx.companyId !== id) throw forbidden('Solo puede administrar la empresa activa');
    await this.permissions.assertCan(permission);
  }

  /** always-enabled + plan modules installed here + localization, closed over required dependencies. */
  private async initialModules(planCode: string | undefined, localizationModule: string | undefined, explicit?: string[]): Promise<string[]> {
    const wanted = new Set<string>(this.registry.alwaysEnabled);
    if (explicit) {
      for (const c of explicit) if (this.registry.has(c)) wanted.add(c);
    } else if (planCode) {
      const rows = await this.db.q.select({ code: planModule.moduleCode }).from(planModule).where(eq(planModule.planCode, planCode));
      for (const r of rows) if (this.registry.has(r.code)) wanted.add(r.code);
    }
    if (localizationModule) wanted.add(localizationModule);
    const stack = [...wanted];
    while (stack.length) {
      for (const dep of requiredDependencies(this.registry.get(stack.pop()!))) {
        if (!wanted.has(dep)) { wanted.add(dep); stack.push(dep); }
      }
    }
    return this.registry.all.map((m) => m.code).filter((c) => wanted.has(c));
  }
}
