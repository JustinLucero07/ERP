import { Injectable } from '@nestjs/common';
import type { CompanyCreated, ModuleEnabled } from '@erp/core';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import type { PayrollPaymentPosted } from '@erp/payroll/contracts';
import type { SupplierPaymentPosted, SupplierPaymentVoided } from '@erp/purchasing/contracts';
import type { CollectionPosted, CollectionVoided } from '@erp/sales/contracts';
import { BankingService } from './banking.service.js';

@Injectable()
export class BankingCompanyCreated implements EventHandler<EventPayload<typeof CompanyCreated>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof CompanyCreated>>) { if (e.payload.enabledModules.includes('banking')) await this.banking.seed(); }
}

@Injectable()
export class BankingModuleEnabled implements EventHandler<EventPayload<typeof ModuleEnabled>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof ModuleEnabled>>) { if (e.payload.moduleCode === 'banking') await this.banking.seed(); }
}

@Injectable()
export class BankSupplierPayment implements EventHandler<EventPayload<typeof SupplierPaymentPosted>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof SupplierPaymentPosted>>) {
    const p = e.payload;
    if (!p.bankAccountId) return;
    await this.banking.fromDocument({ sourceEntity: 'purchasing.payment', sourceId: p.paymentId, bankAccountId: p.bankAccountId, date: p.docDate, amount: p.amount, currency: p.currency,
      kind: 'payment', description: `Pago ${p.number}`, reference: p.number, partyId: p.supplierId });
  }
}

@Injectable()
export class BankCollection implements EventHandler<EventPayload<typeof CollectionPosted>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof CollectionPosted>>) {
    const p = e.payload;
    if (!p.bankAccountId) return;
    await this.banking.fromDocument({ sourceEntity: 'sales.collection', sourceId: p.collectionId, bankAccountId: p.bankAccountId, date: p.docDate, amount: p.amount, currency: p.currency,
      kind: 'collection', description: `Cobro ${p.number}`, reference: p.number, partyId: p.customerId });
  }
}

@Injectable()
export class BankSupplierPaymentVoided implements EventHandler<EventPayload<typeof SupplierPaymentVoided>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof SupplierPaymentVoided>>) { await this.banking.voidFromDocument('purchasing.payment', e.payload.paymentId, e.payload.reason); }
}

@Injectable()
export class BankCollectionVoided implements EventHandler<EventPayload<typeof CollectionVoided>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof CollectionVoided>>) { await this.banking.voidFromDocument('sales.collection', e.payload.collectionId, e.payload.reason); }
}

@Injectable()
export class BankPayrollPayment implements EventHandler<EventPayload<typeof PayrollPaymentPosted>> {
  constructor(private readonly banking: BankingService) {}
  async handle(e: DomainEvent<EventPayload<typeof PayrollPaymentPosted>>) {
    const p = e.payload;
    if (!p.bankAccountId) return;
    await this.banking.fromDocument({ sourceEntity: 'payroll.run', sourceId: p.runId, bankAccountId: p.bankAccountId, date: p.date, amount: p.amount, currency: p.currency,
      kind: 'payment', description: `Pago rol de pagos ${p.number}`, reference: p.number });
  }
}
