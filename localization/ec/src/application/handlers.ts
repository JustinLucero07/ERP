import { Injectable } from '@nestjs/common';
import type { DomainEvent, EventHandler, EventPayload } from '@erp/module-sdk';
import type { PurchaseSettlementIssued, SupplierInvoiceVoided, WithholdingIssued } from '@erp/purchasing/contracts';
import type { CreditNoteIssued, DebitNoteIssued, DebitNoteVoided, SalesInvoiceIssued, SalesInvoiceVoided } from '@erp/sales/contracts';
import { EcContext } from './ec-context.service.js';
import { EdocumentsService, SOURCE } from './edocuments.service.js';
import type { WaybillIssued } from './waybills.service.js';

/** Thrown to make the queue retry later with exponential backoff (SRI offline or still processing). */
export class SriRetryLater extends Error {}

abstract class AsyncSender {
  constructor(protected readonly edocs: EdocumentsService, protected readonly ec: EcContext) {}
  protected async send(sourceEntity: string, sourceId: string): Promise<void> {
    if (!(await this.ec.settings()).autoSend) return;
    const out = await this.edocs.processBySource(sourceEntity, sourceId);
    if (out?.retry) throw new SriRetryLater(`Comprobante ${sourceEntity}:${sourceId} aún sin autorización (${out.status}); se reintentará`);
  }
}

// ----- sync: the electronic document is created (and its XML validated) in the same transaction as the sale -----

@Injectable()
export class EcRegisterInvoice implements EventHandler<EventPayload<typeof SalesInvoiceIssued>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof SalesInvoiceIssued>>) { await this.edocs.registerSales(SOURCE.invoice, e.payload.snapshot); }
}

@Injectable()
export class EcRegisterCreditNote implements EventHandler<EventPayload<typeof CreditNoteIssued>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof CreditNoteIssued>>) { await this.edocs.registerSales(SOURCE.creditNote, e.payload.snapshot); }
}

@Injectable()
export class EcRegisterDebitNote implements EventHandler<EventPayload<typeof DebitNoteIssued>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof DebitNoteIssued>>) { await this.edocs.registerSales(SOURCE.debitNote, e.payload.snapshot); }
}

@Injectable()
export class EcDebitNoteVoided implements EventHandler<EventPayload<typeof DebitNoteVoided>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof DebitNoteVoided>>) { await this.edocs.markSourceVoided(SOURCE.debitNote, e.payload.debitNoteId, e.payload.reason); }
}

@Injectable()
export class EcRegisterPurchaseSettlement implements EventHandler<EventPayload<typeof PurchaseSettlementIssued>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof PurchaseSettlementIssued>>) { await this.edocs.registerPurchaseSettlement(e.payload.snapshot); }
}

@Injectable()
export class EcSendPurchaseSettlement extends AsyncSender implements EventHandler<EventPayload<typeof PurchaseSettlementIssued>> {
  constructor(edocs: EdocumentsService, ec: EcContext) { super(edocs, ec); }
  handle(e: DomainEvent<EventPayload<typeof PurchaseSettlementIssued>>) { return this.send(SOURCE.purchaseSettlement, e.payload.invoiceId); }
}

@Injectable()
export class EcRegisterWithholding implements EventHandler<EventPayload<typeof WithholdingIssued>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof WithholdingIssued>>) { await this.edocs.registerWithholding(e.payload.snapshot); }
}

@Injectable()
export class EcInvoiceVoided implements EventHandler<EventPayload<typeof SalesInvoiceVoided>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof SalesInvoiceVoided>>) { await this.edocs.markSourceVoided(SOURCE.invoice, e.payload.invoiceId, e.payload.reason); }
}

@Injectable()
export class EcSupplierInvoiceVoided implements EventHandler<EventPayload<typeof SupplierInvoiceVoided>> {
  constructor(private readonly edocs: EdocumentsService) {}
  async handle(e: DomainEvent<EventPayload<typeof SupplierInvoiceVoided>>) {
    await this.edocs.markSourceVoided(SOURCE.withholding, e.payload.invoiceId, e.payload.reason);
    await this.edocs.markSourceVoided(SOURCE.purchaseSettlement, e.payload.invoiceId, e.payload.reason);
  }
}

// ----- async: sign, send and authorize after commit (the SRI being down never blocks a sale) -----

@Injectable()
export class EcSendInvoice extends AsyncSender implements EventHandler<EventPayload<typeof SalesInvoiceIssued>> {
  constructor(edocs: EdocumentsService, ec: EcContext) { super(edocs, ec); }
  handle(e: DomainEvent<EventPayload<typeof SalesInvoiceIssued>>) { return this.send(SOURCE.invoice, e.payload.invoiceId); }
}

@Injectable()
export class EcSendCreditNote extends AsyncSender implements EventHandler<EventPayload<typeof CreditNoteIssued>> {
  constructor(edocs: EdocumentsService, ec: EcContext) { super(edocs, ec); }
  handle(e: DomainEvent<EventPayload<typeof CreditNoteIssued>>) { return this.send(SOURCE.creditNote, e.payload.creditNoteId); }
}

@Injectable()
export class EcSendDebitNote extends AsyncSender implements EventHandler<EventPayload<typeof DebitNoteIssued>> {
  constructor(edocs: EdocumentsService, ec: EcContext) { super(edocs, ec); }
  handle(e: DomainEvent<EventPayload<typeof DebitNoteIssued>>) { return this.send(SOURCE.debitNote, e.payload.debitNoteId); }
}

@Injectable()
export class EcSendWaybill extends AsyncSender implements EventHandler<EventPayload<typeof WaybillIssued>> {
  constructor(edocs: EdocumentsService, ec: EcContext) { super(edocs, ec); }
  handle(e: DomainEvent<EventPayload<typeof WaybillIssued>>) { return this.send(SOURCE.waybill, e.payload.waybillId); }
}

@Injectable()
export class EcSendWithholding extends AsyncSender implements EventHandler<EventPayload<typeof WithholdingIssued>> {
  constructor(edocs: EdocumentsService, ec: EcContext) { super(edocs, ec); }
  handle(e: DomainEvent<EventPayload<typeof WithholdingIssued>>) { return this.send(SOURCE.withholding, e.payload.invoiceId); }
}
