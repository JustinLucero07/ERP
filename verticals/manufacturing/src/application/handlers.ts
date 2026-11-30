import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { ManufacturingSetup } from './setup.service.js';

@Injectable()
export class ManufacturingCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: ManufacturingSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('manufacturing')) await this.setup.seed(); }
}

/** Seeds the vertical when enabled, and installs its accounting rules when accounting is enabled later. */
@Injectable()
export class ManufacturingModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: ManufacturingSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) {
    if (e.payload.moduleCode === 'manufacturing') await this.setup.seed();
    else if (e.payload.moduleCode === 'accounting') await this.setup.installAccounting();
  }
}
