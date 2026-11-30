import { boolean, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('clinic');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
const d = (n: string) => date(n, { mode: 'string' });
const tracking = { createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by') };

export type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'boolean' | 'date' | 'refraction' | 'vitals';
export interface FieldDef { key: string; label: string; type: FieldType; unit?: string | null; options?: string[] | null; required?: boolean; min?: number | null; max?: number | null }
export interface Section { key: string; title: string; fields: FieldDef[] }
export interface EyeRx { sphere?: string | null; cylinder?: string | null; axis?: string | null; add?: string | null; prism?: string | null; va?: string | null }
export interface OpticalRx { od: EyeRx; oi: EyeRx; pd?: string | null; lensType?: string | null; use?: string | null }

export const patient = s.table('patient', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), partyId: uuid('party_id').notNull(), recordNumber: text('record_number').notNull(), birthDate: d('birth_date'),
  sex: text('sex').$type<'female' | 'male' | 'other'>(), bloodType: text('blood_type'), allergies: text('allergies'), occupation: text('occupation'), emergencyContact: text('emergency_contact'),
  insurance: text('insurance'), notes: text('notes'), isActive: boolean('is_active').notNull().default(true), ...tracking, version: integer('version').notNull().default(1),
});
export const practitioner = s.table('practitioner', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), partyId: uuid('party_id').notNull(), userId: uuid('user_id'), code: text('code').notNull(), specialty: text('specialty').notNull(),
  licenseNumber: text('license_number'), color: text('color').notNull().default('#0e5a6b'), isActive: boolean('is_active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});
export const schedule = s.table('practitioner_schedule', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), practitionerId: uuid('practitioner_id').notNull(), weekday: integer('weekday').notNull(),
  startTime: text('start_time').notNull(), endTime: text('end_time').notNull(),
});
export const recordTemplate = s.table('record_template', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), specialty: text('specialty'),
  sections: jsonb('sections').$type<Section[]>().notNull().default([]), isActive: boolean('is_active').notNull().default(true), version: integer('version').notNull().default(1),
});
export const appointmentType = s.table('appointment_type', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), code: text('code').notNull(), name: text('name').notNull(), minutes: integer('minutes').notNull().default(30),
  serviceProductId: uuid('service_product_id'), recordTemplateId: uuid('record_template_id'), color: text('color'), isActive: boolean('is_active').notNull().default(true),
});
export type AppointmentStatus = 'scheduled' | 'confirmed' | 'attended' | 'no_show' | 'cancelled';
export const appointment = s.table('appointment', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), patientId: uuid('patient_id').notNull(), practitionerId: uuid('practitioner_id').notNull(),
  appointmentTypeId: uuid('appointment_type_id').notNull(), startsAt: ts('starts_at').notNull(), endsAt: ts('ends_at').notNull(), status: text('status').$type<AppointmentStatus>().notNull().default('scheduled'),
  reason: text('reason'), notes: text('notes'), cancelReason: text('cancel_reason'), invoiceId: uuid('invoice_id'), invoiceNumber: text('invoice_number'), ...tracking, version: integer('version').notNull().default(1),
});
export const encounter = s.table('encounter', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), patientId: uuid('patient_id').notNull(), practitionerId: uuid('practitioner_id').notNull(), appointmentId: uuid('appointment_id'),
  templateId: uuid('template_id').notNull(), templateVersion: integer('template_version').notNull(), templateSnapshot: jsonb('template_snapshot').$type<Section[]>().notNull(),
  encounterDate: d('encounter_date').notNull(), chiefComplaint: text('chief_complaint'), values: jsonb('values').$type<Record<string, unknown>>().notNull().default({}),
  diagnosisCode: text('diagnosis_code'), diagnosis: text('diagnosis'), plan: text('plan'), status: text('status').$type<'draft' | 'signed'>().notNull().default('draft'),
  signedAt: ts('signed_at'), signedBy: uuid('signed_by'), ...tracking, version: integer('version').notNull().default(1),
});
export const addendum = s.table('encounter_addendum', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), encounterId: uuid('encounter_id').notNull(), text: text('text').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});
export interface MedicationItem { drug: string; presentation?: string | null; dose?: string | null; frequency?: string | null; duration?: string | null; instructions?: string | null }
export const prescription = s.table('prescription', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), kind: text('kind').$type<'optical' | 'medication'>().notNull(),
  patientId: uuid('patient_id').notNull(), practitionerId: uuid('practitioner_id').notNull(), encounterId: uuid('encounter_id'), issuedDate: d('issued_date').notNull(), validUntil: d('valid_until'),
  optical: jsonb('optical').$type<OpticalRx | null>(), items: jsonb('items').$type<MedicationItem[]>().notNull().default([]), notes: text('notes'),
  status: text('status').$type<'active' | 'voided'>().notNull().default('active'), voidReason: text('void_reason'), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
});
export type LabStatus = 'draft' | 'sent' | 'received' | 'delivered' | 'cancelled';
export interface LabItem { kind: string; description: string; productId?: string | null; notes?: string | null }
export const labOrder = s.table('lab_order', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number').notNull(), kind: text('kind').$type<'optical' | 'clinical'>().notNull(),
  patientId: uuid('patient_id').notNull(), practitionerId: uuid('practitioner_id'), prescriptionId: uuid('prescription_id'), encounterId: uuid('encounter_id'), labPartyId: uuid('lab_party_id'),
  orderDate: d('order_date').notNull(), dueDate: d('due_date'), items: jsonb('items').$type<LabItem[]>().notNull().default([]), instructions: text('instructions'),
  status: text('status').$type<LabStatus>().notNull().default('draft'), labCost: numeric('lab_cost'), results: text('results'), sentAt: ts('sent_at'), receivedAt: ts('received_at'),
  deliveredAt: ts('delivered_at'), cancelReason: text('cancel_reason'), invoiceId: uuid('invoice_id'), invoiceNumber: text('invoice_number'), collectionId: uuid('collection_id'),
  ...tracking, version: integer('version').notNull().default(1),
});
