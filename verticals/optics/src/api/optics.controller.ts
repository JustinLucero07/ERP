import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, ModuleCode, RequirePermission, ValidBody, ValidQuery } from '@erp/core';
import { isDateOnly } from '@erp/kernel';
import { ClinicService } from '../application/clinic.service.js';
import { RecordsService } from '../application/records.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida');
const dateTime = z.iso.datetime({ offset: true });
const num = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/, 'Número inválido'));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida');
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional();
const PartyData = z.object({ idType: z.enum(['national_id', 'passport', 'foreign_id', 'tax_id']), idNumber: z.string().trim().min(5).max(20), legalName: z.string().trim().min(3).max(200),
  email: opt(z.email()), phone: opt(z.string().max(30)) });
const PatientBody = z.object({ partyId: opt(z.uuid()), party: opt(PartyData), birthDate: opt(date), sex: opt(z.enum(['female', 'male', 'other'])), bloodType: opt(z.string().max(5)),
  allergies: opt(z.string().max(2000)), occupation: opt(z.string().max(100)), emergencyContact: opt(z.string().max(200)), insurance: opt(z.string().max(200)), notes: opt(z.string().max(2000)),
  isActive: z.boolean().optional() });
const PractitionerBody = z.object({ partyId: opt(z.uuid()), party: opt(PartyData), userId: opt(z.uuid()), code: z.string().trim().min(1).max(20), specialty: z.string().trim().min(2).max(100),
  licenseNumber: opt(z.string().max(40)), color: opt(z.string().regex(/^#[0-9a-fA-F]{6}$/)), isActive: z.boolean().optional(),
  schedule: z.array(z.object({ weekday: z.number().int().min(1).max(7), startTime: time, endTime: time })).max(50).optional() });
const TypeBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), minutes: z.number().int().min(5).max(480), serviceProductId: opt(z.uuid()),
  recordTemplateId: opt(z.uuid()), color: opt(z.string().max(20)), isActive: z.boolean().optional() });
const Payment = z.object({ method: z.enum(['cash', 'transfer', 'card', 'check', 'other']), amount: opt(num), bankAccountId: opt(z.uuid()), reference: opt(z.string().max(60)) });
const AppointmentBody = z.object({ patientId: z.uuid(), practitionerId: z.uuid(), appointmentTypeId: z.uuid(), startsAt: dateTime, reason: opt(z.string().max(500)), notes: opt(z.string().max(1000)),
  allowOutsideSchedule: z.boolean().optional() });
const FieldDef = z.object({ key: z.string(), label: z.string().trim().min(1).max(120), type: z.enum(['text', 'textarea', 'number', 'select', 'boolean', 'date', 'refraction', 'vitals']),
  unit: opt(z.string().max(20)), options: opt(z.array(z.string().max(80)).max(50)), required: z.boolean().optional(), min: opt(z.number()), max: opt(z.number()) });
const TemplateBody = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), specialty: opt(z.string().max(100)), isActive: z.boolean().optional(),
  sections: z.array(z.object({ key: z.string(), title: z.string().trim().min(1).max(100), fields: z.array(FieldDef).max(60) })).max(30) });
const Values = z.record(z.string(), z.unknown());
const EncounterBody = z.object({ patientId: z.uuid(), appointmentId: opt(z.uuid()), practitionerId: opt(z.uuid()), templateId: opt(z.uuid()), encounterDate: opt(date),
  chiefComplaint: opt(z.string().max(1000)), values: Values.optional() });
