import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { OpticsSetup } from './setup.service.js';

@Injectable()
export class OpticsCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly setup: OpticsSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('optics')) await this.setup.seed(); }
}

@Injectable()
export class OpticsModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly setup: OpticsSetup) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) { if (e.payload.moduleCode === 'optics') await this.setup.seed(); }
}
