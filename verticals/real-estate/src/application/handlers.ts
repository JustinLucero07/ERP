import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { RealEstateSetup } from './setup.service.js';

@Injectable()
export class RealEstateCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: RealEstateSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('real-estate')) await this.setup.seed(); }
}

@Injectable()
export class RealEstateModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: RealEstateSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) { if (e.payload.moduleCode === 'real-estate') await this.setup.seed(); }
}
