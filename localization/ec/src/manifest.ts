import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { CoreModule, TaxIdValidatorPort } from '@erp/core';
import { defineModule } from '@erp/module-sdk';
import { ChartOfAccountsTemplatePort } from '@erp/accounting/contracts';
import { EcChartOfAccounts } from './accounting-chart.js';
import { PayrollRulesPort } from '@erp/payroll/contracts';
import { EcPayrollRules } from './payroll-rules.js';
import { EcController, EcSetupController } from './api/ec.controller.js';
import { CertificatesService } from './application/certificates.service.js';
import { EcContext } from './application/ec-context.service.js';
import { EdocumentsService } from './application/edocuments.service.js';
import { WaybillsService } from './application/waybills.service.js';
import { FilingsService } from './application/filings.service.js';
import {
  EcDebitNoteVoided, EcInvoiceVoided, EcRegisterCreditNote, EcRegisterDebitNote, EcRegisterInvoice, EcRegisterWithholding, EcSendCreditNote, EcSendDebitNote, EcSendInvoice,
  EcSendWithholding, EcSupplierInvoiceVoided, EcRegisterPurchaseSettlement, EcSendPurchaseSettlement, EcSendWaybill,
} from './application/handlers.js';
import { EcTaxIdValidator } from './ec-tax-id.validator.js';
import { SeedEcuadorCompanyHandler } from './seed-company.handler.js';
import { EcSettings } from './settings.js';
import { EcProductionStep, EcSignatureStep } from './experience.js';
import { RucLookupService } from './application/ruc-lookup.service.js';
import { EcIncomingReader, ReceivedDocumentsService } from './application/incoming.service.js';
import { IncomingPurchaseReaderPortToken } from '@erp/purchasing/contracts';
import { TaxCalendarService, TaxCashflow, TaxObligationsWidget } from './application/tax-calendar.service.js';

const handlers = [EcRegisterInvoice, EcRegisterCreditNote, EcRegisterDebitNote, EcRegisterWithholding, EcInvoiceVoided, EcDebitNoteVoided, EcSupplierInvoiceVoided,
  EcSendInvoice, EcSendCreditNote, EcSendDebitNote, EcSendWithholding, EcRegisterPurchaseSettlement, EcSendPurchaseSettlement, EcSendWaybill];

@Module({
  imports: [CoreModule],
  controllers: [EcController, EcSetupController],
  providers: [EcTaxIdValidator, EcChartOfAccounts, EcPayrollRules, SeedEcuadorCompanyHandler, EcContext, CertificatesService, EdocumentsService, WaybillsService, FilingsService, EcSignatureStep, EcProductionStep, TaxCalendarService, TaxObligationsWidget, TaxCashflow, RucLookupService, EcIncomingReader, ReceivedDocumentsService, ...handlers],
  exports: [EdocumentsService],
})
export class EcuadorLocalizationModule {}

export const ecuadorManifest = defineModule({
  code: 'loc-ec',
  kind: 'localization',
  localizationCode: 'ec',
  version: '0.3.0',
  label: 'Localización Ecuador',
  dependsOn: ['core'],
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  nestModule: EcuadorLocalizationModule,
  settings: EcSettings,
  provides: [{ port: TaxIdValidatorPort, implementation: EcTaxIdValidator }, { port: ChartOfAccountsTemplatePort, implementation: EcChartOfAccounts },
    { port: PayrollRulesPort, implementation: EcPayrollRules }, { port: IncomingPurchaseReaderPortToken, implementation: EcIncomingReader }],
  entities: [{ code: 'ec.edocument', label: 'entity.ec_edocument', audit: true }, { code: 'ec.waybill', label: 'entity.ec_waybill', numbering: true, audit: true }],
  events: {
    publishes: ['ec.waybill.issued', 'ec.waybill.voided'],
    subscribes: [
      { event: 'core.company.created', handler: SeedEcuadorCompanyHandler, mode: 'sync' },
      { event: 'sales.invoice.issued', handler: EcRegisterInvoice, mode: 'sync' },
      { event: 'sales.credit_note.issued', handler: EcRegisterCreditNote, mode: 'sync' },
      { event: 'sales.debit_note.issued', handler: EcRegisterDebitNote, mode: 'sync' },
      { event: 'purchasing.purchase_settlement.issued', handler: EcRegisterPurchaseSettlement, mode: 'sync' },
      { event: 'purchasing.withholding.issued', handler: EcRegisterWithholding, mode: 'sync' },
      { event: 'sales.debit_note.voided', handler: EcDebitNoteVoided, mode: 'sync' },
      { event: 'sales.invoice.voided', handler: EcInvoiceVoided, mode: 'sync' },
      { event: 'purchasing.invoice.voided', handler: EcSupplierInvoiceVoided, mode: 'sync' },
      { event: 'sales.invoice.issued', handler: EcSendInvoice, mode: 'async' },
      { event: 'sales.credit_note.issued', handler: EcSendCreditNote, mode: 'async' },
      { event: 'sales.debit_note.issued', handler: EcSendDebitNote, mode: 'async' },
      { event: 'purchasing.purchase_settlement.issued', handler: EcSendPurchaseSettlement, mode: 'async' },
      { event: 'purchasing.withholding.issued', handler: EcSendWithholding, mode: 'async' },
      { event: 'ec.waybill.issued', handler: EcSendWaybill, mode: 'async' },
    ],
  },
  widgets: [{ code: 'loc-ec.obligations', label: 'Obligaciones con el SRI', permission: 'ec.filing.read', size: 'md', order: 12, provider: TaxObligationsWidget }],
  cashflows: [{ code: 'loc-ec.taxes', label: 'Impuestos', permission: 'ec.filing.read', source: TaxCashflow }],
  checklist: [
    { code: 'loc-ec.signature', label: 'Suba su firma electrónica', description: 'El archivo .p12 y su clave, para firmar facturas, retenciones y demás comprobantes.', link: '/ec/settings',
      permission: 'ec.certificate.manage', order: 20, check: EcSignatureStep },
    { code: 'loc-ec.production', label: 'Pase al ambiente de producción del SRI', description: 'Cuando las pruebas salgan bien: solo en producción los comprobantes tienen validez.', link: '/ec/settings',
      permission: 'ec.certificate.manage', order: 90, check: EcProductionStep },
  ],
  permissions: ['ec.document.read', 'ec.document.manage', 'ec.certificate.manage', 'ec.waybill.read', 'ec.waybill.write', 'ec.filing.read'],
  menus: [{
    id: 'ec', label: 'menu.einvoicing', icon: 'einvoicing', children: [
      { id: 'ec.documents', label: 'menu.edocuments', route: '/ec/documents', permission: 'ec.document.read' },
      { id: 'ec.waybills', label: 'menu.waybills', route: '/ec/waybills', permission: 'ec.waybill.read' },
      { id: 'ec.obligations', label: 'menu.taxObligations', route: '/ec/obligations', permission: 'ec.filing.read' },
      { id: 'ec.received', label: 'menu.receivedDocs', route: '/ec/received', permission: 'ec.filing.read' },
      { id: 'ec.filings', label: 'menu.filings', route: '/ec/filings', permission: 'ec.filing.read' },
      { id: 'ec.settings', label: 'menu.einvoicingSettings', route: '/ec/settings', permission: 'ec.certificate.manage' },
    ],
  }],
});
