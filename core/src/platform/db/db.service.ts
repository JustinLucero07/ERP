import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import { DomainError } from '@erp/kernel';
import type { RequestContext } from '../context.js';
import type { Database, Tx } from './database.js';

interface TxStore {
  tx: Tx;
  ctx: RequestContext;
  /** per-transaction memo (permission grants, enabled modules...) */
  cache: Map<string, unknown>;
  /** domain events waiting for sync dispatch */
  eventQueue: unknown[];
  dispatching: boolean;
  afterCommit: Array<() => void | Promise<void>>;
}

const als = new AsyncLocalStorage<TxStore>();

async function applyContext(tx: Tx, ctx: RequestContext): Promise<void> {
  await tx.execute(sql`select
    set_config('app.tenant_id', ${ctx.tenantId ?? ''}, true),
    set_config('app.user_id', ${ctx.userId ?? ''}, true),
    set_config('app.company_ids', ${ctx.companyId ? `{${ctx.companyId}}` : '{}'}, true),
    set_config('app.request_id', ${ctx.requestId}, true),
    set_config('app.system', ${ctx.system ? 'on' : 'off'}, true)`);
}

/**
 * Unit of work. Every request / job runs inside exactly one transaction whose Postgres session carries the
 * request context. Services access the current transaction through `db.q` — never through a global pool —
 * so RLS always applies and all writes of a business operation (including sync event subscribers) commit together.
 */
export class DbService {
  constructor(private readonly database: Database) {}

  /** Runs `fn` in a new transaction with the given context; when already inside one, switches context temporarily. */
  async run<T>(ctx: RequestContext, fn: () => Promise<T>): Promise<T> {
    const current = als.getStore();
    if (current) return this.switchContext(ctx, fn);
    const afterCommit: TxStore['afterCommit'] = [];
    const result = await this.database.drizzle.transaction(async (tx) => {
      await applyContext(tx, ctx);
      return als.run({ tx, ctx, cache: new Map(), eventQueue: [], dispatching: false, afterCommit }, fn);
    });
    for (const cb of afterCommit) await cb();
    return result;
  }

  /**
   * Runs `fn` in a separate transaction that commits independently of the current one
   * (e.g. record a failed login even though the request ends with an error and rolls back).
   */
  runIsolated<T>(ctx: RequestContext, fn: () => Promise<T>): Promise<T> {
    return als.exit(() => this.run(ctx, fn));
  }

  /** Current transaction. Throws when called outside a unit of work (programming error). */
  get q(): Tx {
    return this.store().tx;
  }

  get ctx(): RequestContext {
    return this.store().ctx;
  }

  get inTransaction(): boolean {
    return als.getStore() !== undefined;
  }

  /** Company of the current context; throws a 400 if the request has no active company. */
  get companyId(): string {
    const id = this.store().ctx.companyId;
    if (!id) throw new DomainError('COMPANY_REQUIRED', 'Seleccione una empresa activa', 'validation');
    return id;
  }

  /** Run `fn` acting on another company inside the same transaction (caller must have authorized it). */
  withCompany<T>(companyId: string, fn: () => Promise<T>): Promise<T> {
    return this.switchContext({ ...this.ctx, companyId }, fn);
  }

  /** Run `fn` with RLS bypass (trusted internal logic only). */
  system<T>(fn: () => Promise<T>, base?: Partial<RequestContext>): Promise<T> {
    if (!this.inTransaction) {
      return this.run({ tenantId: null, userId: null, companyId: null, isTenantAdmin: false, requestId: 'system', ...base, system: true }, fn);
    }
    return this.switchContext({ ...this.ctx, ...base, system: true }, fn);
  }

  memo<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const cache = this.store().cache;
    if (!cache.has(key)) cache.set(key, compute());
    return cache.get(key) as Promise<T>;
  }

  invalidate(prefix: string): void {
    const cache = this.store().cache;
    for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k);
  }

  /**
   * Runs `fn` inside a SAVEPOINT of the current transaction. If it throws, or when `discard` is set (dry runs), everything it did is
   * undone: rows, queued domain events, after-commit callbacks and the per-transaction cache. Used by imports (each row in its own
   * savepoint, a preview discards all) and by the dashboard (a failing widget does not abort the others).
   */
  async savepoint<T>(fn: () => Promise<T>, opts: { discard?: boolean } = {}): Promise<T> {
    const store = this.store();
    const name = `sp_${(this.spSeq = (this.spSeq + 1) % 1_000_000)}`;
    const marks = { events: store.eventQueue.length, after: store.afterCommit.length };
    const undo = async () => {
      await store.tx.execute(sql.raw(`rollback to savepoint ${name}`));
      store.eventQueue.length = Math.min(store.eventQueue.length, marks.events);
      store.afterCommit.length = Math.min(store.afterCommit.length, marks.after);
      store.cache.clear();
    };
    await store.tx.execute(sql.raw(`savepoint ${name}`));
    let result: T;
    try {
      result = await fn();
    } catch (e) {
      await undo();
      throw e;
    }
    if (opts.discard) await undo();
    else await store.tx.execute(sql.raw(`release savepoint ${name}`));
    return result;
  }
  private spSeq = 0;

  /** Register a callback executed only if the transaction commits (e.g. enqueue jobs, send emails). */
  afterCommit(cb: () => void | Promise<void>): void {
    this.store().afterCommit.push(cb);
  }

  /** @internal used by EventBus */
  eventState(): Pick<TxStore, 'eventQueue'> & { dispatching: boolean; setDispatching(v: boolean): void } {
    const s = this.store();
    return { eventQueue: s.eventQueue, dispatching: s.dispatching, setDispatching: (v) => { s.dispatching = v; } };
  }

  private async switchContext<T>(ctx: RequestContext, fn: () => Promise<T>): Promise<T> {
    const store = this.store();
    const previous = store.ctx;
    await applyContext(store.tx, ctx);
    store.ctx = ctx;
    try {
      return await fn();
    } finally {
      store.ctx = previous;
      // If the transaction is already aborted this fails too; the original error is the one that matters.
      await applyContext(store.tx, previous).catch(() => undefined);
    }
  }

  private store(): TxStore {
    const s = als.getStore();
    if (!s) throw new Error('No active unit of work: wrap the call in DbService.run()');
    return s;
  }
}
