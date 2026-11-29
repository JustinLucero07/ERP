import type { z } from 'zod';

/** Envelope persisted in core.outbox_event and delivered to subscribers. */
export interface DomainEvent<P = unknown> {
  id: string;
  type: string;
  version: number;
  companyId: string;
  aggregateType: string;
  aggregateId: string;
  payload: P;
  occurredAt: string;
  userId: string | null;
  requestId: string | null;
}

export interface EventHandler<P = unknown> {
  handle(event: DomainEvent<P>): Promise<void>;
}

/** Typed event definition living in a module's `contracts`. */
export interface EventDefinition<S extends z.ZodType> {
  readonly type: string;
  readonly version: number;
  readonly aggregateType: string;
  readonly schema: S;
}

export function defineEvent<S extends z.ZodType>(def: {
  type: string;
  version?: number;
  aggregateType: string;
  schema: S;
}): EventDefinition<S> {
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/.test(def.type)) {
    throw new Error(`Invalid event type "${def.type}". Expected <module>.<aggregate>.<past_tense_fact>`);
  }
  return { version: 1, ...def };
}

export type EventPayload<E> = E extends EventDefinition<infer S> ? z.infer<S> : never;
