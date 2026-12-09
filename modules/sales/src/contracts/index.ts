import { z } from 'zod';
import { defineEvent, definePort } from '@erp/module-sdk';

/** Public API of the sales module. */
export const SALES_ENTITIES = {
  quotation: 'sales.quotation', order: 'sales.order', delivery: 'sales.delivery', invoice: 'sales.invoice', creditNote: 'sales.credit_note', debitNote: 'sales.debit_note', collection: 'sales.collection',
} as const;

const tax = z.object({ taxId: z.uuid(), code: z.string(), kind: z.string(), rate: z.string(), base: z.string(), amount: z.string(), locData: z.record(z.string(), z.unknown()) });

/**
 * Complete, self-contained fiscal picture of an issued sales document. Localizations build the official
 * electronic document from it (without reading sales tables), and webhooks forward it to other systems.
 */
export const FiscalDocumentSnapshot = z.object({
  documentId: z.uuid(),
  kind: z.enum(['invoice', 'credit_note', 'debit_note']),
  number: z.string(),
  date: z.string(),
  dueDate: z.string().nullable(),
  currency: z.string(),
  branch: z.object({ id: z.uuid().optional(), code: z.string(), name: z.string(), address: z.string().nullable() }),
  customer: z.object({ partyId: z.uuid(), idType: z.string(), idNumber: z.string(), legalName: z.string(), email: z.string().nullable(), address: z.string().nullable(), phone: z.string().nullable() }),
  subtotal: z.string(), discount: z.string(), taxTotal: z.string(), total: z.string(),
  lines: z.array(z.object({ productId: z.uuid().nullable().optional(), code: z.string(), description: z.string(), qty: z.string(), unitPrice: z.string(), discount: z.string(), subtotal: z.string(), taxes: z.array(tax) })),
  taxes: z.array(tax),
  payments: z.array(z.object({ method: z.string(), amount: z.string(), termDays: z.number() })),
  modifies: z.object({ documentId: z.uuid(), number: z.string(), date: z.string() }).nullable(),
  reason: z.string().nullable(),
  additionalInfo: z.record(z.string(), z.string()),
});
export type FiscalDocumentSnapshot = z.infer<typeof FiscalDocumentSnapshot>;

export const SalesOrderConfirmed = defineEvent({
  type: 'sales.order.confirmed', aggregateType: SALES_ENTITIES.order,
  schema: z.object({ orderId: z.uuid(), number: z.string(), customerId: z.uuid(), total: z.string() }),
});
export const DeliveryPosted = defineEvent({
  type: 'sales.delivery.posted', aggregateType: SALES_ENTITIES.delivery,
  schema: z.object({ deliveryId: z.uuid(), number: z.string(), customerId: z.uuid(), orderId: z.uuid().nullable(), costTotal: z.string() }),
});
export const DeliveryVoided = defineEvent({
  type: 'sales.delivery.voided', aggregateType: SALES_ENTITIES.delivery,
  schema: z.object({ deliveryId: z.uuid(), number: z.string(), reason: z.string() }),
});
export const SalesInvoiceIssued = defineEvent({
  type: 'sales.invoice.issued', aggregateType: SALES_ENTITIES.invoice,
  schema: z.object({ invoiceId: z.uuid(), customerId: z.uuid(), costTotal: z.string(), snapshot: FiscalDocumentSnapshot }),
});
export const SalesInvoiceVoided = defineEvent({
  type: 'sales.invoice.voided', aggregateType: SALES_ENTITIES.invoice,
  schema: z.object({ invoiceId: z.uuid(), number: z.string(), reason: z.string() }),
});
export const CreditNoteIssued = defineEvent({
  type: 'sales.credit_note.issued', aggregateType: SALES_ENTITIES.creditNote,
  schema: z.object({ creditNoteId: z.uuid(), invoiceId: z.uuid(), customerId: z.uuid(), returnedCost: z.string(), snapshot: FiscalDocumentSnapshot }),
});
export const DebitNoteIssued = defineEvent({
  type: 'sales.debit_note.issued', aggregateType: SALES_ENTITIES.debitNote,
  schema: z.object({ debitNoteId: z.uuid(), invoiceId: z.uuid(), customerId: z.uuid(), snapshot: FiscalDocumentSnapshot }),
});
export const DebitNoteVoided = defineEvent({
  type: 'sales.debit_note.voided', aggregateType: SALES_ENTITIES.debitNote,
  schema: z.object({ debitNoteId: z.uuid(), invoiceId: z.uuid(), number: z.string(), reason: z.string() }),
});
export const CollectionPosted = defineEvent({
  type: 'sales.payment.received', aggregateType: SALES_ENTITIES.collection,
  schema: z.object({ collectionId: z.uuid(), number: z.string(), customerId: z.uuid(), docDate: z.string(), method: z.string(), amount: z.string(), currency: z.string(),
    allocations: z.array(z.object({ invoiceId: z.uuid(), amount: z.string() })), unallocated: z.string(),
    /** cash box or bank account where the money went (banking module); null = by payment method */
    bankAccountId: z.uuid().nullable().optional() }),
});
export const CollectionVoided = defineEvent({
  type: 'sales.payment.voided', aggregateType: SALES_ENTITIES.collection,
  schema: z.object({ collectionId: z.uuid(), number: z.string(), reason: z.string() }),
});