const EncounterUpdate = z.object({ chiefComplaint: opt(z.string().max(1000)), values: Values, diagnosisCode: opt(z.string().max(20)), diagnosis: opt(z.string().max(2000)), plan: opt(z.string().max(4000)) });
const Eye = z.object({ sphere: opt(z.string().max(8)), cylinder: opt(z.string().max(8)), axis: opt(z.string().max(4)), add: opt(z.string().max(8)), prism: opt(z.string().max(20)), va: opt(z.string().max(20)) });
const Optical = z.object({ od: Eye, oi: Eye, pd: opt(z.string().max(6)), lensType: opt(z.string().max(60)), use: opt(z.string().max(60)) });
const PrescriptionBody = z.object({ kind: z.enum(['optical', 'medication']), patientId: z.uuid(), practitionerId: opt(z.uuid()), encounterId: opt(z.uuid()), issuedDate: opt(date), validUntil: opt(date),
  optical: opt(Optical), notes: opt(z.string().max(2000)),
  items: z.array(z.object({ drug: z.string().trim().min(2).max(200), presentation: opt(z.string().max(100)), dose: opt(z.string().max(100)), frequency: opt(z.string().max(100)),
    duration: opt(z.string().max(100)), instructions: opt(z.string().max(500)) })).max(30).optional() });
const LabBody = z.object({ kind: z.enum(['optical', 'clinical']), patientId: z.uuid(), practitionerId: opt(z.uuid()), prescriptionId: opt(z.uuid()), encounterId: opt(z.uuid()), labPartyId: opt(z.uuid()),
  orderDate: opt(date), dueDate: opt(date), instructions: opt(z.string().max(2000)), labCost: opt(num),
  items: z.array(z.object({ kind: z.string().trim().min(1).max(40), description: z.string().trim().min(1).max(300), productId: opt(z.uuid()), notes: opt(z.string().max(300)) })).max(50) });
const Reason = z.object({ reason: z.string().trim().min(3).max(500) });

@ApiTags('optics')
@ModuleCode('optics')
@Controller('optics')
export class OpticsController {
  constructor(private readonly clinic: ClinicService, private readonly records: RecordsService) {}

  // patients
  @RequirePermission('optics.patient.read') @Get('patients') @Input({ query: z.object({ q: z.string().max(100).optional() }) }) patients(@ValidQuery() q: { q?: string }) { return this.clinic.listPatients(q); }
  @RequirePermission('optics.patient.read') @Get('patients/:id') patient(@Param('id', ParseUUIDPipe) id: string) { return this.clinic.getPatient(id); }
  @RequirePermission('optics.patient.write') @Post('patients') @Input({ body: PatientBody }) createPatient(@ValidBody() b: z.infer<typeof PatientBody>) { return this.clinic.savePatient(null, b); }
  @RequirePermission('optics.patient.write') @Put('patients/:id') @Input({ body: PatientBody }) updatePatient(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PatientBody>) { return this.clinic.savePatient(id, b); }
  @RequirePermission('optics.patient.read') @Get('patients/:id/timeline') timeline(@Param('id', ParseUUIDPipe) id: string) { return this.records.timeline(id); }
  @RequirePermission('optics.clinical.read') @Get('patients/:id/measurements') measurements(@Param('id', ParseUUIDPipe) id: string) { return this.records.measurements(id); }
  @RequirePermission('optics.clinical.read') @Get('patients/:id/encounters') encounters(@Param('id', ParseUUIDPipe) id: string) { return this.records.listEncounters(id); }
  @RequirePermission('optics.clinical.read') @Get('patients/:id/prescriptions') prescriptions(@Param('id', ParseUUIDPipe) id: string) { return this.records.listPrescriptions(id); }

