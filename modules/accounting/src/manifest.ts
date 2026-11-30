import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { AccountingController } from './api/accounting.controller.js';
import { AccountingPortService } from './application/accounting-port.service.js';
import { ChartService } from './application/chart.service.js';
import { ClosingService } from './application/closing.service.js';
import { AccountingCompanyCreated, AccountingModuleEnabled, POSTING_SUBSCRIPTIONS } from './application/handlers.js';
import { JournalService } from './application/journal.service.js';
import { PeriodsService } from './application/periods.service.js';
import { PostingService } from './application/posting.service.js';
import { ReportsService } from './application/reports.service.js';
import { AccountingPortToken, ChartOfAccountsTemplatePort } from './contracts/index.js';
import { GenericChartOfAccounts } from './domain/generic-chart-provider.js';
import { ACCOUNTING_DATASETS, MonthResultWidget, OPENING_BALANCE_COLUMNS, OpeningBalancesImporter } from './insights.js';

const providers = [MonthResultWidget, OpeningBalancesImporter, 
  ChartService, PeriodsService, JournalService, PostingService, ReportsService, ClosingService, AccountingPortService, GenericChartOfAccounts,
  AccountingCompanyCreated, AccountingModuleEnabled, ...POSTING_SUBSCRIPTIONS.map(([, h]) => h),
];

@Module({ imports: [CoreModule], controllers: [AccountingController], providers, exports: providers })
export class AccountingModule {}

export const accountingManifest = defineModule({
  code: 'accounting',
  kind: 'module',
  version: '0.1.0',
  label: 'Contabilidad',
  dependsOn: ['core', 'inventory?', 'purchasing?', 'sales?', 'payroll?'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: AccountingModule,
  datasets: ACCOUNTING_DATASETS,
  widgets: [{ code: 'accounting.month_result', label: 'Resultado del mes', permission: 'accounting.report.read', size: 'sm', order: 35, provider: MonthResultWidget }],
  importers: [
    { code: 'accounting.opening_balances', label: 'Saldos iniciales contables', description: 'Un asiento de apertura con los saldos de cada cuenta; debe cuadrar.', permission: 'accounting.entry.post',
      columns: OPENING_BALANCE_COLUMNS, unit: 'all', handler: OpeningBalancesImporter, order: 40, params: [{ key: 'date', label: 'la fecha del asiento de apertura', type: 'date', required: true }] },
  ],
  provides: [
    { port: AccountingPortToken, implementation: AccountingPortService },
    { port: ChartOfAccountsTemplatePort, implementation: GenericChartOfAccounts },
  ],
  entities: [
    { code: 'accounting.entry', label: 'entity.accounting_entry', numbering: true, audit: true },
    { code: 'accounting.account', label: 'entity.accounting_account', audit: true },
  ],
  events: {
    publishes: ['accounting.entry.posted', 'accounting.period.closed', 'accounting.posting.requested', 'accounting.reversal.requested'],
    subscribes: [
      { event: 'core.company.created', handler: AccountingCompanyCreated, mode: 'sync' },
      { event: 'core.module.enabled', handler: AccountingModuleEnabled, mode: 'sync' },
      ...POSTING_SUBSCRIPTIONS.map(([event, handler]) => ({ event, handler, mode: 'sync' as const })),
    ],
  },
  permissions: [
    'accounting.account.read', 'accounting.account.manage', 'accounting.matrix.manage', 'accounting.entry.read', 'accounting.entry.write', 'accounting.entry.post',
    'accounting.period.manage', 'accounting.report.read',
  ],
  menus: [{
    id: 'accounting', label: 'menu.accounting', icon: 'accounting', children: [
      { id: 'accounting.entries', label: 'menu.journalEntries', route: '/accounting/entries', permission: 'accounting.entry.read' },
      { id: 'accounting.reports', label: 'menu.financialReports', route: '/accounting/reports', permission: 'accounting.report.read' },
      { id: 'accounting.accounts', label: 'menu.chartOfAccounts', route: '/accounting/accounts', permission: 'accounting.account.read' },
      { id: 'accounting.matrix', label: 'menu.postingMatrix', route: '/accounting/matrix', permission: 'accounting.account.read' },
      { id: 'accounting.costCenters', label: 'menu.costCenters', route: '/accounting/cost-centers', permission: 'accounting.account.read' },
      { id: 'accounting.periods', label: 'menu.periods', route: '/accounting/periods', permission: 'accounting.entry.read' },
    ],
  }],
});
