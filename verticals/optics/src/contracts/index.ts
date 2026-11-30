import { z } from 'zod';
import { defineEvent } from '@erp/module-sdk';

/** Public API of the optics / health / clinics vertical. */
export const OPTICS_ENTITIES = {
  patient: 'optics.patient', appointment: 'optics.appointment', encounter: 'optics.encounter', prescription: 'optics.prescription', labOrder: 'optics.lab_order',
} as const;

export const AppointmentAttended = defineEvent({
  type: 'optics.appointment.attended', aggregateType: OPTICS_ENTITIES.appointment,
  schema: z.object({ appointmentId: z.uuid(), patientId: z.uuid(), practitionerId: z.uuid(), startsAt: z.string() }),
});
export const EncounterSigned = defineEvent({
  type: 'optics.encounter.signed', aggregateType: OPTICS_ENTITIES.encounter,
  schema: z.object({ encounterId: z.uuid(), patientId: z.uuid(), practitionerId: z.uuid(), date: z.string() }),
});
export const LabOrderStatusChanged = defineEvent({
  type: 'optics.lab_order.status_changed', aggregateType: OPTICS_ENTITIES.labOrder,
  schema: z.object({ labOrderId: z.uuid(), number: z.string(), patientId: z.uuid(), status: z.string() }),
});