  // practitioners, types, templates
  @RequirePermission('optics.appointment.read') @Get('practitioners') practitioners() { return this.clinic.listPractitioners(); }
  @RequirePermission('optics.setup.manage') @Post('practitioners') @Input({ body: PractitionerBody }) createPractitioner(@ValidBody() b: z.infer<typeof PractitionerBody>) { return this.clinic.savePractitioner(null, b); }
  @RequirePermission('optics.setup.manage') @Put('practitioners/:id') @Input({ body: PractitionerBody })
  updatePractitioner(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof PractitionerBody>) { return this.clinic.savePractitioner(id, b); }
  @RequirePermission('optics.appointment.read') @Get('appointment-types') types() { return this.clinic.listTypes(); }
  @RequirePermission('optics.setup.manage') @Post('appointment-types') @Input({ body: TypeBody }) createType(@ValidBody() b: z.infer<typeof TypeBody>) { return this.clinic.saveType(null, b); }
  @RequirePermission('optics.setup.manage') @Put('appointment-types/:id') @Input({ body: TypeBody }) updateType(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof TypeBody>) { return this.clinic.saveType(id, b); }
  @RequirePermission('optics.appointment.read') @Get('record-templates') templates() { return this.records.listTemplates(); }
  @RequirePermission('optics.appointment.read') @Get('record-templates/:id') template(@Param('id', ParseUUIDPipe) id: string) { return this.records.getTemplate(id); }
  @RequirePermission('optics.setup.manage') @Post('record-templates') @Input({ body: TemplateBody }) createTemplate(@ValidBody() b: z.infer<typeof TemplateBody>) { return this.records.saveTemplate(null, b); }
  @RequirePermission('optics.setup.manage') @Put('record-templates/:id') @Input({ body: TemplateBody })
  updateTemplate(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof TemplateBody>) { return this.records.saveTemplate(id, b); }

  // agenda
  @RequirePermission('optics.appointment.read') @Get('appointments')
  @Input({ query: z.object({ from: date.optional(), to: date.optional(), practitionerId: z.uuid().optional(), patientId: z.uuid().optional(), status: z.string().optional() }) })
  appointments(@ValidQuery() q: { from?: string; to?: string; practitionerId?: string; patientId?: string; status?: string }) { return this.clinic.listAppointments(q); }
  @RequirePermission('optics.appointment.read') @Get('appointments/slots') @Input({ query: z.object({ practitionerId: z.uuid(), date, appointmentTypeId: z.uuid() }) })
  slots(@ValidQuery() q: { practitionerId: string; date: string; appointmentTypeId: string }) { return this.clinic.slots(q.practitionerId, q.date, q.appointmentTypeId); }
  @RequirePermission('optics.appointment.read') @Get('appointments/:id') appointment(@Param('id', ParseUUIDPipe) id: string) { return this.clinic.getAppointment(id); }
  @RequirePermission('optics.appointment.write') @Post('appointments') @Input({ body: AppointmentBody }) book(@ValidBody() b: z.infer<typeof AppointmentBody>) { return this.clinic.createAppointment(b); }
  @RequirePermission('optics.appointment.write') @Post('appointments/:id/reschedule') @HttpCode(200)
  @Input({ body: z.object({ startsAt: dateTime, practitionerId: z.uuid().optional(), allowOutsideSchedule: z.boolean().optional() }) })
  reschedule(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { startsAt: string; practitionerId?: string; allowOutsideSchedule?: boolean }) { return this.clinic.reschedule(id, b); }
  @RequirePermission('optics.appointment.write') @Post('appointments/:id/status') @HttpCode(200)
  @Input({ body: z.object({ status: z.enum(['confirmed', 'attended', 'no_show', 'cancelled']), reason: opt(z.string().max(500)) }) })
  status(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { status: 'confirmed' | 'attended' | 'no_show' | 'cancelled'; reason?: string | null }) { return this.clinic.setStatus(id, b.status, b.reason); }
  @RequirePermission('optics.billing.create') @Post('appointments/:id/invoice') @HttpCode(200) @Input({ body: z.object({ unitPrice: opt(num), payment: opt(Payment) }) })
  invoice(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { unitPrice?: string | null; payment?: z.infer<typeof Payment> | null }) { return this.clinic.invoiceAppointment(id, b); }

