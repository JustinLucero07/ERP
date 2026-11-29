import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the manufacturing vertical. */
export const MANUFACTURING_ENTITIES = { order: 'manufacturing.order', bom: 'manufacturing.bom' } as const;

export const ProductionCompleted = defineEvent({
  type: 'manufacturing.production_order.closed', aggregateType: MANUFACTURING_ENTITIES.order,
  schema: z.object({
    orderId: z.uuid(), number: z.string(), productId: z.uuid(), lotCode: z.string().nullable(), plannedQty: z.string(), actualQty: z.string(),
    materials: z.string(), labor: z.string(), overhead: z.string(), unitCost: z.string(), yieldPct: z.string(),
  }),
});
export const ProductionVoided = defineEvent({
  type: 'manufacturing.production_order.voided', aggregateType: MANUFACTURING_ENTITIES.order,
  schema: z.object({ orderId: z.uuid(), number: z.string(), reason: z.string() }),
});
