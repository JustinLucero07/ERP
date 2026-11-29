import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { ConceptsService } from './concepts.service.js';

@Injectable()
export class PayrollCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly concepts: ConceptsService) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('payroll')) await this.concepts.seed(); }
}

@Injectable()
export class PayrollModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly concepts: ConceptsService) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) { if (e.payload.moduleCode === 'payroll') await this.concepts.seed(); }
}
