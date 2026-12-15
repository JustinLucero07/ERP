import { fileURLToPath } from 'node:url';
import { CashForecastService } from './application/cash-forecast.service.js';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { BankingController } from './api/banking.controller.js';
import { BankingService } from './application/banking.service.js';
import { BankCollection, BankCollectionVoided, BankPayrollPayment, BankingCompanyCreated, BankingModuleEnabled, BankSupplierPayment, BankSupplierPaymentVoided } from './application/handlers.js';
import { ReconciliationService } from './application/reconciliation.service.js';
import { CashBalancesWidget } from './insights.js';
import { BankAccountStep } from './experience.js';

const providers = [CashForecastService, BankAccountStep, CashBalancesWidget, BankingService, ReconciliationService, BankingCompanyCreated, BankingModuleEnabled, BankSupplierPayment, BankCollection, BankSupplierPaymentVoided, BankCollectionVoided, BankPayrollPayment];

@Module({ imports: [CoreModule], controllers: [BankingController], providers, exports: providers })
export class BankingModule {}

export const bankingManifest = defineModule({
  code: 'banking',
  kind: 'module',
  version: '0.1.0',
  label: 'Bancos y cajas',
  dependsOn: ['core', 'accounting', 'purchasing?', 'sales?', 'payroll?'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: BankingModule,
  widgets: [{ code: 'banking.balances', label: 'Saldos de caja y bancos', permission: 'banking.account.read', size: 'md', order: 25, provider: CashBalancesWidget }],
  entities: [{ code: 'banking.movement', label: 'entity.banking_movement', numbering: true, audit: true }],
  events: {
    publishes: ['banking.movement.posted', 'banking.movement.voided', 'banking.transfer.posted', 'banking.transfer.voided', 'banking.statement.reconciled'],
    subscribes: [
      { event: 'core.company.created', handler: BankingCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: BankingModuleEnabled, mode: 'sync' },
      { event: 'purchasing.payment.posted', handler: BankSupplierPayment, mode: 'sync' },
      { event: 'sales.payment.received', handler: BankCollection, mode: 'sync' },
      { event: 'purchasing.payment.voided', handler: BankSupplierPaymentVoided, mode: 'sync' },
      { event: 'sales.payment.voided', handler: BankCollectionVoided, mode: 'sync' },
      { event: 'payroll.payment.posted', handler: BankPayrollPayment, mode: 'sync' },
    ],
  },
  checklist: [{ code: 'banking.account', label: 'Registre su cuenta bancaria', description: 'Para registrar cobros, pagos y conciliar.', link: '/banking/accounts', permission: 'banking.account.manage', order: 50, check: BankAccountStep }],
  permissions: ['banking.account.read', 'banking.account.manage', 'banking.movement.write', 'banking.statement.reconcile'],
  menus: [{
    id: 'banking', label: 'menu.banking', icon: 'banking', children: [
      { id: 'banking.accounts', label: 'menu.bankAccounts', route: '/banking/accounts', permission: 'banking.account.read' },
      { id: 'banking.movements', label: 'menu.bankMovements', route: '/banking/movements', permission: 'banking.account.read' },
      { id: 'banking.cashflow', label: 'menu.cashFlow', route: '/banking/cash-flow', permission: 'banking.account.read' },
      { id: 'banking.reconciliation', label: 'menu.reconciliation', route: '/banking/reconciliation', permission: 'banking.account.read' },
    ],
  }],
});
