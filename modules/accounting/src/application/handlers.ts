import { Inject, Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import { ChartService } from './chart.service.js';
import { PostingService } from './posting.service.js';

@Injectable()
export class AccountingCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly chart: ChartService) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('accounting')) await this.chart.seed(); }
}

@Injectable()
export class AccountingModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly chart: ChartService) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) { if (e.payload.moduleCode === 'accounting') await this.chart.seed(); }
}

/**
 * One subscriber class per event (subscriber names must be unique); all delegate to the posting engine and run in the
 * transaction of the business document.
 */
abstract class Poster implements EventHandler<unknown> {
  constructor(protected readonly posting: PostingService) {}
  async handle(e: DomainEvent<unknown>) { await this.posting.handle(e as DomainEvent); }
}
const poster = (name: string) => {
  @Injectable()
  class P extends Poster { constructor(@Inject(PostingService) posting: PostingService) { super(posting); } }
  Object.defineProperty(P, 'name', { value: name });
  return P;
};

export const PostSalesInvoice = poster('PostSalesInvoice');
export const PostCreditNote = poster('PostCreditNote');
export const PostCollection = poster('PostCollection');
export const PostDebitNote = poster('PostDebitNote');
export const ReverseDebitNote = poster('ReverseDebitNote');
export const PostSupplierInvoice = poster('PostSupplierInvoice');
export const PostSupplierPayment = poster('PostSupplierPayment');
export const PostStockMovement = poster('PostStockMovement');
export const PostBankMovement = poster('PostBankMovement');
export const PostBankTransfer = poster('PostBankTransfer');
export const ReverseSalesInvoice = poster('ReverseSalesInvoice');
export const ReverseCollection = poster('ReverseCollection');
export const ReverseSupplierInvoice = poster('ReverseSupplierInvoice');
export const ReverseSupplierPayment = poster('ReverseSupplierPayment');
export const ReverseBankMovement = poster('ReverseBankMovement');
export const ReverseBankTransfer = poster('ReverseBankTransfer');
export const PostPayrollRun = poster('PostPayrollRun');
export const PostPayrollPayment = poster('PostPayrollPayment');
export const ReversePayrollRun = poster('ReversePayrollRun');
export const PostGenericRequest = poster('PostGenericRequest');
export const ReverseGenericRequest = poster('ReverseGenericRequest');

export const POSTING_SUBSCRIPTIONS = [
  ['sales.invoice.issued', PostSalesInvoice], ['sales.credit_note.issued', PostCreditNote], ['sales.payment.received', PostCollection],
  ['sales.debit_note.issued', PostDebitNote], ['sales.debit_note.voided', ReverseDebitNote],
  ['purchasing.invoice.posted', PostSupplierInvoice], ['purchasing.payment.posted', PostSupplierPayment], ['inventory.movement.posted', PostStockMovement],
  ['banking.movement.posted', PostBankMovement], ['banking.transfer.posted', PostBankTransfer],
  ['sales.invoice.voided', ReverseSalesInvoice], ['sales.payment.voided', ReverseCollection], ['purchasing.invoice.voided', ReverseSupplierInvoice],
  ['purchasing.payment.voided', ReverseSupplierPayment], ['banking.movement.voided', ReverseBankMovement], ['banking.transfer.voided', ReverseBankTransfer],
  ['payroll.payroll_run.approved', PostPayrollRun], ['payroll.payment.posted', PostPayrollPayment], ['payroll.payroll_run.voided', ReversePayrollRun],
  ['accounting.posting.requested', PostGenericRequest], ['accounting.reversal.requested', ReverseGenericRequest],
] as const;
