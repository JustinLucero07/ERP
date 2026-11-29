import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { DomainError } from '@erp/kernel';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import { DbService } from '../platform/db/db.service.js';
import { EVENTS_QUEUE, type EventJobData } from '../platform/events/outbox-worker.js';
import { outboxEvent } from '../platform/db/schema.js';
import { inArray } from 'drizzle-orm';

/**
 * Dead-letter view: async subscriber jobs that exhausted their retries. Only jobs of the active company
 * are shown (the job's event is looked up under RLS).
 */
@Injectable()
export class EventsAdminService implements OnModuleDestroy {
  private queue: Queue<EventJobData> | undefined;
  private redis: Redis | undefined;

  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private getQueue() {
    if (!this.queue) {
      this.redis = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
      this.queue = new Queue<EventJobData>(EVENTS_QUEUE, { connection: this.redis });
    }
    return this.queue;
  }

  async failed(limit = 100) {
    const jobs = await this.getQueue().getFailed(0, 500);
    const ids = [...new Set(jobs.map((j) => j.data.eventId))];
    const visible = ids.length
      ? await this.db.q.select({ id: outboxEvent.id, type: outboxEvent.type }).from(outboxEvent).where(inArray(outboxEvent.id, ids))
      : [];
    const types = new Map(visible.map((v) => [v.id, v.type]));
    return jobs.filter((j) => types.has(j.data.eventId)).slice(0, limit).map((j) => ({
      jobId: j.id, handler: j.data.handler, eventId: j.data.eventId, eventType: types.get(j.data.eventId),
      attempts: j.attemptsMade, failedReason: j.failedReason, failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
    }));
  }

  async retry(jobId: string) {
    const job = await this.getQueue().getJob(jobId);
    if (!job || !(await job.isFailed())) throw new DomainError('NOT_FOUND', 'Trabajo fallido no encontrado', 'not_found');
    const [visible] = await this.db.q.select({ id: outboxEvent.id }).from(outboxEvent).where(inArray(outboxEvent.id, [job.data.eventId]));
    if (!visible) throw new DomainError('NOT_FOUND', 'Trabajo fallido no encontrado', 'not_found');
    await job.retry();
  }

  async onModuleDestroy() {
    await this.queue?.close();
    this.redis?.disconnect();
  }
}
