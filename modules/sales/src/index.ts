export { salesManifest, SalesModule } from './manifest.js';
export * from './contracts/index.js';
// application services (composition: seeds, apps). Other modules must use ./contracts only.
export { SalesOrdersService } from './application/orders.service.js';
export { SalesInvoicesService } from './application/invoices.service.js';
export { ReceivablesService } from './application/receivables.service.js';
