import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installedModules } from '../../apps/api/src/installed-modules.js';
import { startWorker, type RunningWorker } from '../../apps/worker/src/worker.js';
import { Client, createTenantAdmin, ownerQuery, startApi, testConfig, type TestApi, VALID } from './helpers.js';

interface Received { url: string; headers: IncomingMessage['headers']; body: string }

describe('Integraciones: API keys y webhooks firmados', () => {
  let api: TestApi;
  let worker: RunningWorker;
  let admin: Client;
  let receiver: Server;
  let receiverUrl: string;
  const received: Received[] = [];
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        received.push({ url: req.url ?? '', headers: req.headers, body });
        res.writeHead(req.url === '/fail' ? 500 : 204).end();
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    receiverUrl = `http://127.0.0.1:${(receiver.address() as { port: number }).port}`;

    api = await startApi();
    worker = await startWorker(testConfig(), installedModules, { relayIntervalMs: 50, webhookIntervalMs: 50 });
    const t = await createTenantAdmin();
    admin = new Client(api.baseUrl);
    await admin.login(t.email, t.password);
    const c = await admin.post('/companies', { legalName: 'Integraciones S.A.', taxId: VALID.rucCustomer, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD' });
    ids.company = c.body.id;
    await admin.switchCompany(ids.company);
  });
  afterAll(async () => {
    await worker?.stop();
    await api?.close();
    receiver?.close();
  });

  it('API keys: limited permissions, audit as integration, revocation', async () => {
    expect((await admin.post('/api-keys', { name: 'Todo', permissions: ['*'] })).status).toBe(400);
    const created = await admin.post('/api-keys', { name: 'Tienda online', permissions: ['core.party.read', 'core.party.write'] });
    expect(created.status).toBe(201);
    expect(created.body.token).toMatch(/^erp_[a-f0-9]{12}_/);
    expect((await admin.get('/api-keys')).body[0]).not.toHaveProperty('token');

    const integration = new Client(api.baseUrl);
    integration.apiKey = created.body.token;
    expect((await integration.get('/parties')).status).toBe(200);
    expect((await integration.get('/users')).status).toBe(403);
    const p = await integration.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Cliente Web', roles: ['customer'] });
    expect(p.status).toBe(201);
    const [audit] = await ownerQuery<{ user_id: string | null; request_id: string }>(`select user_id, request_id from core.audit_log where table_name = 'core.party' and record_id = $1`, [p.body.id]);
    expect(audit!.user_id).toBeNull();
    expect(audit!.request_id).toMatch(new RegExp(`^apikey:${created.body.prefix}:`));

    const wrong = new Client(api.baseUrl);
    wrong.apiKey = created.body.token.slice(0, -2) + 'xx';
    expect((await wrong.get('/parties')).status).toBe(401);

    await admin.del(`/api-keys/${created.body.id}`);
    expect((await integration.get('/parties')).body.error.code).toBe('INVALID_API_KEY');
  });

  it('delivers signed webhooks for matching events and records the deliveries', async () => {
    const hook = await admin.post('/webhooks', { name: 'ERP externo', url: `${receiverUrl}/hook`, events: ['core.party.*'] });
    expect(hook.status).toBe(201);
    expect(hook.body.secret).toMatch(/^whsec_/);
    const failing = await admin.post('/webhooks', { name: 'Caído', url: `${receiverUrl}/fail`, events: ['core.party.created'] });

    const p = await admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Proveedor Webhook', roles: ['supplier'] });
    expect(p.status).toBe(201);

    await expect.poll(() => received.filter((r) => r.headers['x-erp-event'] === 'core.party.created' && r.body.includes(p.body.id)).length, { timeout: 15_000, interval: 100 }).toBeGreaterThanOrEqual(2);
    const ok = received.find((r) => r.url === '/hook' && r.body.includes(p.body.id))!;

    // verify the signature exactly like a receiver would, with this endpoint's secret
    const [, t, v1] = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(String(ok.headers['x-erp-signature']))!;
    expect(createHmac('sha256', hook.body.secret).update(`${t}.${ok.body}`).digest('hex')).toBe(v1);
    expect(createHmac('sha256', failing.body.secret).update(`${t}.${ok.body}`).digest('hex')).not.toBe(v1);
    const payload = JSON.parse(ok.body);
    expect(payload).toMatchObject({ type: 'core.party.created', companyId: ids.company, data: { legalName: 'Proveedor Webhook' } });

    await expect.poll(async () => (await admin.get(`/webhooks/${hook.body.id}/deliveries`)).body.find((d: { eventType: string }) => d.eventType === 'core.party.created')?.status, { timeout: 10_000 }).toBe('delivered');
    const failed = (await admin.get(`/webhooks/${failing.body.id}/deliveries`)).body[0];
    expect(failed).toMatchObject({ status: 'pending', attempts: 1, responseCode: 500, lastError: 'HTTP 500' });
    expect(new Date(failed.nextRetryAt).getTime()).toBeGreaterThan(Date.now()); // exponential backoff

    // events not matching the subscription are not delivered to it
    const before = received.length;
    await admin.post('/branches', { code: '009', name: 'Sin webhook' });
    await worker.relayNow();
    await worker.sendWebhooksNow();
    expect(received.slice(before).some((r) => !String(r.headers['x-erp-event']).startsWith('core.party'))).toBe(false);
  });

  it('rejects webhook URLs that are not http(s)', async () => {
    expect((await admin.post('/webhooks', { name: 'Malo', url: 'file:///etc/passwd', events: ['*'] })).status).toBe(400);
  });
});
