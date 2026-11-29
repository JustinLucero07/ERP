import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the purchasing module. */
export const PURCHASING_ENTITIES = {
  request: 'purchasing.request', order: 'purchasing.order', receipt: 'purchasing.receipt', invoice: 'purchasing.invoice', payment: 'purchasing.payment',
  withholding: 'purchasing.withholding',
} as const;

export const PurchaseOrderApproved = defineEvent({
  type: 'purchasing.order.approved', aggregateType: PURCHASING_ENTITIES.order,
  schema: z.object({ orderId: z.uuid(), number: z.string(), supplierId: z.uuid(), total: z.string(), currency: z.string() }),
});

export const GoodsReceiptPosted = defineEvent({
  type: 'purchasing.receipt.posted', aggregateType: PURCHASING_ENTITIES.receipt,
  schema: z.object({ receiptId: z.uuid(), number: z.string(), supplierId: z.uuid(), orderId: z.uuid().nullable(), warehouseId: z.uuid(), totalCost: z.string() }),
});

export const GoodsReceiptVoided = defineEvent({
  type: 'purchasing.receipt.voided', aggregateType: PURCHASING_ENTITIES.receipt,
  schema: z.object({ receiptId: z.uuid(), number: z.string(), reason: z.string() }),
});

export const SupplierInvoicePosted = defineEvent({
  type: 'purchasing.invoice.posted', aggregateType: PURCHASING_ENTITIES.invoice,
  schema: z.object({
    invoiceId: z.uuid(), number: z.string(), supplierId: z.uuid(), supplierNumber: z.string(), docDate: z.string(), dueDate: z.string(),
    currency: z.string(), exchangeRate: z.string(), subtotal: z.string(), taxTotal: z.string(), total: z.string(),
    taxes: z.array(z.object({ taxId: z.uuid(), code: z.string(), rate: z.string(), base: z.string(), amount: z.string() })),
    lines: z.array(z.object({ productId: z.uuid().nullable(), receiptLineId: z.uuid().nullable(), subtotal: z.string(),
      /** value (base currency) at which the matched receipt entered the stock; null when not received */
      receivedCost: z.string().nullable().optional() })),
    branchId: z.uuid().optional(),
    withholdingTotal: z.string().optional(),
    /** amount owed to the supplier (total − withholdings) */
    balance: z.string().optional(),
    withholdings: z.array(z.object({ taxId: z.uuid(), code: z.string(), kind: z.string(), base: z.string(), amount: z.string() })).optional(),
  }),
});

export const SupplierInvoiceVoided = defineEvent({
  type: 'purchasing.invoice.voided', aggregateType: PURCHASING_ENTITIES.invoice,
  schema: z.object({ invoiceId: z.uuid(), number: z.string(), reason: z.string() }),
});

export const SupplierPaymentPosted = defineEvent({
  type: 'purchasing.payment.posted', aggregateType: PURCHASING_ENTITIES.payment,
  schema: z.object({
    paymentId: z.uuid(), number: z.string(), supplierId: z.uuid(), docDate: z.string(), method: z.string(), amount: z.string(), currency: z.string(),
    allocations: z.array(z.object({ invoiceId: z.uuid(), amount: z.string() })), unallocated: z.string(),
    /** cash box or bank account the money came from (banking module); null = by payment method */
    bankAccountId: z.uuid().nullable().optional(),
  }),
});

export const SupplierPaymentVoided = defineEvent({
  type: 'purchasing.payment.voided', aggregateType: PURCHASING_ENTITIES.payment,
  schema: z.object({ paymentId: z.uuid(), number: z.string(), reason: z.string() }),
});

const whTax = z.object({ taxId: z.uuid(), code: z.string(), kind: z.string(), rate: z.string(), base: z.string(), amount: z.string(), locData: z.record(z.string(), z.unknown()) });

/** Self-contained fiscal picture of a withholding voucher (localizations build the electronic document from it). */
export const WithholdingSnapshot = z.object({
  invoiceId: z.uuid(),
  number: z.string(),
  date: z.string(),
  fiscalPeriod: z.string(), // MM/YYYY
  branch: z.object({ code: z.string(), name: z.string(), address: z.string().nullable() }),
  supplier: z.object({ partyId: z.uuid(), idType: z.string(), idNumber: z.string(), legalName: z.string(), email: z.string().nullable(), address: z.string().nullable(), kind: z.string() }),
  supportDocument: z.object({ number: z.string(), date: z.string(), authorization: z.string().nullable(), subtotal: z.string(), total: z.string(), taxes: z.array(whTax) }),
  withholdings: z.array(whTax),
  total: z.string(),
});
export type WithholdingSnapshot = z.infer<typeof WithholdingSnapshot>;

export const WithholdingIssued = defineEvent({
  type: 'purchasing.withholding.issued', aggregateType: PURCHASING_ENTITIES.invoice,
  schema: z.object({ invoiceId: z.uuid(), snapshot: WithholdingSnapshot }),
});
