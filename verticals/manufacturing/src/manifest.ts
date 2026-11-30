import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { ManufacturingController } from './api/manufacturing.controller.js';
import { ManufacturingCompanyCreated, ManufacturingModuleEnabled } from './application/handlers.js';
import { ProductionService } from './application/production.service.js';
import { ManufacturingSetup } from './application/setup.service.js';
import { BOM_COLUMNS, BomImporter, MANUFACTURING_DATASETS, ManufacturingSample, ProductionStatusWidget } from './insights.js';

const providers = [ProductionStatusWidget, BomImporter, ManufacturingSample, ProductionService, ManufacturingSetup, ManufacturingCompanyCreated, ManufacturingModuleEnabled];

@Module({ imports: [CoreModule], controllers: [ManufacturingController], providers, exports: providers })
export class ManufacturingModule {}

/**
 * Manufacturing vertical. Declares everything it brings; it reaches inventory, accounting and other modules only through
 * their ports and events.
 */
export const manufacturingManifest = defineModule({
  code: 'manufacturing',
  kind: 'vertical',
  version: '0.1.0',
  label: 'Manufactura y producción',
  dependsOn: ['core', 'inventory', 'accounting?'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: ManufacturingModule,
  datasets: MANUFACTURING_DATASETS,
  widgets: [{ code: 'manufacturing.status', label: 'Producción', permission: 'manufacturing.order.read', size: 'md', order: 50, provider: ProductionStatusWidget }],
  importers: [{ code: 'manufacturing.boms', label: 'Fórmulas (listas de materiales)', description: 'Una fila por componente; las filas con el mismo código forman una fórmula.',
    permission: 'manufacturing.bom.write', columns: BOM_COLUMNS, unit: { by: 'bom' }, handler: BomImporter, order: 30 }],
  businessProfiles: [{ code: 'manufacturing', label: 'Fábrica / manufactura', description: 'Fórmulas, órdenes de producción, calidad, lotes y costo real, con inventario, compras, ventas, contabilidad y nómina.',
    icon: 'factory', modules: ['inventory', 'purchasing', 'sales', 'accounting', 'banking', 'payroll', 'manufacturing', 'reporting'], sample: ManufacturingSample, order: 40 }],
  entities: [
    { code: 'manufacturing.order', label: 'entity.manufacturing_order', numbering: true, audit: true },
    { code: 'manufacturing.bom', label: 'entity.manufacturing_bom', audit: true },
  ],
  events: {
    publishes: ['manufacturing.production_order.closed', 'manufacturing.production_order.voided', 'accounting.posting.requested', 'accounting.reversal.requested'],
    subscribes: [
      { event: 'core.company.created', handler: ManufacturingCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: ManufacturingModuleEnabled, mode: 'sync' },
    ],
  },
  permissions: [
    'manufacturing.bom.read', 'manufacturing.bom.write', 'manufacturing.order.read', 'manufacturing.order.write', 'manufacturing.order.post',
    'manufacturing.quality.write', 'manufacturing.quality.waive',
  ],
  menus: [{
    id: 'manufacturing', label: 'menu.manufacturing', icon: 'manufacturing', children: [
      { id: 'manufacturing.orders', label: 'menu.productionOrders', route: '/manufacturing/orders', permission: 'manufacturing.order.read' },
      { id: 'manufacturing.boms', label: 'menu.boms', route: '/manufacturing/boms', permission: 'manufacturing.bom.read' },
      { id: 'manufacturing.quality', label: 'menu.qualitySpecs', route: '/manufacturing/quality', permission: 'manufacturing.bom.read' },
      { id: 'manufacturing.trace', label: 'menu.traceability', route: '/manufacturing/trace', permission: 'manufacturing.order.read' },
      { id: 'manufacturing.registrations', label: 'menu.registrations', route: '/manufacturing/registrations', permission: 'manufacturing.bom.read' },
    ],
  }],
});