/** Invoicing from other modules and verticals (recurring contract billing, services, rentals…). */
export interface SalesInvoiceRequest {
  customerId: string;
  docDate: string;
  /** defaults to the company's first branch */
  branchId?: string | null;
  warehouseId?: string | null;
  paymentMethod?: 'cash' | 'transfer' | 'check' | 'card' | 'credit' | 'other';
  paymentTermsDays?: number;
  notes?: string | null;
  lines: Array<{ productId?: string | null; description?: string | null; qty: string; unitPrice?: string | null; taxIds?: string[] | null }>;
  /** issue right away (number, receivable, electronic document) or leave as draft for review */
  issue: boolean;
}
export interface SalesInvoiceResult { id: string; number: string | null; status: string; subtotal: string; taxTotal: string; total: string }
/** A payment received through another module (POS, rent installments, deposits). Without allocations it stays as a customer advance. */
export interface SalesCollectionRequest {
  customerId: string;
  docDate: string;
  method: 'cash' | 'transfer' | 'check' | 'card' | 'other';
  amount: string;
  reference?: string | null;
  notes?: string | null;
  /** cash box or bank account (banking module) where the money went */
  bankAccountId?: string | null;
  allocations: Array<{ invoiceId: string; amount: string }>;
}
export interface SalesCollectionResult { id: string; number: string; amount: string; unallocated: string }
export interface SalesInvoiceSummary {
  id: string; number: string | null; customerId: string; docDate: string; dueDate: string; status: 'draft' | 'posted' | 'voided';
  subtotal: string; total: string; creditedAmount: string; paidAmount: string; balance: string; paymentStatus: 'open' | 'partial' | 'paid'; createdBy: string | null;
  lines: Array<{ productId: string | null; subtotal: string }>;
}
/** Goods that leave with a delivery or a direct invoice (what a waybill / guía de remisión must cover). */
export interface SalesShipment {
  source: 'delivery' | 'invoice'; id: string; number: string | null; docDate: string; status: 'draft' | 'posted' | 'voided';
  customerId: string; warehouseId: string | null; branchId: string | null; shipTo: string | null;
  carrier: { name: string | null; idNumber: string | null; plate: string | null };
  lines: Array<{ productId: string | null; description: string | null; qty: string; uomId: string | null }>;
  /** the invoice that supports the move (number and date), when there is one */
  invoice: { id: string; number: string | null; docDate: string } | null;
}
export interface SalesPort {
  createInvoice(input: SalesInvoiceRequest): Promise<SalesInvoiceResult>;
  collect(input: SalesCollectionRequest): Promise<SalesCollectionResult>;
  /** issued (and voided) invoices by id or by date range, with balance and lines; drafts are excluded */
  invoices(query: { ids?: string[]; from?: string; to?: string; customerIds?: string[] }): Promise<SalesInvoiceSummary[]>;
  shipment(source: { deliveryId: string } | { invoiceId: string }): Promise<SalesShipment>;
}
export const SalesPortToken = definePort<SalesPort>('sales.SalesPort');
