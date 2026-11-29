export { inventoryManifest, InventoryModule } from './manifest.js';
export * from './contracts/index.js';

// application services (for composition: seeds, apps). Other modules must use ./contracts only.
export { CatalogService } from './application/catalog.service.js';
export { InventoryDocumentsService } from './application/documents.service.js';
