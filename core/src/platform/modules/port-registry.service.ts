import type { ModuleRef } from '@nestjs/core';
import type { PortToken } from '@erp/module-sdk';
import type { DbService } from '../db/db.service.js';
import type { ModuleActivationService } from './module-activation.service.js';
import type { ModuleRegistry } from './module-registry.js';

/** Resolves a port to the implementation that applies to the current company (its localization or the generic one). */
export class PortRegistryService {
  constructor(
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly db: DbService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async resolve<T>(port: PortToken<T>, companyId = this.db.companyId): Promise<T> {
    const loc = await this.activation.localizationCode(companyId);
    const impl = this.registry.portImplementation(port, loc);
    if (!impl) throw new Error(`No implementation registered for port ${port.name}`);
    return this.moduleRef.get(impl, { strict: false });
  }
}
