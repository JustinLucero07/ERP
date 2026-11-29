import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import type { DomainEvent, EventHandler } from '@erp/module-sdk';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import { systemContext } from '../platform/context.js';
import { DbService } from '../platform/db/db.service.js';
import { updateVersioned } from '../platform/db/helpers.js';
import { webhookDelivery, webhookSubscription } from '../platform/db/schema.js';
import { assertDeliverableUrl } from './url-guard.js';

export const MAX_WEBHOOK_ATTEMPTS = 10;

/** `t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>` — same scheme receivers know from Stripe/GitHub. */
export function signPayload(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export const eventMatches = (patterns: string[], type: string) =>
  patterns.some((p) => p === '*' || p === type || (p.endsWith('.*') && type.startsWith(p.slice(0, -1))));

@Injectable()
export class WebhooksService {
  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  list() {
    return this.db.q.select({
      id: webhookSubscription.id, name: webhookSubscription.name, url: webhookSubscription.url, events: webhookSubscription.events,
      isActive: webhookSubscription.isActive, createdAt: webhookSubscription.createdAt, version: webhookSubscription.version,
      pending: sql<number>`(select count(*)::int from core.webhook_delivery d where d.subscription_id = ${webhookSubscription.id} and d.status = 'pending')`,
      failed: sql<number>`(select count(*)::int from core.webhook_delivery d where d.subscription_id = ${webhookSubscription.id} and d.status = 'failed')`,
    }).from(webhookSubscription).where(and(eq(webhookSubscription.companyId, this.db.companyId), isNull(webhookSubscription.deletedAt)));
  }

  async create(input: { name: string; url: string; events: string[] }) {
    await assertDeliverableUrl(input.url, this.config.WEBHOOKS_ALLOW_PRIVATE);
    const id = newId();
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    await this.db.q.insert(webhookSubscription).values({
      id, companyId: this.db.companyId, name: input.name, url: input.url, events: input.events, secret,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    // the secret is shown once; afterwards it can only be rotated
    return { id, name: input.name, url: input.url, events: input.events, secret };
  }

  async update(id: string, input: { name?: string; url?: string; events?: string[]; isActive?: boolean; version?: number }) {
    if (input.url) await assertDeliverableUrl(input.url, this.config.WEBHOOKS_ALLOW_PRIVATE);
    const { version, ...values } = input;
    await updateVersioned(this.db, webhookSubscription, id, version, values, 'Webhook', isNull(webhookSubscription.deletedAt));
  }

  async rotateSecret(id: string) {
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    await updateVersioned(this.db, webhookSubscription, id, undefined, { secret }, 'Webhook', isNull(webhookSubscription.deletedAt));
    return { secret };
  }

  async remove(id: string) {
    await updateVersioned(this.db, webhookSubscription, id, undefined, { deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId, isActive: false }, 'Webhook', isNull(webhookSubscription.deletedAt));
  }

  deliveries(subscriptionId: string) {
    return this.db.q.select({
      id: webhookDelivery.id, eventType: webhookDelivery.eventType, eventId: webhookDelivery.eventId, status: webhookDelivery.status,
      attempts: webhookDelivery.attempts, responseCode: webhookDelivery.responseCode, lastError: webhookDelivery.lastError,
      nextRetryAt: webhookDelivery.nextRetryAt, deliveredAt: webhookDelivery.deliveredAt, createdAt: webhookDelivery.createdAt,
    }).from(webhookDelivery).where(eq(webhookDelivery.subscriptionId, subscriptionId)).orderBy(desc(webhookDelivery.createdAt)).limit(100);
  }

  async retry(deliveryId: string) {
    const rows = await this.db.q.update(webhookDelivery).set({ status: 'pending', nextRetryAt: new Date().toISOString(), attempts: 0 })
      .where(eq(webhookDelivery.id, deliveryId)).returning({ id: webhookDelivery.id });
    if (!rows.length) throw notFound('Entrega', deliveryId);
  }
}

/** Async subscriber for every event: creates one delivery per matching subscription of the event's company. */
@Injectable()
export class WebhookFanoutHandler implements EventHandler {
  constructor(private readonly db: DbService) {}

  async handle(event: DomainEvent): Promise<void> {
    const subs = await this.db.q.select().from(webhookSubscription)
      .where(and(eq(webhookSubscription.companyId, event.companyId), eq(webhookSubscription.isActive, true), isNull(webhookSubscription.deletedAt)));
    const targets = subs.filter((s) => eventMatches(s.events, event.type));
    if (!targets.length) return;
    const payload = { id: event.id, type: event.type, version: event.version, occurredAt: event.occurredAt, companyId: event.companyId, aggregateId: event.aggregateId, data: event.payload };
    await this.db.q.insert(webhookDelivery).values(targets.map((s) => ({
      id: newId(), companyId: event.companyId, subscriptionId: s.id, eventId: event.id, eventType: event.type, payload,
    }))).onConflictDoNothing();
  }
}

/** Worker-side sender: picks due deliveries, POSTs them signed, schedules retries with exponential backoff. */
export class WebhookSender {
  private readonly logger = new Logger('Webhooks');

  constructor(private readonly db: DbService, private readonly config: AppConfig) {}

  async sendDue(limit = 20): Promise<number> {
    return this.db.run(systemContext('webhooks'), async () => {
      const { rows } = await this.db.q.execute<{ id: string; url: string; secret: string; payload: unknown; event_type: string; attempts: number }>(sql`
        select d.id, s.url, s.secret, d.payload, d.event_type, d.attempts
          from core.webhook_delivery d join core.webhook_subscription s on s.id = d.subscription_id
         where d.status = 'pending' and d.next_retry_at <= now() and s.is_active and s.deleted_at is null
         order by d.next_retry_at limit ${limit} for update of d skip locked`);
      for (const d of rows) {
        const body = JSON.stringify(d.payload);
        let code: number | null = null;
        let error: string | null = null;
        try {
          await assertDeliverableUrl(d.url, this.config.WEBHOOKS_ALLOW_PRIVATE); // re-checked: DNS may have changed
          const res = await fetch(d.url, {
            method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(10_000),
            headers: { 'content-type': 'application/json', 'user-agent': 'ERP-Webhooks/1', 'x-erp-event': d.event_type, 'x-erp-delivery': d.id, 'x-erp-signature': signPayload(d.secret, body) },
          });
          code = res.status;
          if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
        } catch (e) {
          error = (e as Error).message.slice(0, 500);
        }
        const attempts = d.attempts + 1;
        if (!error) {
          await this.db.q.update(webhookDelivery).set({ status: 'delivered', attempts, responseCode: code, lastError: null, deliveredAt: new Date().toISOString() }).where(eq(webhookDelivery.id, d.id));
        } else {
          const failed = attempts >= MAX_WEBHOOK_ATTEMPTS;
          const delaySeconds = Math.min(30 * 2 ** (attempts - 1), 6 * 3600);
          await this.db.q.update(webhookDelivery).set({
            status: failed ? 'failed' : 'pending', attempts, responseCode: code, lastError: error,
            nextRetryAt: new Date(Date.now() + delaySeconds * 1000).toISOString(),
          }).where(eq(webhookDelivery.id, d.id));
          if (failed) this.logger.warn(`Webhook ${d.id} falló definitivamente: ${error}`);
        }
      }
      return rows.length;
    });
  }
}
