import { char, date, integer, jsonb, numeric, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const d = (n: string) => date(n, { mode: 'string' });

export const s = pgSchema('loc_ec');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });

export const certificate = s.table('certificate', {
  companyId: uuid('company_id').primaryKey(), subject: text('subject').notNull(), issuer: text('issuer').notNull(), serialNumber: text('serial_number').notNull(),
  validFrom: ts('valid_from').notNull(), validTo: ts('valid_to').notNull(), p12Sealed: text('p12_sealed').notNull(), passwordSealed: text('password_sealed').notNull(),
  uploadedAt: ts('uploaded_at').notNull().defaultNow(), uploadedBy: uuid('uploaded_by'), version: integer('version').notNull().default(1),
});

export type AnnulmentStatus = 'pending' | 'annulled' | 'rejected';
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
  annulmentStatus: text('annulment_status').$type<AnnulmentStatus>(), annulmentDeadline: date('annulment_deadline', { mode: 'string' }),
  annulmentNote: text('annulment_note'), annulmentAt: ts('annulment_at'),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), version: integer('version').notNull().default(1),
});

export type WaybillStatus = 'draft' | 'posted' | 'voided';
export const waybill = s.table('waybill', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), number: text('number'), branchId: uuid('branch_id').notNull(),
  status: text('status').$type<WaybillStatus>().notNull().default('draft'), issueDate: d('issue_date').notNull(), startDate: d('start_date').notNull(), endDate: d('end_date').notNull(),
  departureAddress: text('departure_address').notNull(), carrierPartyId: uuid('carrier_party_id'), carrierIdType: text('carrier_id_type').notNull(),
  carrierIdNumber: text('carrier_id_number').notNull(), carrierName: text('carrier_name').notNull(), plate: text('plate').notNull(),
  sourceKind: text('source_kind').$type<'manual' | 'delivery' | 'invoice'>().notNull().default('manual'), sourceId: uuid('source_id'), notes: text('notes'),
  postedAt: ts('posted_at'), postedBy: uuid('posted_by'), voidedAt: ts('voided_at'), voidedBy: uuid('voided_by'), voidReason: text('void_reason'),
  createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'), updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});
export const waybillRecipient = s.table('waybill_recipient', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), waybillId: uuid('waybill_id').notNull(), sortOrder: integer('sort_order').notNull().default(0),
  partyId: uuid('party_id'), idNumber: text('id_number').notNull(), name: text('name').notNull(), address: text('address').notNull(), reason: text('reason').notNull(),
  route: text('route'), destEstablishment: char('dest_establishment', { length: 3 }), supportNumber: text('support_number'), supportDate: d('support_date'),
  supportAuthorization: text('support_authorization'),
});
export const waybillLine = s.table('waybill_line', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), waybillId: uuid('waybill_id').notNull(), recipientId: uuid('recipient_id').notNull(),
  sortOrder: integer('sort_order').notNull().default(0), productId: uuid('product_id'), code: text('code'), auxCode: text('aux_code'), description: text('description').notNull(),
  qty: numeric('qty').notNull(),
});
