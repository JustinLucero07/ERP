import type { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import type { DomainEvent, EventHandler } from '@erp/module-sdk';
import type { DbService } from '../db/db.service.js';
import { company, eventConsumption } from '../db/schema.js';
import type { ModuleActivationService } from '../modules/module-activation.service.js';
import type { ModuleRegistry } from '../modules/module-registry.js';

export const EVENTS_QUEUE = 'erp-events';

export interface EventJobData {
  handler: string;
  eventId: string;
  occurredAt: string;
}

interface OutboxRow extends Record<string, unknown> {
  id: string;
  company_id: string;
  type: string;
  version: number;
  aggregate_type: string;
  aggregate_id: string;
  payload: unknown;
  user_id: string | null;
  request_id: string | null;
  occurred_at: Date | string;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/** Moves committed outbox events to the queue, one job per (async subscriber, event). */
export class OutboxRelay {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly queue: Pick<Queue, 'addBulk'>,
  ) {}

  /** Returns the number of outbox rows processed. Safe to run concurrently (SKIP LOCKED). */
  async relayBatch(limit = 200): Promise<number> {
    return this.db.system(async () => {
      const { rows } = await this.db.q.execute<OutboxRow>(sql`
        select id, company_id, type, occurred_at from core.outbox_event
        where published_at is null order by occurred_at limit ${limit} for update skip locked`);
      if (rows.length === 0) return 0;

      const jobs: Array<{ name: string; data: EventJobData; opts: Record<string, unknown> }> = [];
      for (const row of rows) {
        for (const sub of this.registry.subscribers(row.type, 'async')) {
          if (!(await this.activation.isEnabled(row.company_id, sub.moduleCode))) continue;
          const data: EventJobData = { handler: sub.name, eventId: row.id, occurredAt: iso(row.occurred_at) };
          jobs.push({
            name: sub.name,
            data,
            opts: {
              jobId: `${sub.name}__${row.id}`, // dedupe if the relay re-sends after a crash
              attempts: 10,
              backoff: { type: 'exponential', delay: 2000 },
              removeOnComplete: { age: 7 * 24 * 3600 },
              removeOnFail: false,
            },
          });
        }
      }
      if (jobs.length > 0) await this.queue.addBulk(jobs);
      const ids = rows.map((r) => r.id);
      await this.db.q.execute(sql`update core.outbox_event set published_at = now()
        where id = any(${sql.param(ids)}::uuid[]) and published_at is null`);
      return rows.length;
    });
  }
}

/** Executes one async subscriber for one event, exactly once (event_consumption ledger in the same transaction). */
export class EventConsumer {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  async process(job: EventJobData): Promise<'processed' | 'duplicate'> {
    const sub = this.registry.subscriber(job.handler);
    if (!sub) throw new Error(`Unknown subscriber ${job.handler}`);

    return this.db.system(async () => {
      const { rows } = await this.db.q.execute<OutboxRow>(sql`
        select * from core.outbox_event where id = ${job.eventId} and occurred_at = ${job.occurredAt}`);
      const row = rows[0];
      if (!row) throw new Error(`Event ${job.eventId} not found`);
      const [comp] = await this.db.q.select({ tenantId: company.tenantId }).from(company).where(eq(company.id, row.company_id));

      const event: DomainEvent = {
        id: row.id, type: row.type, version: row.version, companyId: row.company_id, aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id, payload: row.payload, occurredAt: iso(row.occurred_at), userId: row.user_id,
        requestId: row.request_id,
      };

      // Run as the original actor, with RLS enforced for the event's company.
      return this.db.run(
        { tenantId: comp?.tenantId ?? null, userId: row.user_id, companyId: row.company_id, isTenantAdmin: false,
          requestId: row.request_id ?? `event:${row.id}`, system: false },
        async () => {
          const inserted = await this.db.q.insert(eventConsumption).values({ handler: sub.name, eventId: row.id })
            .onConflictDoNothing().returning({ id: eventConsumption.eventId });
          if (inserted.length === 0) return 'duplicate' as const;
          const handler = this.moduleRef.get<EventHandler>(sub.handler as never, { strict: false });
          await handler.handle(event);
          return 'processed' as const;
        });
    });
  }
}
