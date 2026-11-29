import { Injectable, Module } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EventConsumer, type PartyCreated } from '../../core/src/index.js';
import { defineModule, type DomainEvent, type EventHandler, type EventPayload } from '../../packages/module-sdk/src/index.js';
import { installedModules } from '../../apps/api/src/installed-modules.js';
import { startWorker, type RunningWorker } from '../../apps/worker/src/worker.js';
import { Client, createTenantAdmin, ownerQuery, startApi, testConfig, type TestApi, VALID } from './helpers.js';

type Payload = EventPayload<typeof PartyCreated>;
const received = { sync: [] as string[], async: [] as string[] };

/** Sync subscriber: runs inside the publisher's transaction. Throwing rolls back the whole operation. */
@Injectable()
class VetoPartyHandler implements EventHandler<Payload> {
  async handle(e: DomainEvent<Payload>) {
    received.sync.push(e.payload.legalName);
    if (e.payload.legalName.includes('VETO')) throw new Error('vetoed by test module');
  }
}

/** Async subscriber: runs after commit in the worker, exactly once. */
@Injectable()
class CountPartyHandler implements EventHandler<Payload> {
  async handle(e: DomainEvent<Payload>) {
    received.async.push(e.id);
  }
}

@Module({ providers: [VetoPartyHandler, CountPartyHandler] })
class TestEventsModule {}

const testManifest = defineModule({
  code: 'test-events', kind: 'module', version: '1.0.0', label: 'Test events', dependsOn: ['core'], nestModule: TestEventsModule,
  events: {
    subscribes: [
      { event: 'core.party.created', handler: VetoPartyHandler, mode: 'sync' },
      { event: 'core.party.created', handler: CountPartyHandler, mode: 'async' },
    ],
  },
});
const manifests = [...installedModules, testManifest];

describe('Bus de eventos: síncrono transaccional + outbox asíncrono', () => {
  let api: TestApi;
  let worker: RunningWorker;
  let admin: Client;
  let companyId: string;

  beforeAll(async () => {
    await ownerQuery(`insert into core.module (code, kind, version, label) values ('test-events', 'module', '1.0.0', 'Test') on conflict do nothing`);
    api = await startApi(manifests);
    worker = await startWorker(testConfig(), manifests, { relayIntervalMs: 50 });
    const t = await createTenantAdmin();
    admin = new Client(api.baseUrl);
    await admin.login(t.email, t.password);
    const c = await admin.post('/companies', { legalName: 'Eventos S.A.', taxId: VALID.rucOptics, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD' });
    companyId = c.body.id;
    await admin.switchCompany(companyId);
  });
  afterAll(async () => {
    await worker?.stop();
    await api?.close();
  });

  const createParty = (legalName: string, idNumber: string) =>
    admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber, legalName, roles: ['customer'] });

  it('does not run subscribers of a module disabled for the company', async () => {
    const r = await createParty('Sin módulo', VALID.cedula);
    expect(r.status).toBe(201);
    expect(received.sync).not.toContain('Sin módulo');
  });

  it('runs sync subscribers in the same transaction and rolls everything back if one fails', async () => {
    const enable = await admin.post(`/companies/${companyId}/modules/test-events/enable`);
    expect(enable.status).toBe(200);

    const vetoed = await createParty('Cliente VETO', VALID.cedula2);
    expect(vetoed.status).toBe(500);
    expect(received.sync).toContain('Cliente VETO');
    const parties = await ownerQuery(`select id from core.party where company_id = $1 and legal_name = 'Cliente VETO'`, [companyId]);
    expect(parties).toHaveLength(0);
    const events = await ownerQuery(`select id from core.outbox_event where company_id = $1 and payload->>'legalName' = 'Cliente VETO'`, [companyId]);
    expect(events).toHaveLength(0);
  });

  it('delivers committed events to async subscribers through the outbox, exactly once', async () => {
    const ok = await createParty('Cliente OK', VALID.cedula2);
    expect(ok.status).toBe(201);
    const [event] = await ownerQuery<{ id: string; occurred_at: Date }>(
      `select id, occurred_at from core.outbox_event where company_id = $1 and type = 'core.party.created' and aggregate_id = $2`, [companyId, ok.body.id]);
    expect(event).toBeDefined();

    await expect.poll(() => received.async.includes(event!.id), { timeout: 15_000, interval: 100 }).toBe(true);
    const [published] = await ownerQuery<{ published_at: Date | null }>(`select published_at from core.outbox_event where id = $1`, [event!.id]);
    expect(published!.published_at).not.toBeNull();

    // A redelivery (crash between commit and ack, relay re-send...) is ignored thanks to the consumption ledger.
    const consumer = api.app.get(EventConsumer);
    const again = await consumer.process({ handler: 'test-events.CountPartyHandler', eventId: event!.id, occurredAt: event!.occurred_at.toISOString() });
    expect(again).toBe('duplicate');
    expect(received.async.filter((id) => id === event!.id)).toHaveLength(1);
  });
});
