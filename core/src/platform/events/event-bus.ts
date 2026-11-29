import type { ModuleRef } from '@nestjs/core';
import type { z } from 'zod';
import { DomainError, newId } from '@erp/kernel';
import type { DomainEvent, EventDefinition, EventHandler } from '@erp/module-sdk';
import type { DbService } from '../db/db.service.js';
import { outboxEvent } from '../db/schema.js';
import type { ModuleActivationService } from '../modules/module-activation.service.js';
import type { ModuleRegistry } from '../modules/module-registry.js';

/** Hard stop against runaway event cascades inside one transaction. */
const MAX_EVENTS_PER_TRANSACTION = 2000;

export interface PublishInput<S extends z.ZodType> {
  aggregateId: string;
  payload: z.input<S>;
  /** Defaults to the active company of the context. */
  companyId?: string;
}

/**
 * In-process event bus with a transactional outbox.
 *
 * publish():
 *   1. validates the payload against the event schema,
 *   2. writes it to core.outbox_event in the CURRENT transaction,
 *   3. runs every `sync` subscriber (of modules enabled for that company) in the same transaction.
 *      Events published by subscribers are queued and dispatched in order (breadth-first).
 * `async` subscribers are dispatched after commit by the worker (OutboxRelay -> BullMQ -> EventConsumer).
 * If any sync subscriber throws, the whole business operation is rolled back.
 */
export class EventBus {
  constructor(
    private readonly db: DbService,
    private readonly registry: ModuleRegistry,
    private readonly activation: ModuleActivationService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async publish<S extends z.ZodType>(def: EventDefinition<S>, input: PublishInput<S>): Promise<DomainEvent<z.infer<S>>> {
    const ctx = this.db.ctx;
    const companyId = input.companyId ?? this.db.companyId;
    const parsed = def.schema.safeParse(input.payload);
    if (!parsed.success) {
      throw new DomainError('INVALID_EVENT_PAYLOAD', `Payload inválido para ${def.type}`, 'validation', { issues: parsed.error.issues });
    }
    const event: DomainEvent<z.infer<S>> = {
      id: newId(),
      type: def.type,
      version: def.version,
      companyId,
      aggregateType: def.aggregateType,
      aggregateId: input.aggregateId,
      payload: parsed.data,
      occurredAt: new Date().toISOString(),
      userId: ctx.userId,
      requestId: ctx.requestId,
    };

    await this.db.withCompany(companyId, () =>
      this.db.q.insert(outboxEvent).values({
        id: event.id, companyId, type: event.type, version: event.version, aggregateType: event.aggregateType,
        aggregateId: event.aggregateId, payload: event.payload as object, userId: event.userId,
        requestId: event.requestId, occurredAt: event.occurredAt,
      }));

    const state = this.db.eventState();
    state.eventQueue.push(event);
    if (state.eventQueue.length > MAX_EVENTS_PER_TRANSACTION) {
      throw new DomainError('EVENT_CASCADE_LIMIT', 'Demasiados eventos en una sola operación', 'business_rule');
    }
    if (!state.dispatching) await this.drain();
    return event;
  }

  private async drain(): Promise<void> {
    const state = this.db.eventState();
    state.setDispatching(true);
    try {
      for (let i = 0; i < state.eventQueue.length; i++) {
        const event = state.eventQueue[i] as DomainEvent;
        for (const sub of this.registry.subscribers(event.type, 'sync')) {
          if (!(await this.activation.isEnabled(event.companyId, sub.moduleCode))) continue;
          const handler = this.moduleRef.get<EventHandler>(sub.handler as never, { strict: false });
          await this.db.withCompany(event.companyId, () => handler.handle(event));
        }
      }
    } finally {
      state.eventQueue.length = 0;
      state.setDispatching(false);
    }
  }
}
