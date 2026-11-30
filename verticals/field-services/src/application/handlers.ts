import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { FieldService } from './field.service.js';

@Injectable()
export class FieldCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly svc: FieldService) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('field-services')) await this.svc.seed(); }
}

@Injectable()
export class FieldModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly svc: FieldService) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) {
    if (e.payload.moduleCode === 'field-services') await this.svc.seed();
    else if (e.payload.moduleCode === 'accounting') await this.svc.installAccounting();
  }
}
