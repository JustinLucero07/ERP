import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { SalesController } from './api/sales.controller.js';
import { SalesCommon } from './application/common.service.js';
import { SalesInvoicesService } from './application/invoices.service.js';
import { SalesOrdersService } from './application/orders.service.js';
import { ReceivablesService } from './application/receivables.service.js';
import { SalesCompanyCreated, SalesModuleEnabled, SalesSetup } from './application/setup.handlers.js';
import { SalesPortService } from './application/sales-port.service.js';
import { SalesPortToken } from './contracts/index.js';

const providers = [SalesPortService, SalesCommon, SalesOrdersService, SalesInvoicesService, ReceivablesService, SalesSetup, SalesCompanyCreated, SalesModuleEnabled];

@Module({ imports: [CoreModule], controllers: [SalesController], providers, exports: providers })
export class SalesModule {}

export const salesManifest = defineModule({
  code: 'sales',
  kind: 'module',
  version: '0.1.0',
  label: 'Ventas',
  dependsOn: ['core', 'inventory'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: SalesModule,
  provides: [{ port: SalesPortToken, implementation: SalesPortService }],
  entities: [
    { code: 'sales.quotation', label: 'entity.quotation', numbering: true, customFields: true, audit: true },
    { code: 'sales.order', label: 'entity.salesOrder', numbering: true, workflow: true, customFields: true, audit: true },
    { code: 'sales.delivery', label: 'entity.delivery', numbering: true, audit: true },
    { code: 'sales.invoice', label: 'entity.salesInvoice', numbering: true, customFields: true, audit: true },
    { code: 'sales.credit_note', label: 'entity.creditNote', numbering: true, audit: true },
    { code: 'sales.collection', label: 'entity.collection', numbering: true, audit: true },
  ],
  events: {
    publishes: ['sales.order.confirmed', 'sales.delivery.posted', 'sales.delivery.voided', 'sales.invoice.issued', 'sales.invoice.voided', 'sales.credit_note.issued', 'sales.payment.received', 'sales.payment.voided'],
    subscribes: [
      { event: 'core.company.created', handler: SalesCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: SalesModuleEnabled, mode: 'sync' },
    ],
  },
  partyRoles: [],
  permissions: [
    'sales.order.read', 'sales.order.write', 'sales.delivery.read', 'sales.delivery.post', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post',
    'sales.collection.read', 'sales.collection.write', 'sales.receivable.read', 'sales.pricelist.manage', 'sales.customer.write', 'sales.credit.override',
  ],
  menus: [{
    id: 'sales', label: 'menu.sales', icon: 'sales', children: [
      { id: 'sales.quotations', label: 'menu.quotations', route: '/sales/quotations', permission: 'sales.order.read' },
      { id: 'sales.orders', label: 'menu.salesOrders', route: '/sales/orders', permission: 'sales.order.read' },
      { id: 'sales.deliveries', label: 'menu.deliveries', route: '/sales/deliveries', permission: 'sales.delivery.read' },
      { id: 'sales.invoices', label: 'menu.salesInvoices', route: '/sales/invoices', permission: 'sales.invoice.read' },
      { id: 'sales.creditNotes', label: 'menu.creditNotes', route: '/sales/credit-notes', permission: 'sales.invoice.read' },
      { id: 'sales.collections', label: 'menu.collections', route: '/sales/collections', permission: 'sales.collection.read' },
      { id: 'sales.receivables', label: 'menu.receivables', route: '/sales/receivables', permission: 'sales.receivable.read' },
      { id: 'sales.priceLists', label: 'menu.priceLists', route: '/sales/price-lists', permission: 'sales.order.read' },
    ],
  }],
});
