import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { DistributionSetup } from './setup.service.js';

@Injectable()
export class DistributionCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: DistributionSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('distribution')) await this.setup.seed(); }
}

@Injectable()
export class DistributionModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: DistributionSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) {
    if (e.payload.moduleCode === 'distribution') await this.setup.seed();
    else if (e.payload.moduleCode === 'accounting') await this.setup.installAccounting();
  }
}
