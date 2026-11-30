import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { FieldController } from './api/field.controller.js';
import { FieldService } from './application/field.service.js';
import { FieldCompanyCreated, FieldModuleEnabled } from './application/handlers.js';
import { FIELD_DATASETS, FieldSample, FieldTodayWidget } from './insights.js';

const providers = [FieldTodayWidget, FieldSample, FieldService, FieldCompanyCreated, FieldModuleEnabled];

@Module({ imports: [CoreModule], controllers: [FieldController], providers, exports: providers })
export class FieldServicesModule {}

/** Field services vertical (pest control, cleaning, maintenance…). Talks to inventory, sales and accounting through their ports. */
export const fieldServicesManifest = defineModule({
  code: 'field-services',
  kind: 'vertical',
  version: '0.1.0',
  label: 'Servicios en campo',
  dependsOn: ['core', 'inventory', 'sales', 'accounting?'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: FieldServicesModule,
  datasets: FIELD_DATASETS,
  widgets: [{ code: 'field_services.today', label: 'Visitas de hoy', permission: 'field_services.work_order.read', size: 'md', order: 51, provider: FieldTodayWidget }],
  businessProfiles: [{ code: 'field-services', label: 'Servicios en campo', description: 'Fumigación, limpieza, mantenimiento: contratos, calendario de visitas, órdenes de trabajo con firma y facturación recurrente.',
    icon: 'wrench', modules: ['inventory', 'purchasing', 'sales', 'accounting', 'banking', 'field-services', 'reporting'], sample: FieldSample, order: 50 }],
  entities: [
    { code: 'field_services.contract', label: 'entity.field_services_contract', numbering: true, audit: true },
    { code: 'field_services.work_order', label: 'entity.field_services_work_order', numbering: true, audit: true },
  ],
  events: {
    publishes: ['field_services.work_order.completed', 'field_services.contract.billed'],
    subscribes: [
      { event: 'core.company.created', handler: FieldCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: FieldModuleEnabled, mode: 'sync' },
    ],
  },
  permissions: [
    'field_services.resource.manage', 'field_services.contract.read', 'field_services.contract.write', 'field_services.work_order.read', 'field_services.work_order.schedule',
    'field_services.work_order.execute', 'field_services.billing.run', 'field_services.report.read',
  ],
  menus: [{
    id: 'field-services', label: 'menu.fieldServices', icon: 'field', children: [
      { id: 'fs.calendar', label: 'menu.fsCalendar', route: '/field-services/calendar', permission: 'field_services.work_order.read' },
      { id: 'fs.workOrders', label: 'menu.workOrders', route: '/field-services/work-orders', permission: 'field_services.work_order.read' },
      { id: 'fs.contracts', label: 'menu.serviceContracts', route: '/field-services/contracts', permission: 'field_services.contract.read' },
      { id: 'fs.resources', label: 'menu.fsResources', route: '/field-services/resources', permission: 'field_services.work_order.read' },
      { id: 'fs.profitability', label: 'menu.fsProfitability', route: '/field-services/profitability', permission: 'field_services.report.read' },
    ],
  }],
});
