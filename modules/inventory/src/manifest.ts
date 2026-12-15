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
import { InventoryValueWidget, INVENTORY_DATASETS, LowStockWidget, OPENING_STOCK_COLUMNS, CountLinesImporter, OpeningStockImporter, PRODUCT_COLUMNS, ProductsImporter } from './insights.js';
import { StockDaysRule } from './insight-rules.js';
import { FirstProductStep, ProductSearch } from './experience.js';

const providers = [StockDaysRule, FirstProductStep, ProductSearch, CountLinesImporter, InventoryValueWidget, LowStockWidget, ProductsImporter, OpeningStockImporter, 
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
  datasets: INVENTORY_DATASETS,
  widgets: [
    { code: 'inventory.value', label: 'Valor del inventario', permission: 'inventory.valuation.read', size: 'sm', order: 30, provider: InventoryValueWidget },
    { code: 'inventory.low_stock', label: 'Productos bajo el mínimo', permission: 'inventory.stock.read', size: 'md', order: 31, provider: LowStockWidget },
  ],
  importers: [
    { code: 'inventory.products', label: 'Productos', description: 'Productos y servicios con su unidad, categoría, precio e impuestos.', permission: 'inventory.product.write',
      columns: PRODUCT_COLUMNS, handler: ProductsImporter, order: 20 },
    { code: 'inventory.opening_stock', label: 'Saldos iniciales de inventario', description: 'Cantidades y costos de arranque; se contabilizan contra el patrimonio de apertura.',
      permission: 'inventory.adjustment.post', columns: OPENING_STOCK_COLUMNS, unit: { by: 'warehouse' }, handler: OpeningStockImporter, order: 21,
      params: [{ key: 'date', label: 'la fecha de los saldos', type: 'date', required: true }] },
    { code: 'inventory.count_lines', label: 'Conteo de la toma física', description: 'Cantidades contadas por producto (y lote), para cargar una toma física desde Excel o una lectora.',
      permission: 'inventory.count.write', handler: CountLinesImporter, order: 22, contextual: true,
      columns: [{ key: 'product', header: 'Código de producto', type: 'text', required: true }, { key: 'lot', header: 'Lote', type: 'text' },
        { key: 'counted', header: 'Cantidad contada', type: 'number', required: true }],
      params: [{ key: 'count', label: 'la toma física', type: 'text', required: true }] },
  ],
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
  checklist: [{ code: 'inventory.product', label: 'Cree su primer producto o servicio', description: 'O impórtelos desde Excel.', link: '/inventory/products?id=new', permission: 'inventory.product.write', order: 40, check: FirstProductStep }],
  search: [{ code: 'inventory.products', label: 'Productos', permission: 'inventory.product.read', provider: ProductSearch }],
  insights: [{ code: 'inventory.stock_days', label: 'Productos por agotarse', permission: 'inventory.stock.read', rule: StockDaysRule }],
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