  // clinical record
  @RequirePermission('optics.clinical.read') @Get('encounters/:id') encounter(@Param('id', ParseUUIDPipe) id: string) { return this.records.getEncounter(id); }
  @RequirePermission('optics.clinical.write') @Post('encounters') @Input({ body: EncounterBody }) createEncounter(@ValidBody() b: z.infer<typeof EncounterBody>) { return this.records.createEncounter(b); }
  @RequirePermission('optics.clinical.write') @Put('encounters/:id') @Input({ body: EncounterUpdate })
  updateEncounter(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof EncounterUpdate>) { return this.records.updateEncounter(id, b); }
  @RequirePermission('optics.clinical.write') @Post('encounters/:id/sign') @HttpCode(200) sign(@Param('id', ParseUUIDPipe) id: string) { return this.records.signEncounter(id); }
  @RequirePermission('optics.clinical.write') @Post('encounters/:id/addenda') @Input({ body: z.object({ text: z.string().trim().min(3).max(4000) }) })
  addendum(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { text: string }) { return this.records.addAddendum(id, b.text); }
  @RequirePermission('optics.clinical.read') @Get('prescriptions/:id') prescription(@Param('id', ParseUUIDPipe) id: string) { return this.records.getPrescription(id); }
  @RequirePermission('optics.clinical.write') @Post('prescriptions') @Input({ body: PrescriptionBody }) createPrescription(@ValidBody() b: z.infer<typeof PrescriptionBody>) { return this.records.createPrescription(b); }
  @RequirePermission('optics.clinical.write') @Post('prescriptions/:id/void') @HttpCode(200) @Input({ body: Reason })
  voidPrescription(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { reason: string }) { return this.records.voidPrescription(id, b.reason); }

  // laboratory
  @RequirePermission('optics.lab.read') @Get('lab-orders') @Input({ query: z.object({ status: z.string().optional(), patientId: z.uuid().optional() }) })
  labOrders(@ValidQuery() q: { status?: string; patientId?: string }) { return this.records.listLabOrders(q); }
  @RequirePermission('optics.lab.read') @Get('lab-orders/:id') labOrder(@Param('id', ParseUUIDPipe) id: string) { return this.records.getLabOrder(id); }
  @RequirePermission('optics.lab.write') @Post('lab-orders') @Input({ body: LabBody }) createLab(@ValidBody() b: z.infer<typeof LabBody>) { return this.records.saveLabOrder(null, b); }
  @RequirePermission('optics.lab.write') @Put('lab-orders/:id') @Input({ body: LabBody }) updateLab(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof LabBody>) { return this.records.saveLabOrder(id, b); }
  @RequirePermission('optics.lab.write') @Post('lab-orders/:id/status') @HttpCode(200)
  @Input({ body: z.object({ status: z.enum(['sent', 'received', 'delivered', 'cancelled']), reason: opt(z.string().max(500)), results: opt(z.string().max(4000)), labCost: opt(num) }) })
  labStatus(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { status: 'sent' | 'received' | 'delivered' | 'cancelled'; reason?: string | null; results?: string | null; labCost?: string | null }) {
    return this.records.setLabStatus(id, b.status, b);
  }
  @RequirePermission('optics.billing.create') @Post('lab-orders/:id/bill') @HttpCode(200)
  @Input({ body: z.object({ docDate: opt(date), warehouseId: opt(z.uuid()), payment: opt(Payment),
    lines: z.array(z.object({ productId: z.uuid(), description: opt(z.string().max(300)), qty: num, unitPrice: opt(num) })).min(1).max(50) }) })
  bill(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: { docDate?: string | null; warehouseId?: string | null; payment?: z.infer<typeof Payment> | null;
    lines: Array<{ productId: string; description?: string | null; qty: string; unitPrice?: string | null }> }) { return this.records.billLabOrder(id, b); }

  @RequirePermission('optics.report.read') @Get('reports/agenda') @Input({ query: z.object({ from: date, to: date }) })
  agendaReport(@ValidQuery() q: { from: string; to: string }) { return this.clinic.agendaReport(q.from, q.to); }
}
