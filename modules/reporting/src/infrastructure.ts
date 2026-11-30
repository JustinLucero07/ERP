import { boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { ReportDefinition } from './domain/query.js';

export const s = pgSchema('reporting');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });
export const report = s.table('report', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), name: text('name').notNull(), description: text('description'), dataset: text('dataset').notNull(),
  definition: jsonb('definition').$type<ReportDefinition>().notNull(), chart: text('chart').$type<'none' | 'bar' | 'line'>().notNull().default('none'),
  shared: boolean('shared').notNull().default(false), ownerId: uuid('owner_id').notNull(), createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
});
export const schedule = s.table('schedule', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), reportId: uuid('report_id').notNull(), ownerId: uuid('owner_id').notNull(),
  frequency: text('frequency').$type<'daily' | 'weekly' | 'monthly'>().notNull(), time: text('time').notNull(), weekday: integer('weekday'), monthDay: integer('month_day'),
  recipients: text('recipients').array().notNull(), format: text('format').$type<'xlsx' | 'pdf'>().notNull().default('xlsx'), subject: text('subject'), active: boolean('active').notNull().default(true),
  nextRunAt: ts('next_run_at').notNull(), lastRunAt: ts('last_run_at'), lastStatus: text('last_status'), createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(),
});
export const delivery = s.table('delivery', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), scheduleId: uuid('schedule_id'), reportId: uuid('report_id').notNull(), sentAt: ts('sent_at').notNull().defaultNow(),
  status: text('status').$type<'sent' | 'failed'>().notNull(), recipients: text('recipients').array().notNull(), rows: integer('rows'), error: text('error'), manual: boolean('manual').notNull().default(false),
});
