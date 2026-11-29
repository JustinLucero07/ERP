import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  type AppConfig, DbService, EVENTS_QUEUE, EventConsumer, type EventJobData, ModuleActivationService, ModuleRegistry,
  OutboxRelay, PlatformModule, WebhookSender,
} from '@erp/core';
import type { ModuleManifest } from '@erp/module-sdk';

export interface RunningWorker {
  stop(): Promise<void>;
  /** Relays pending outbox rows now (tests / manual trigger). */
  relayNow(): Promise<number>;
  /** Sends due webhook deliveries now (tests / manual trigger). */
  sendWebhooksNow(): Promise<number>;
}

/** BullMQ needs `maxRetriesPerRequest: null` on the connections it uses for blocking commands. */
const redisConnection = (url: string) => new Redis(url, { maxRetriesPerRequest: null });

/**
 * Background process:
 *  - WebhookSender: delivers signed webhooks with retries and exponential backoff.
 *  - OutboxRelay: every second moves committed domain events to BullMQ (one job per async subscriber).
 *  - EventConsumer: executes async subscribers exactly once, with retries and exponential backoff.
 * Monthly partitions of audit_log / outbox_event are created by `db:migrate` (3 months ahead, run on every deploy
 * and by the daily maintenance cron of Phase 8); a DEFAULT partition guarantees inserts never fail meanwhile.
 */
export async function startWorker(config: AppConfig, manifests: ModuleManifest[], opts: { relayIntervalMs?: number; webhookIntervalMs?: number } = {}): Promise<RunningWorker> {
  @Module({
    imports: [PlatformModule.forRoot({ config, manifests }), ...manifests.flatMap((m) => (m.nestModule ? [m.nestModule] : []))],
  })
  class WorkerModule {}

  const logger = new Logger('Worker');
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn', 'log'], abortOnError: false });
  const queueConnection = redisConnection(config.REDIS_URL);
  const workerConnection = redisConnection(config.REDIS_URL);
  const queue = new Queue<EventJobData>(EVENTS_QUEUE, { connection: queueConnection });
  const db = app.get(DbService);
  const relay = new OutboxRelay(db, app.get(ModuleRegistry), app.get(ModuleActivationService), queue as never);
  const consumer = app.get(EventConsumer);

  const worker = new Worker<EventJobData>(EVENTS_QUEUE, async (job) => consumer.process(job.data), { connection: workerConnection, concurrency: 10 });
  worker.on('failed', (job, err) => logger.warn(`Job ${job?.id} falló (intento ${job?.attemptsMade}): ${err.message}`));

  let running = true;
  let relaying: Promise<unknown> = Promise.resolve();
  const loop = async () => {
    while (running) {
      relaying = relay.relayBatch().catch((e: Error) => { logger.error(`Relay: ${e.message}`); return 0; });
      const n = (await relaying) as number;
      if (n === 0) await new Promise((r) => setTimeout(r, opts.relayIntervalMs ?? 1000));
    }
  };
  void loop();

  // webhook deliveries (rows created by the async WebhookFanout subscriber)
  const sender = new WebhookSender(db, config);
  let sending: Promise<unknown> = Promise.resolve();
  const sendLoop = async () => {
    while (running) {
      sending = sender.sendDue().catch((e: Error) => { logger.error(`Webhooks: ${e.message}`); return 0; });
      const n = (await sending) as number;
      if (n === 0) await new Promise((r) => setTimeout(r, opts.webhookIntervalMs ?? 2000));
    }
  };
  void sendLoop();

  logger.log('Worker iniciado: outbox relay + consumidor de eventos');
  return {
    relayNow: () => relay.relayBatch(),
    sendWebhooksNow: () => sender.sendDue(),
    async stop() {
      running = false;
      await relaying;
      await sending;
      await worker.close();
      await queue.close();
      queueConnection.disconnect();
      workerConnection.disconnect();
      await app.close();
    },
  };
}
