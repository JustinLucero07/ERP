import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { BusinessProfile, SampleDataProvider } from '@erp/module-sdk';
import { requiredDependencies } from '@erp/module-sdk';
import { DomainError, forbidden } from '@erp/kernel';
import { CompaniesService } from '../organization/companies.service.js';
import { DbService } from '../platform/db/db.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';

export interface WizardInput {
  legalName: string; tradeName?: string | null; taxId: string; countryCode: string; localizationCode?: string | null; baseCurrency: string;
  branchName?: string | null; profile: string; modules?: string[]; sampleData: boolean;
}

/** Setup wizard: business type → suggested modules, chart of accounts (loaded by the accounting module) and example data. */
@Injectable()
export class SetupWizardService {
  private readonly logger = new Logger('SetupWizard');
  constructor(private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly companies: CompaniesService, private readonly moduleRef: ModuleRef) {}

  /** Modules with their required dependencies, in dependency order. */
  private closure(codes: string[]) {
    const wanted = new Set(codes.filter((c) => this.registry.has(c)));
    const stack = [...wanted];
    while (stack.length) for (const d of requiredDependencies(this.registry.get(stack.pop()!))) if (!wanted.has(d)) { wanted.add(d); stack.push(d); }
    return this.registry.all.filter((m) => wanted.has(m.code) && m.kind !== 'core' && m.kind !== 'localization').map((m) => m.code);
  }

  profiles() {
    const list: Array<Omit<BusinessProfile, 'sample'> & { hasSample: boolean; module: string }> = [];
    for (const m of this.registry.all) {
      for (const p of m.businessProfiles ?? []) list.push({ code: p.code, label: p.label, description: p.description, icon: p.icon, order: p.order, module: m.code,
        modules: this.closure(p.modules), hasSample: !!p.sample });
    }
    const modules = this.registry.all.filter((m) => m.kind === 'module' || m.kind === 'vertical')
      .map((m) => ({ code: m.code, label: m.label, kind: m.kind, dependsOn: requiredDependencies(m) }));
    const localizations = this.registry.all.filter((m) => m.kind === 'localization').map((m) => ({ code: m.localizationCode!, label: m.label }));
    return { profiles: list.sort((a, b) => (a.order ?? 100) - (b.order ?? 100)), modules, localizations };
  }

  async create(input: WizardInput) {
    if (!this.db.ctx.isTenantAdmin) throw forbidden('Solo un administrador general puede crear empresas');
    const profile = this.registry.all.flatMap((m) => m.businessProfiles ?? []).find((p) => p.code === input.profile);
    if (!profile) throw new DomainError('VALIDATION', 'Elija el tipo de negocio', 'validation', { issues: [{ path: 'profile', message: 'Desconocido' }] });
    const modules = this.closure(input.modules ?? profile.modules);
    const company = await this.companies.create({
      legalName: input.legalName, tradeName: input.tradeName ?? undefined, taxId: input.taxId, countryCode: input.countryCode, localizationCode: input.localizationCode ?? null,
      baseCurrency: input.baseCurrency, modules, mainBranch: { code: '001', name: input.branchName || 'Matriz' },
    });
    let sample: { loaded: boolean; error: string | null } = { loaded: false, error: null };
    if (input.sampleData && profile.sample) {
      // example data is a convenience: if it fails the company is still created
      try {
        await this.db.withCompany(company.id, () => this.db.savepoint(() => this.moduleRef.get<SampleDataProvider>(profile.sample as never, { strict: false }).load()));
        sample = { loaded: true, error: null };
      } catch (e) {
        this.logger.warn(`Datos de ejemplo de ${profile.code}: ${(e as Error).message}`);
        sample = { loaded: false, error: (e as Error).message };
      }
    }
    return { company, modules, sample };
  }
}
