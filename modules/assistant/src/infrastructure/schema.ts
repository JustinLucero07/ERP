import { boolean, integer, jsonb, pgSchema, real, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const s = pgSchema('assistant');
const ts = (n: string) => timestamp(n, { withTimezone: true, mode: 'string' });

export const knowledgeChunk = s.table('knowledge_chunk', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id'), source: text('source').notNull(), title: text('title').notNull(), heading: text('heading'),
  content: text('content').notNull(), contentHash: text('content_hash').notNull(), embedding: real('embedding').array(), embedModel: text('embed_model'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
export const note = s.table('note', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), title: text('title').notNull(), content: text('content').notNull(),
  isActive: boolean('is_active').notNull().default(true), createdAt: ts('created_at').notNull().defaultNow(), createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by'), version: integer('version').notNull().default(1),
});
export const conversation = s.table('conversation', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), userId: uuid('user_id').notNull(), title: text('title').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(), updatedAt: ts('updated_at').notNull().defaultNow(), archivedAt: ts('archived_at'),
});
export interface ToolCallRecord { name: string; args: Record<string, unknown> }
export interface SourceRecord { kind: 'manual' | 'note' | 'data'; label: string; ref?: string }
export const message = s.table('message', {
  id: uuid('id').primaryKey(), companyId: uuid('company_id').notNull(), conversationId: uuid('conversation_id').notNull(),
  role: text('role').$type<'user' | 'assistant' | 'tool'>().notNull(), content: text('content').notNull().default(''),
  toolCalls: jsonb('tool_calls').$type<ToolCallRecord[]>(), toolName: text('tool_name'), sources: jsonb('sources').$type<SourceRecord[]>(),
  model: text('model'), durationMs: integer('duration_ms'), createdAt: ts('created_at').notNull().defaultNow(),
});
