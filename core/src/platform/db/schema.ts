/**
 * Drizzle definitions of the `core` schema. The SQL migrations in /core/migrations are the source of truth
 * (they also contain RLS policies, triggers and grants); keep both in sync.
 */
import { sql } from 'drizzle-orm';
import {
  bigint, boolean, char, date, integer, jsonb, numeric, pgSchema, primaryKey, smallint, text, timestamp, uuid,
} from 'drizzle-orm/pg-core';

export const core = pgSchema('core');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const tracking = {
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
};
const softDelete = { deletedAt: ts('deleted_at'), deletedBy: uuid('deleted_by') };

// ---------- global catalogs ----------
export const currency = core.table('currency', {
  code: char('code', { length: 3 }).primaryKey(),
  name: text('name').notNull(),
  symbol: text('symbol').notNull(),
  decimals: smallint('decimals').notNull(),
});

export const moduleTable = core.table('module', {
  code: text('code').primaryKey(),
  kind: text('kind').notNull(),
  version: text('version').notNull(),
  label: text('label').notNull(),
  dependsOn: text('depends_on').array().notNull().default(sql`'{}'`),
  syncedAt: ts('synced_at').notNull().defaultNow(),
});

export const permission = core.table('permission', {
  code: text('code').primaryKey(),
  moduleCode: text('module_code').notNull(),
});

export const plan = core.table('plan', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

export const planModule = core.table('plan_module', {
  planCode: text('plan_code').notNull(),
  moduleCode: text('module_code').notNull(),
}, (t) => [primaryKey({ columns: [t.planCode, t.moduleCode] })]);

// ---------- tenancy & organization ----------
export const tenant = core.table('tenant', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status').notNull().default('active'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const company = core.table('company', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  legalName: text('legal_name').notNull(),
  tradeName: text('trade_name'),
  taxId: text('tax_id').notNull(),
  taxIdType: text('tax_id_type').notNull(),
  countryCode: char('country_code', { length: 2 }).notNull(),
  localizationCode: text('localization_code'),
  baseCurrency: char('base_currency', { length: 3 }).notNull(),
  timezone: text('timezone').notNull(),
  locale: text('locale').notNull(),
  planCode: text('plan_code'),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('active'),
  ...tracking,
});

export const branch = core.table('branch', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  address: jsonb('address').$type<Record<string, unknown>>().notNull().default({}),
  phone: text('phone'),
  isMain: boolean('is_main').notNull().default(false),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  ...tracking,
  ...softDelete,
});

export const warehouse = core.table('warehouse', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull().default('storage'),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
  ...softDelete,
});

export const companyModule = core.table('company_module', {
  companyId: uuid('company_id').notNull(),
  moduleCode: text('module_code').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  enabledAt: ts('enabled_at').notNull().defaultNow(),
  enabledBy: uuid('enabled_by'),
}, (t) => [primaryKey({ columns: [t.companyId, t.moduleCode] })]);

// ---------- identity ----------
export const userAccount = core.table('user_account', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  fullName: text('full_name').notNull(),
  locale: text('locale').notNull().default('es-EC'),
  isTenantAdmin: boolean('is_tenant_admin').notNull().default(false),
  mfaEnabled: boolean('mfa_enabled').notNull().default(false),
  mfaSecret: text('mfa_secret'),
  mfaPendingSecret: text('mfa_pending_secret'),
  status: text('status').notNull().default('active'),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  lastLoginAt: ts('last_login_at'),
  ...tracking,
});

export const userCompany = core.table('user_company', {
  userId: uuid('user_id').notNull(),
  companyId: uuid('company_id').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.companyId] })]);

