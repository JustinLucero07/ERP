import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { InventoryController } from './api/inventory.controller.js';
import { CatalogService } from './application/catalog.service.js';
import { InventoryDocumentsService } from './application/documents.service.js';
import { InventoryPortService } from './application/inventory-port.service.js';
import { InventoryQueriesService } from './application/queries.service.js';
import { InventorySettingsSchema, InventorySettingsService } from './application/settings.service.js';
import { InventoryCompanyCreated, InventoryModuleEnabled, InventorySetup, NotifyBelowMinimum } from './application/setup.handlers.js';
import { StockEngine } from './application/stock-engine.service.js';
import { InventoryPortToken } from './contracts/index.js';

const providers = [
  InventorySettingsService, StockEngine, CatalogService, InventoryDocumentsService, InventoryQueriesService, InventoryPortService,
  InventorySetup, InventoryCompanyCreated, InventoryModuleEnabled, NotifyBelowMinimum,
];

@Module({ imports: [CoreModule], controllers: [InventoryController], providers, exports: providers })
export class InventoryModule {}

export const inventoryManifest = defineModule({
  code: 'inventory',
  kind: 'module',
  version: '0.1.0',
  label: 'Inventario',
  dependsOn: ['core'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: InventoryModule,
  settings: InventorySettingsSchema,
  provides: [{ port: InventoryPortToken, implementation: InventoryPortService }],
  entities: [
    { code: 'inventory.product', label: 'entity.product', customFields: true, workflow: true, audit: true },
    { code: 'inventory.adjustment', label: 'entity.adjustment', numbering: true, audit: true },
    { code: 'inventory.transfer', label: 'entity.transfer', numbering: true, audit: true },
    { code: 'inventory.stock_count', label: 'entity.count', numbering: true, audit: true },
  ],
  events: {
    publishes: ['inventory.movement.posted', 'inventory.stock.below_minimum'],
    subscribes: [
      { event: 'core.company.created', handler: InventoryCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: InventoryModuleEnabled, mode: 'sync' },
      { event: 'inventory.stock.below_minimum', handler: NotifyBelowMinimum, mode: 'async' },
    ],
  },
  permissions: [
    'inventory.product.read', 'inventory.product.write', 'inventory.config.manage', 'inventory.stock.read', 'inventory.valuation.read',
    'inventory.adjustment.read', 'inventory.adjustment.write', 'inventory.adjustment.post',
    'inventory.transfer.read', 'inventory.transfer.write', 'inventory.transfer.post',
    'inventory.count.read', 'inventory.count.write', 'inventory.count.post',
  ],
  menus: [{
    id: 'inventory', label: 'menu.inventory', icon: 'inventory', children: [
      { id: 'inventory.products', label: 'menu.products', route: '/inventory/products', permission: 'inventory.product.read' },
      { id: 'inventory.stock', label: 'menu.stock', route: '/inventory/stock', permission: 'inventory.stock.read' },
      { id: 'inventory.kardex', label: 'menu.kardex', route: '/inventory/kardex', permission: 'inventory.stock.read' },
      { id: 'inventory.adjustments', label: 'menu.adjustments', route: '/inventory/adjustments', permission: 'inventory.adjustment.read' },
      { id: 'inventory.transfers', label: 'menu.transfers', route: '/inventory/transfers', permission: 'inventory.transfer.read' },
      { id: 'inventory.counts', label: 'menu.counts', route: '/inventory/counts', permission: 'inventory.count.read' },
      { id: 'inventory.valuation', label: 'menu.valuation', route: '/inventory/valuation', permission: 'inventory.valuation.read' },
      { id: 'inventory.config', label: 'menu.inventoryConfig', route: '/inventory/config', permission: 'inventory.config.manage' },
    ],
  }],
});
