import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule, TaxIdValidatorPort } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { ChartOfAccountsTemplatePort } from '@erp/accounting/contracts';
import { EcChartOfAccounts } from './accounting-chart.js';
import { PayrollRulesPort } from '@erp/payroll/contracts';
import { EcPayrollRules } from './payroll-rules.js';
import { EcController } from './api/ec.controller.js';
import { CertificatesService } from './application/certificates.service.js';
import { EcContext } from './application/ec-context.service.js';
import { EdocumentsService } from './application/edocuments.service.js';
import {
  EcInvoiceVoided, EcRegisterCreditNote, EcRegisterInvoice, EcRegisterWithholding, EcSendCreditNote, EcSendInvoice, EcSendWithholding, EcSupplierInvoiceVoided,
} from './application/handlers.js';
import { EcTaxIdValidator } from './ec-tax-id.validator.js';
import { SeedEcuadorCompanyHandler } from './seed-company.handler.js';
import { EcSettings } from './settings.js';

const handlers = [EcRegisterInvoice, EcRegisterCreditNote, EcRegisterWithholding, EcInvoiceVoided, EcSupplierInvoiceVoided, EcSendInvoice, EcSendCreditNote, EcSendWithholding];

@Module({
  imports: [CoreModule],
  controllers: [EcController],
  providers: [EcTaxIdValidator, EcChartOfAccounts, EcPayrollRules, SeedEcuadorCompanyHandler, EcContext, CertificatesService, EdocumentsService, ...handlers],
  exports: [EdocumentsService],
})
export class EcuadorLocalizationModule {}

export const ecuadorManifest = defineModule({
  code: 'loc-ec',
  kind: 'localization',
  localizationCode: 'ec',
  version: '0.2.0',
  label: 'Localización Ecuador',
  dependsOn: ['core'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: EcuadorLocalizationModule,
  settings: EcSettings,
  provides: [{ port: TaxIdValidatorPort, implementation: EcTaxIdValidator }, { port: ChartOfAccountsTemplatePort, implementation: EcChartOfAccounts },
    { port: PayrollRulesPort, implementation: EcPayrollRules }],
  entities: [{ code: 'ec.edocument', label: 'entity.ec_edocument', audit: true }],
  events: {
    subscribes: [
      { event: 'core.company.created', handler: SeedEcuadorCompanyHandler, mode: 'sync' },
      { event: 'sales.invoice.issued', handler: EcRegisterInvoice, mode: 'sync' },
      { event: 'sales.credit_note.issued', handler: EcRegisterCreditNote, mode: 'sync' },
      { event: 'purchasing.withholding.issued', handler: EcRegisterWithholding, mode: 'sync' },
      { event: 'sales.invoice.voided', handler: EcInvoiceVoided, mode: 'sync' },
      { event: 'purchasing.invoice.voided', handler: EcSupplierInvoiceVoided, mode: 'sync' },
      { event: 'sales.invoice.issued', handler: EcSendInvoice, mode: 'async' },
      { event: 'sales.credit_note.issued', handler: EcSendCreditNote, mode: 'async' },
      { event: 'purchasing.withholding.issued', handler: EcSendWithholding, mode: 'async' },
    ],
  },
  permissions: ['ec.document.read', 'ec.document.manage', 'ec.certificate.manage'],
  menus: [{
    id: 'ec', label: 'menu.einvoicing', icon: 'einvoicing', children: [
      { id: 'ec.documents', label: 'menu.edocuments', route: '/ec/documents', permission: 'ec.document.read' },
      { id: 'ec.settings', label: 'menu.einvoicingSettings', route: '/ec/settings', permission: 'ec.certificate.manage' },
    ],
  }],
});
