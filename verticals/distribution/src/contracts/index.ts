import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the distribution / retail vertical. */
export const DISTRIBUTION_ENTITIES = { session: 'distribution.pos_session', route: 'distribution.route', commissionRun: 'distribution.commission_run' } as const;

export const PosSessionClosed = defineEvent({
  type: 'distribution.pos_session.closed', aggregateType: DISTRIBUTION_ENTITIES.session,
  schema: z.object({ sessionId: z.uuid(), terminalId: z.uuid(), expectedCash: z.string(), counted: z.string(), difference: z.string() }),
});
export const RouteVisitRecorded = defineEvent({
  type: 'distribution.route_visit.recorded', aggregateType: DISTRIBUTION_ENTITIES.route,
  schema: z.object({ visitId: z.uuid(), routeId: z.uuid(), sellerId: z.uuid(), customerId: z.uuid(), status: z.string(), invoiceId: z.uuid().nullable() }),
});
export const CommissionsApproved = defineEvent({
  type: 'distribution.commission.approved', aggregateType: DISTRIBUTION_ENTITIES.commissionRun,
  schema: z.object({ runId: z.uuid(), periodFrom: z.string(), periodTo: z.string(), total: z.string() }),
});
