import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the real estate vertical. */
export const REAL_ESTATE_ENTITIES = {
  property: 'real_estate.property', lease: 'real_estate.lease', sale: 'real_estate.sale_contract', maintenance: 'real_estate.maintenance_request',
} as const;

export const LeaseActivated = defineEvent({
  type: 'real_estate.lease.activated', aggregateType: REAL_ESTATE_ENTITIES.lease,
  schema: z.object({ leaseId: z.uuid(), number: z.string(), propertyId: z.uuid(), tenantId: z.uuid(), rent: z.string() }),
});
export const LeaseEnded = defineEvent({
  type: 'real_estate.lease.ended', aggregateType: REAL_ESTATE_ENTITIES.lease,
  schema: z.object({ leaseId: z.uuid(), number: z.string(), propertyId: z.uuid(), reason: z.string().nullable() }),
});
export const PropertySold = defineEvent({
  type: 'real_estate.property.sold', aggregateType: REAL_ESTATE_ENTITIES.sale,
  schema: z.object({ saleId: z.uuid(), number: z.string(), propertyId: z.uuid(), buyerId: z.uuid(), price: z.string() }),
});
export const InstallmentInvoiced = defineEvent({
  type: 'real_estate.installment.invoiced', aggregateType: 'real_estate.installment',
  schema: z.object({ installmentId: z.uuid(), contractKind: z.enum(['lease', 'sale']), contractId: z.uuid(), seq: z.number(), invoiceId: z.uuid(), amount: z.string() }),
});
