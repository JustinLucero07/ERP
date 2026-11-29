import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { DomainError, notFound } from '@erp/kernel';
import type { DbService } from './db.service.js';

type VersionedTable = PgTable & { id: PgColumn; version: PgColumn; updatedAt: PgColumn; updatedBy: PgColumn };

/**
 * Optimistic-locking update: only succeeds when the row still has `expectedVersion`.
 * Returns the updated row; throws NOT_FOUND or VERSION_CONFLICT (409) otherwise.
 */
export async function updateVersioned<T extends VersionedTable>(
  db: DbService,
  table: T,
  id: string,
  expectedVersion: number | undefined,
  values: Record<string, unknown>,
  entityLabel: string,
  extraWhere?: SQL,
): Promise<T['$inferSelect']> {
  const t = table as VersionedTable;
  const conditions = [eq(t.id, id)];
  if (expectedVersion !== undefined) conditions.push(eq(t.version, expectedVersion));
  if (extraWhere) conditions.push(extraWhere);
  const now = new Date().toISOString();
  const rows = await db.q
    .update(t)
    .set({ ...values, updatedAt: now, updatedBy: db.ctx.userId, version: sqlIncrement(t.version) } as never)
    .where(and(...conditions))
    .returning();
  if (rows.length > 0) return rows[0] as T['$inferSelect'];
  const exists = await db.q.select({ id: t.id }).from(t as PgTable).where(and(eq(t.id, id), ...(extraWhere ? [extraWhere] : [])));
  if (exists.length === 0) throw notFound(entityLabel, id);
  throw new DomainError('VERSION_CONFLICT', 'El registro fue modificado por otro usuario. Recargue e intente de nuevo.', 'conflict', { id });
}

const sqlIncrement = (col: PgColumn) => sql`${col} + 1`;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Keyset pagination over UUIDv7 ids (newest first). Query `limit + 1` rows and pass them here. */
export function toPage<T extends { id: string }>(rows: T[], limit: number): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null };
}

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