export const passwordReset = core.table('password_reset', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  requestedIp: text('requested_ip'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const userPreference = core.table('user_preference', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  companyId: uuid('company_id'),
  key: text('key').notNull(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const insightDismissal = core.table('insight_dismissal', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  userId: uuid('user_id').notNull(),
  ruleCode: text('rule_code').notNull(),
  findingKey: text('finding_key').notNull(),
  dismissedAt: ts('dismissed_at').notNull().defaultNow(),
});

export const backupRun = core.table('backup_run', {
  id: uuid('id').primaryKey(),
  requestedBy: uuid('requested_by'),
  requestedAt: ts('requested_at').notNull().defaultNow(),
  startedAt: ts('started_at'),
  finishedAt: ts('finished_at'),
  status: text('status').notNull().default('pending'),
  name: text('name'),
  dbBytes: bigint('db_bytes', { mode: 'number' }),
  filesBytes: bigint('files_bytes', { mode: 'number' }),
  message: text('message'),
});

export const refreshToken = core.table('refresh_token', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  familyId: uuid('family_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  companyId: uuid('company_id'),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  replacedBy: uuid('replaced_by'),
  userAgent: text('user_agent'),
  ip: text('ip'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const role = core.table('role', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: boolean('is_system').notNull().default(false),
  ...tracking,
  ...softDelete,
});

export const rolePermission = core.table('role_permission', {
  roleId: uuid('role_id').notNull(),
  companyId: uuid('company_id').notNull(),
  permissionCode: text('permission_code').notNull(),
}, (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })]);

export const userRole = core.table('user_role', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  roleId: uuid('role_id').notNull(),
  companyId: uuid('company_id').notNull(),
  scopeType: text('scope_type').$type<'company' | 'branch' | 'warehouse'>().notNull().default('company'),
  scopeId: uuid('scope_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
});

// ---------- parties ----------
export const party = core.table('party', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  kind: text('kind').$type<'person' | 'organization'>().notNull(),
  idType: text('id_type').notNull(),
  idNumber: text('id_number').notNull(),
  legalName: text('legal_name').notNull(),
  tradeName: text('trade_name'),
  email: text('email'),
  phone: text('phone'),
  website: text('website'),
  tags: text('tags').array().notNull().default(sql`'{}'`),
  notes: text('notes'),
  code: text('code'),
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('active'),
  ...tracking,
  ...softDelete,
});

export const partyRole = core.table('party_role', {
  partyId: uuid('party_id').notNull(),
  companyId: uuid('company_id').notNull(),
  roleCode: text('role_code').notNull(),
  since: date('since', { mode: 'string' }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.partyId, t.roleCode] })]);

export const partyAddress = core.table('party_address', {
  id: uuid('id').primaryKey(),
  partyId: uuid('party_id').notNull(),
  companyId: uuid('company_id').notNull(),
  kind: text('kind').notNull().default('main'),
  line1: text('line1').notNull(),
  line2: text('line2'),
  city: text('city'),
  region: text('region'),
  countryCode: char('country_code', { length: 2 }),
  postalCode: text('postal_code'),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
});

export const partyContact = core.table('party_contact', {
  id: uuid('id').primaryKey(),
  partyId: uuid('party_id').notNull(),
  companyId: uuid('company_id').notNull(),
  name: text('name').notNull(),
  position: text('position'),
  email: text('email'),
  phone: text('phone'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
});

// ---------- finance ----------
export const exchangeRate = core.table('exchange_rate', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  fromCode: char('from_code', { length: 3 }).notNull(),
  toCode: char('to_code', { length: 3 }).notNull(),
  rateDate: date('rate_date', { mode: 'string' }).notNull(),
  rate: numeric('rate').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
});

export const tax = core.table('tax', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  rate: numeric('rate').notNull(),
  calcBase: text('calc_base').notNull().default('subtotal'),
  isIncludedInPrice: boolean('is_included_in_price').notNull().default(false),
  validFrom: date('valid_from', { mode: 'string' }).notNull(),
  validTo: date('valid_to', { mode: 'string' }),
  locData: jsonb('loc_data').$type<Record<string, unknown>>().notNull().default({}),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
  ...softDelete,
});

export const taxGroup = core.table('tax_group', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  ...tracking,
  ...softDelete,
});

export const taxGroupItem = core.table('tax_group_item', {
  taxGroupId: uuid('tax_group_id').notNull(),
  taxId: uuid('tax_id').notNull(),
  companyId: uuid('company_id').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.taxGroupId, t.taxId] })]);

