import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the field-services vertical. */
export const FIELD_ENTITIES = { contract: 'field_services.contract', workOrder: 'field_services.work_order' } as const;

export const WorkOrderCompleted = defineEvent({
  type: 'field_services.work_order.completed', aggregateType: FIELD_ENTITIES.workOrder,
  schema: z.object({ workOrderId: z.uuid(), number: z.string(), customerId: z.uuid(), contractId: z.uuid().nullable(), completedAt: z.string(), suppliesCost: z.string(), laborCost: z.string() }),
});
export const ContractBillingDue = defineEvent({
  type: 'field_services.contract.billed', aggregateType: FIELD_ENTITIES.contract,
  schema: z.object({ contractId: z.uuid(), number: z.string(), periodStart: z.string(), periodEnd: z.string(), amount: z.string(), invoiceId: z.uuid() }),
});
