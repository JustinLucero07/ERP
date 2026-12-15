import { CustomerBalanceTool } from './application/assistant-tools.js';
import { DunningService, DunningTask } from './application/dunning.service.js';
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
import { ReceivablesWidget, SALES_DATASETS, SalesMonthWidget, SalesTrendWidget, TopCustomersWidget } from './insights.js';
import { BelowCostRule, LatePayersRule, MarginDropRule } from './insight-rules.js';
import { ReceivablesCashflow } from './cashflow.js';
import { FirstInvoiceStep, InvoiceSearch } from './experience.js';

const providers = [DunningService, DunningTask, BelowCostRule, LatePayersRule, MarginDropRule, ReceivablesCashflow, FirstInvoiceStep, InvoiceSearch, CustomerBalanceTool, SalesMonthWidget, SalesTrendWidget, TopCustomersWidget, ReceivablesWidget, SalesPortService, SalesCommon, SalesOrdersService, SalesInvoicesService, ReceivablesService, SalesSetup, SalesCompanyCreated, SalesModuleEnabled];

@Module({ imports: [CoreModule], controllers: [SalesController], providers, exports: providers })
export class SalesModule {}

export const salesManifest = defineModule({
  code: 'sales',
  kind: 'module',
  version: '0.2.0',
  label: 'Ventas',
  dependsOn: ['core', 'inventory'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: SalesModule,
  datasets: SALES_DATASETS,
  widgets: [
    { code: 'sales.month', label: 'Ventas del mes', permission: 'sales.invoice.read', size: 'sm', order: 10, provider: SalesMonthWidget },
    { code: 'sales.trend', label: 'Ventas de los últimos 12 meses', permission: 'sales.invoice.read', size: 'lg', order: 11, provider: SalesTrendWidget },
    { code: 'sales.top_customers', label: 'Mejores clientes del año', permission: 'sales.invoice.read', size: 'md', order: 12, provider: TopCustomersWidget },
    { code: 'sales.receivables', label: 'Cartera por antigüedad', permission: 'sales.receivable.read', size: 'md', order: 13, provider: ReceivablesWidget },
  ],
  provides: [{ port: SalesPortToken, implementation: SalesPortService }],
  assistantTools: [{
    code: 'sales.customer_balance', permission: 'sales.receivable.read', handler: CustomerBalanceTool,
    description: 'Saldo pendiente de un cliente: total por cobrar, vencido y sus facturas abiertas. Úsala cuando pregunten cuánto debe un cliente.',
    parameters: { cliente: { type: 'string', description: 'Nombre, nombre comercial o identificación del cliente', required: true } },
  }],
  entities: [
    { code: 'sales.quotation', label: 'entity.quotation', numbering: true, customFields: true, audit: true },
    { code: 'sales.order', label: 'entity.salesOrder', numbering: true, workflow: true, customFields: true, audit: true },
    { code: 'sales.delivery', label: 'entity.delivery', numbering: true, audit: true },
    { code: 'sales.invoice', label: 'entity.salesInvoice', numbering: true, customFields: true, audit: true },
    { code: 'sales.credit_note', label: 'entity.creditNote', numbering: true, audit: true },
    { code: 'sales.debit_note', label: 'entity.debitNote', numbering: true, audit: true },
    { code: 'sales.collection', label: 'entity.collection', numbering: true, audit: true },
  ],
  events: {
    publishes: ['sales.order.confirmed', 'sales.delivery.posted', 'sales.delivery.voided', 'sales.invoice.issued', 'sales.invoice.voided', 'sales.credit_note.issued', 'sales.debit_note.issued', 'sales.debit_note.voided', 'sales.payment.received', 'sales.payment.voided'],
    subscribes: [
      { event: 'core.company.created', handler: SalesCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: SalesModuleEnabled, mode: 'sync' },
    ],
  },
  partyRoles: [],
  checklist: [{ code: 'sales.invoice', label: 'Emita su primera factura', link: '/sales/invoices?id=new', permission: 'sales.invoice.write', order: 60, check: FirstInvoiceStep }],
  search: [{ code: 'sales.invoices', label: 'Facturas de venta', permission: 'sales.invoice.read', provider: InvoiceSearch }],
  scheduled: [{ code: 'sales.dunning', everySeconds: 1800, handler: DunningTask }],
  insights: [
    { code: 'sales.below_cost', label: 'Ventas bajo el costo', permission: 'sales.invoice.read', rule: BelowCostRule },
    { code: 'sales.late_payers', label: 'Clientes que pagan cada vez más tarde', permission: 'sales.receivable.read', rule: LatePayersRule },
    { code: 'sales.margin_drop', label: 'Caída del margen', permission: 'sales.invoice.read', rule: MarginDropRule },
  ],
  cashflows: [{ code: 'sales.receivables', label: 'Cobros a clientes', permission: 'sales.receivable.read', source: ReceivablesCashflow }],
  permissions: [
    'sales.order.read', 'sales.order.write', 'sales.delivery.read', 'sales.delivery.post', 'sales.invoice.read', 'sales.invoice.write', 'sales.invoice.post',
    'sales.collection.read', 'sales.collection.write', 'sales.receivable.read', 'sales.pricelist.manage', 'sales.customer.write', 'sales.credit.override', 'sales.dunning.manage',
  ],
  menus: [{
    id: 'sales', label: 'menu.sales', icon: 'sales', children: [
      { id: 'sales.quotations', label: 'menu.quotations', route: '/sales/quotations', permission: 'sales.order.read' },
      { id: 'sales.orders', label: 'menu.salesOrders', route: '/sales/orders', permission: 'sales.order.read' },
      { id: 'sales.deliveries', label: 'menu.deliveries', route: '/sales/deliveries', permission: 'sales.delivery.read' },
      { id: 'sales.invoices', label: 'menu.salesInvoices', route: '/sales/invoices', permission: 'sales.invoice.read' },
      { id: 'sales.creditNotes', label: 'menu.creditNotes', route: '/sales/credit-notes', permission: 'sales.invoice.read' },
      { id: 'sales.debitNotes', label: 'menu.debitNotes', route: '/sales/debit-notes', permission: 'sales.invoice.read' },
      { id: 'sales.collections', label: 'menu.collections', route: '/sales/collections', permission: 'sales.collection.read' },
      { id: 'sales.receivables', label: 'menu.receivables', route: '/sales/receivables', permission: 'sales.receivable.read' },
      { id: 'sales.dunning', label: 'menu.dunning', route: '/sales/dunning', permission: 'sales.receivable.read' },
      { id: 'sales.priceLists', label: 'menu.priceLists', route: '/sales/price-lists', permission: 'sales.order.read' },
    ],
  }],
});
