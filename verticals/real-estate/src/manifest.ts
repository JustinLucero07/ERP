import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { RealEstateController } from './api/real-estate.controller.js';
import { RealEstateCompanyCreated, RealEstateModuleEnabled } from './application/handlers.js';
import { RealEstateService } from './application/real-estate.service.js';
import { RealEstateSetup } from './application/setup.service.js';
import { OccupancyWidget, REAL_ESTATE_DATASETS, RealEstateSample } from './insights.js';

const providers = [OccupancyWidget, RealEstateSample, RealEstateService, RealEstateSetup, RealEstateCompanyCreated, RealEstateModuleEnabled];

@Module({ imports: [CoreModule], controllers: [RealEstateController], providers, exports: providers })
export class RealEstateModule {}

/** Real estate vertical: properties, leases, sales on installments, recurring billing and collection, maintenance. */
export const realEstateManifest = defineModule({
  code: 'real-estate',
  kind: 'vertical',
  version: '0.1.0',
  label: 'Inmobiliaria y arriendos',
  dependsOn: ['core', 'inventory', 'sales'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: RealEstateModule,
  datasets: REAL_ESTATE_DATASETS,
  widgets: [{ code: 'real_estate.occupancy', label: 'Ocupación', permission: 'real_estate.report.read', size: 'sm', order: 53, provider: OccupancyWidget }],
  businessProfiles: [{ code: 'real-estate', label: 'Inmobiliaria / arriendos', description: 'Propiedades, contratos de arriendo y venta en cuotas, cobranza recurrente, mora y mantenimiento.',
    icon: 'building', modules: ['sales', 'accounting', 'banking', 'real-estate', 'reporting'], sample: RealEstateSample, order: 70 }],
  entities: [
    { code: 'real_estate.property', label: 'entity.real_estate_property', audit: true },
    { code: 'real_estate.lease', label: 'entity.real_estate_lease', numbering: true, audit: true },
    { code: 'real_estate.sale_contract', label: 'entity.real_estate_sale_contract', numbering: true, audit: true },
    { code: 'real_estate.maintenance_request', label: 'entity.real_estate_maintenance_request', numbering: true, audit: true },
  ],
  events: {
    publishes: ['real_estate.lease.activated', 'real_estate.lease.ended', 'real_estate.property.sold', 'real_estate.installment.invoiced'],
    subscribes: [
      { event: 'core.company.created', handler: RealEstateCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: RealEstateModuleEnabled, mode: 'sync' },
    ],
  },
  permissions: [
    'real_estate.property.read', 'real_estate.property.write', 'real_estate.contract.read', 'real_estate.contract.write', 'real_estate.billing.run',
    'real_estate.collection.write', 'real_estate.maintenance.read', 'real_estate.maintenance.write', 'real_estate.report.read',
  ],
  menus: [{
    id: 'real-estate', label: 'menu.realEstate', icon: 'realEstate', children: [
      { id: 're.properties', label: 'menu.properties', route: '/real-estate/properties', permission: 'real_estate.property.read' },
      { id: 're.leases', label: 'menu.leases', route: '/real-estate/leases', permission: 'real_estate.contract.read' },
      { id: 're.sales', label: 'menu.propertySales', route: '/real-estate/sales', permission: 'real_estate.contract.read' },
      { id: 're.collection', label: 'menu.reCollection', route: '/real-estate/collection', permission: 'real_estate.contract.read' },
      { id: 're.maintenance', label: 'menu.maintenance', route: '/real-estate/maintenance', permission: 'real_estate.maintenance.read' },
    ],
  }],
});
