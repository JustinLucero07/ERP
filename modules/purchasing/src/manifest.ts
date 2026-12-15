import { fileURLToPath } from 'node:url';
import { ElectronicImportService } from './application/electronic-import.service.js';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { PurchasingController } from './api/purchasing.controller.js';
import { PurchasingCommon } from './application/common.service.js';
import { OrdersService } from './application/orders.service.js';
import { PayablesService } from './application/payables.service.js';
import { ReceiptsService } from './application/receipts.service.js';
import { PurchasingCompanyCreated, PurchasingModuleEnabled, PurchasingSetup, SupplierProfiles } from './application/setup.handlers.js';
import { PayablesDueWidget, PURCHASING_DATASETS } from './insights.js';
import { PayablesCashflow } from './cashflow.js';
import { FirstPurchaseStep, SupplierInvoiceSearch } from './experience.js';

import { PurchasingDataService } from './application/purchasing-data.service.js';
import { PurchasingDataPortToken } from './contracts/index.js';

const providers = [ElectronicImportService, PayablesCashflow, FirstPurchaseStep, SupplierInvoiceSearch, PayablesDueWidget, PurchasingDataService, PurchasingCommon, OrdersService, ReceiptsService, PayablesService, PurchasingSetup, PurchasingCompanyCreated, PurchasingModuleEnabled, SupplierProfiles];

@Module({ imports: [CoreModule], controllers: [PurchasingController], providers, exports: providers })
export class PurchasingModule {}

export const purchasingManifest = defineModule({
  code: 'purchasing',
  kind: 'module',
  version: '0.1.0',
  label: 'Compras',
  dependsOn: ['core', 'inventory'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: PurchasingModule,
  provides: [{ port: PurchasingDataPortToken, implementation: PurchasingDataService }],
  datasets: PURCHASING_DATASETS,
  widgets: [{ code: 'purchasing.payables_due', label: 'Pagos a proveedores próximos', permission: 'purchasing.payable.read', size: 'sm', order: 20, provider: PayablesDueWidget }],
  entities: [
    { code: 'purchasing.request', label: 'entity.purchaseRequest', numbering: true, audit: true },
    { code: 'purchasing.order', label: 'entity.purchaseOrder', numbering: true, workflow: true, customFields: true, audit: true },
    { code: 'purchasing.receipt', label: 'entity.goodsReceipt', numbering: true, audit: true },
    { code: 'purchasing.invoice', label: 'entity.supplierInvoice', numbering: true, customFields: true, audit: true },
    { code: 'purchasing.payment', label: 'entity.supplierPayment', numbering: true, audit: true },
    { code: 'purchasing.purchase_settlement', label: 'entity.purchaseSettlement', numbering: true, audit: true },
  ],
  events: {
    publishes: [
      'purchasing.order.approved', 'purchasing.receipt.posted', 'purchasing.receipt.voided', 'purchasing.invoice.posted', 'purchasing.invoice.voided',
      'purchasing.payment.posted', 'purchasing.payment.voided', 'purchasing.withholding.issued', 'purchasing.purchase_settlement.issued',
    ],
    subscribes: [
      { event: 'core.company.created', handler: PurchasingCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: PurchasingModuleEnabled, mode: 'sync' },
    ],
  },
  checklist: [{ code: 'purchasing.invoice', label: 'Registre su primera compra', link: '/purchasing/invoices?id=new', permission: 'purchasing.invoice.write', order: 70, check: FirstPurchaseStep }],
  search: [{ code: 'purchasing.invoices', label: 'Facturas de proveedor', permission: 'purchasing.invoice.read', provider: SupplierInvoiceSearch }],
  cashflows: [{ code: 'purchasing.payables', label: 'Pagos a proveedores', permission: 'purchasing.payable.read', source: PayablesCashflow }],
  permissions: [
    'purchasing.request.read', 'purchasing.request.write', 'purchasing.request.approve',
    'purchasing.order.read', 'purchasing.order.write', 'purchasing.order.approve',
    'purchasing.receipt.read', 'purchasing.receipt.write', 'purchasing.receipt.post',
    'purchasing.invoice.read', 'purchasing.invoice.write', 'purchasing.invoice.post',
    'purchasing.payment.read', 'purchasing.payment.write', 'purchasing.payable.read', 'purchasing.supplier.write',
  ],
  menus: [{
    id: 'purchasing', label: 'menu.purchasing', icon: 'purchasing', children: [
      { id: 'purchasing.requests', label: 'menu.purchaseRequests', route: '/purchasing/requests', permission: 'purchasing.request.read' },
      { id: 'purchasing.orders', label: 'menu.purchaseOrders', route: '/purchasing/orders', permission: 'purchasing.order.read' },
      { id: 'purchasing.receipts', label: 'menu.receipts', route: '/purchasing/receipts', permission: 'purchasing.receipt.read' },
      { id: 'purchasing.invoices', label: 'menu.supplierInvoices', route: '/purchasing/invoices', permission: 'purchasing.invoice.read' },
      { id: 'purchasing.payments', label: 'menu.supplierPayments', route: '/purchasing/payments', permission: 'purchasing.payment.read' },
      { id: 'purchasing.payables', label: 'menu.payables', route: '/purchasing/payables', permission: 'purchasing.payable.read' },
    ],
  }],
});
