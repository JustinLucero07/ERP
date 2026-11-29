import { char, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('loc_ec');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });

export const certificate = s.table('certificate', {
  companyId: uuid('company_id').primaryKey(), subject: text('subject').notNull(), issuer: text('issuer').notNull(), serialNumber: text('serial_number').notNull(),
  validFrom: ts('valid_from').notNull(), validTo: ts('valid_to').notNull(), p12Sealed: text('p12_sealed').notNull(), passwordSealed: text('password_sealed').notNull(),
  uploadedAt: ts('uploaded_at').notNull().defaultNow(), uploadedBy: uuid('uploaded_by'), version: integer('version').notNull().default(1),
});

export type EdocStatus = 'pending' | 'signed' | 'sent' | 'authorized' | 'rejected' | 'error';
export interface SriMessage { at: string; stage: 'validation' | 'reception' | 'authorization' | 'email'; code?: string; type?: string; message: string; detail?: string }

export const edocument = s.table('edocument', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), docType: text('doc_type').notNull(), sourceEntity: text('source_entity').notNull(),
  sourceId: uuid('source_id').notNull(), number: text('number').notNull(), issueDate: date('issue_date', { mode: 'string' }).notNull(),
  accessKey: char('access_key', { length: 49 }).notNull(), environment: char('environment', { length: 1 }).notNull(),
  status: text('status').$type<EdocStatus>().notNull().default('pending'),
  recipientIdNumber: text('recipient_id_number'), recipientName: text('recipient_name'), recipientEmail: text('recipient_email'), total: numeric('total').notNull(),
  xmlUnsigned: text('xml_unsigned').notNull(), xmlSigned: text('xml_signed'), authorizationNumber: text('authorization_number'), authorizedAt: ts('authorized_at'),
  messages: jsonb('messages').$type<SriMessage[]>().notNull().default([]), attempts: integer('attempts').notNull().default(0), lastAttemptAt: ts('last_attempt_at'),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(), emailedTo: text('emailed_to'), emailedAt: ts('emailed_at'), sourceVoidedAt: ts('source_voided_at'),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});