export const parameter = core.table('parameter', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id'),
  namespace: text('namespace').notNull(),
  key: text('key').notNull(),
  value: jsonb('value').notNull(),
  validFrom: date('valid_from', { mode: 'string' }).notNull(),
  validTo: date('valid_to', { mode: 'string' }),
  source: text('source').notNull().default('user'),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
});

// ---------- platform ----------
export const outboxEvent = core.table('outbox_event', {
  id: uuid('id').notNull(),
  companyId: uuid('company_id').notNull(),
  type: text('type').notNull(),
  version: integer('version').notNull(),
  aggregateType: text('aggregate_type').notNull(),
  aggregateId: uuid('aggregate_id').notNull(),
  payload: jsonb('payload').notNull(),
  userId: uuid('user_id'),
  requestId: text('request_id'),
  occurredAt: ts('occurred_at').notNull(),
  publishedAt: ts('published_at'),
}, (t) => [primaryKey({ columns: [t.id, t.occurredAt] })]);

export const eventConsumption = core.table('event_consumption', {
  handler: text('handler').notNull(),
  eventId: uuid('event_id').notNull(),
  processedAt: ts('processed_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.handler, t.eventId] })]);

export const auditLog = core.table('audit_log', {
  id: uuid('id').notNull(),
  at: ts('at').notNull(),
  tenantId: uuid('tenant_id'),
  companyId: uuid('company_id'),
  userId: uuid('user_id'),
  requestId: text('request_id'),
  tableName: text('table_name').notNull(),
  recordId: uuid('record_id'),
  action: text('action').notNull(),
  oldValues: jsonb('old_values'),
  newValues: jsonb('new_values'),
  changedFields: text('changed_fields').array(),
});

// ---------- metadata engine (Phase 1b) ----------
export const customFieldDef = core.table('custom_field_def', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  entity: text('entity').notNull(),
  key: text('key').notNull(),
  label: jsonb('label').$type<Record<string, string>>().notNull(),
  type: text('type').notNull(),
  required: boolean('required').notNull().default(false),
  defaultValue: jsonb('default_value'),
  options: jsonb('options').$type<Array<{ value: string; label: string }>>().notNull().default([]),
  validation: jsonb('validation').$type<Record<string, unknown>>().notNull().default({}),
  relationEntity: text('relation_entity'),
  groupName: text('group_name'),
  sortOrder: integer('sort_order').notNull().default(0),
  visibleInList: boolean('visible_in_list').notNull().default(false),
  filterable: boolean('filterable').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
});

export const documentType = core.table('document_type', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  entity: text('entity').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  defaultTemplateId: uuid('default_template_id'),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
  ...softDelete,
});

export const documentSeries = core.table('document_series', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  documentTypeId: uuid('document_type_id').notNull(),
  branchId: uuid('branch_id'),
  code: text('code').notNull(),
  emissionPoint: text('emission_point'),
  pattern: text('pattern').notNull(),
  nextNumber: bigint('next_number', { mode: 'number' }).notNull().default(1),
  rangeEnd: bigint('range_end', { mode: 'number' }),
  gapless: boolean('gapless').notNull().default(true),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  validFrom: date('valid_from', { mode: 'string' }),
  validTo: date('valid_to', { mode: 'string' }),
  ...tracking,
});

export const workflowDef = core.table('workflow_def', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  entity: text('entity').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  appliesWhen: jsonb('applies_when'),
  definition: jsonb('definition').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
});

export const workflowInstance = core.table('workflow_instance', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  workflowDefId: uuid('workflow_def_id').notNull(),
  entity: text('entity').notNull(),
  recordId: uuid('record_id').notNull(),
  state: text('state').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const workflowLog = core.table('workflow_log', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  instanceId: uuid('instance_id').notNull(),
  transition: text('transition'),
  fromState: text('from_state'),
  toState: text('to_state').notNull(),
  userId: uuid('user_id'),
  comment: text('comment'),
  at: ts('at').notNull().defaultNow(),
});

export interface ApprovalStep {
  role: string;
  label?: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy?: string;
  decidedAt?: string;
  comment?: string;
}

export const approvalRequest = core.table('approval_request', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  instanceId: uuid('instance_id').notNull(),
  entity: text('entity').notNull(),
  recordId: uuid('record_id').notNull(),
  transition: text('transition').notNull(),
  status: text('status').$type<'pending' | 'approved' | 'rejected' | 'cancelled'>().notNull().default('pending'),
  steps: jsonb('steps').$type<ApprovalStep[]>().notNull(),
  currentStep: integer('current_step').notNull().default(0),
  requestedBy: uuid('requested_by'),
  comment: text('comment'),
  createdAt: ts('created_at').notNull().defaultNow(),
  resolvedAt: ts('resolved_at'),
});

export const rule = core.table('rule', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  entity: text('entity').notNull(),
  trigger: text('trigger').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  condition: jsonb('condition'),
  actions: jsonb('actions').$type<unknown[]>().notNull(),
  priority: integer('priority').notNull().default(100),
  stopProcessing: boolean('stop_processing').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
  ...softDelete,
});

export const template = core.table('template', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  entity: text('entity').notNull(),
  documentTypeId: uuid('document_type_id'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  locale: text('locale').notNull().default('es-EC'),
  engine: text('engine').notNull().default('handlebars'),
  content: text('content').notNull(),
  css: text('css').notNull().default(''),
  paper: jsonb('paper').$type<{ size: string; orientation: 'portrait' | 'landscape' }>().notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  ...tracking,
  ...softDelete,
});

export const templateVersion = core.table('template_version', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  templateId: uuid('template_id').notNull(),
  version: integer('version').notNull(),
  content: text('content').notNull(),
  css: text('css').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
});

export const attachment = core.table('attachment', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  entity: text('entity').notNull(),
  recordId: uuid('record_id').notNull(),
  storageKey: text('storage_key').notNull(),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  checksum: text('checksum').notNull(),
  uploadedBy: uuid('uploaded_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
  deletedBy: uuid('deleted_by'),
});

export const notification = core.table('notification', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  userId: uuid('user_id').notNull(),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  link: text('link'),
  readAt: ts('read_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const webhookSubscription = core.table('webhook_subscription', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  events: text('events').array().notNull(),
  secret: text('secret').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  ...tracking,
  ...softDelete,
});

export const webhookDelivery = core.table('webhook_delivery', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  subscriptionId: uuid('subscription_id').notNull(),
  eventId: uuid('event_id').notNull(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  status: text('status').$type<'pending' | 'delivered' | 'failed'>().notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  responseCode: integer('response_code'),
  lastError: text('last_error'),
  nextRetryAt: ts('next_retry_at').notNull().defaultNow(),
  deliveredAt: ts('delivered_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const apiKey = core.table('api_key', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  permissions: text('permissions').array().notNull(),
  expiresAt: ts('expires_at'),
  lastUsedAt: ts('last_used_at'),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
});

export const coreSchema = {
  currency, moduleTable, permission, plan, planModule, tenant, company, branch, warehouse, companyModule,
  userAccount, userCompany, refreshToken, role, rolePermission, userRole, party, partyRole, partyAddress,
  partyContact, exchangeRate, tax, taxGroup, taxGroupItem, parameter, outboxEvent, eventConsumption, auditLog,
  customFieldDef, documentType, documentSeries, workflowDef, workflowInstance, workflowLog, approvalRequest, rule,
  template, templateVersion, attachment, notification, webhookSubscription, webhookDelivery, apiKey,
};

export const importJob = core.table('import_job', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  importer: text('importer').notNull(),
  filename: text('filename'),
  params: jsonb('params').$type<Record<string, string>>().notNull().default({}),
  status: text('status').$type<'imported' | 'failed'>().notNull(),
  totalRows: integer('total_rows').notNull(),
  units: integer('units').notNull(),
  imported: integer('imported').notNull(),
  errors: jsonb('errors').$type<Array<{ line: number; column: string | null; message: string; values: Record<string, unknown> }>>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
});
