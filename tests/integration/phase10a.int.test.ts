import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MailService, type MailMessage } from '@erp/core';
import { Client, ownerQuery, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

describe('Fase 10a — preferencias, primeros pasos, búsqueda global, sesiones y respaldos', () => {
  let x: Phase2Ctx;
  let clerk: Client;
  const mails: MailMessage[] = [];

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Experiencia S.A.');
    const mail = x.api.app.get(MailService, { strict: false });
    mail.send = async (m: MailMessage) => { mails.push(m); return { messageId: null }; };
    const role = await x.admin.post('/roles', { code: 'aux10a', name: 'Auxiliar', permissions: ['core.party.read', 'sales.invoice.read'] });
    const u = await x.admin.post('/users', { email: `aux10a-${x.companyId.slice(-6)}@test.local`, fullName: 'Auxiliar Diez', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.body.id, scopeType: 'company' });
    clerk = new Client(x.api.baseUrl);
    await clerk.login(u.body.email, 'Clave12345', x.companyId);
  }, 90_000);
  afterAll(async () => x?.api.close());

  it('preferences: per user, and per company for the company keys', async () => {
    expect((await x.admin.put('/me/preferences/theme', { value: 'dark' })).status).toBe(204);
    expect((await x.admin.put('/me/preferences/dashboard', { value: { hidden: ['sales.trend'] } })).status).toBe(204);
    expect((await x.admin.get('/me/preferences?keys=theme,dashboard')).body).toEqual({ theme: 'dark', dashboard: { hidden: ['sales.trend'] } });
    expect((await x.admin.put('/me/preferences/theme', { value: 'light' })).status).toBe(204); // upsert
    expect((await x.admin.get('/me/preferences/theme')).body).toEqual({ key: 'theme', value: 'light' });
    expect((await clerk.get('/me/preferences/theme')).body.value).toBeNull(); // not shared between users
    // another company: the home layout is its own, the theme follows the user
    const other = await x.admin.post('/companies', { legalName: 'Otra Experiencia S.A.', taxId: VALID.rucCustomer, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD', planCode: 'complete' });
    await x.admin.switchCompany(other.body.id);
    expect((await x.admin.get('/me/preferences?keys=theme,dashboard')).body).toEqual({ theme: 'light', dashboard: null });
    await x.admin.switchCompany(x.companyId);
    expect((await x.admin.put('/me/preferences/Mal Clave', { value: 1 })).status).toBe(400);
    expect((await x.admin.put('/me/preferences/views:big', { value: 'x'.repeat(70_000) })).status).toBe(400);
  });

  it('set-up checklist: steps of the enabled modules, done when the data exists, by permission', async () => {
    const steps = async (c: Client) => ((await c.get('/onboarding/checklist')).body as { items: Array<{ code: string; done: boolean }> }).items;
    const before = await steps(x.admin);
    expect(before.map((s) => s.code)).toEqual(expect.arrayContaining(['core.brand', 'core.customer', 'loc-ec.signature', 'inventory.product', 'sales.invoice', 'core.team']));
    expect(before.find((s) => s.code === 'inventory.product')!.done).toBe(false);
    await x.admin.post('/inventory/products', { code: 'PRIM', name: 'Primer producto', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '1' });
    expect((await steps(x.admin)).find((s) => s.code === 'inventory.product')!.done).toBe(true);
    expect(before.find((s) => s.code === 'core.brand')!.done).toBe(false);
    expect(before.find((s) => s.code === 'core.team')!.done).toBe(true); // the clerk works here
    const company = (await x.admin.get(`/companies/${x.companyId}`)).body;
    expect((await x.admin.put(`/companies/${x.companyId}/settings`, { ...company.settings, brand: { color: '#7c3aed' } })).status).toBe(200);
    expect((await steps(x.admin)).find((s) => s.code === 'core.brand')!.done).toBe(true);
    expect((await x.admin.get('/me')).body.activeCompany.brandColor).toBe('#7c3aed');
    expect((await steps(clerk)).map((s) => s.code)).toEqual([]); // no write permission: nothing to set up
  });

  it('global search: each module finds its records, only with its permission', async () => {
    await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: '1790011674001', legalName: 'Buscable Cía. Ltda.', roles: ['customer'] });
    await x.admin.post('/inventory/products', { code: 'BUSC-1', name: 'Producto buscable', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '9.5' });
    const groups = (await x.admin.get('/search?q=buscab')).body as Array<{ code: string; hits: Array<{ title: string; link: string }> }>;
    expect(groups.find((g) => g.code === 'core.parties')!.hits[0]).toMatchObject({ title: 'Buscable Cía. Ltda.' });
    expect(groups.find((g) => g.code === 'inventory.products')!.hits[0]).toMatchObject({ title: 'BUSC-1 · Producto buscable', link: expect.stringMatching(/^\/inventory\/products\?id=/) });
    const forClerk = (await clerk.get('/search?q=buscab')).body as Array<{ code: string }>;
    expect(forClerk.map((g) => g.code)).toEqual(['core.parties']); // no product permission
    expect((await x.admin.get('/search?q=%25')).body).toEqual([]); // wildcards are literal
    expect((await x.admin.get('/search?q=a')).body).toEqual([]);   // too short
  });

  it('sessions: list with the current one, alert on a new device, remote sign-out', async () => {
    const before = mails.length;
    const laptop = new Client(x.api.baseUrl);
    laptop.userAgent = CHROME_WINDOWS;
    await laptop.login(x.adminEmail, x.adminPassword, x.companyId);
    expect(mails.length).toBe(before + 1);
    expect(mails.at(-1)!.subject).toBe('Nuevo inicio de sesión en su cuenta');
    expect(mails.at(-1)!.text).toContain('Chrome en Windows');
    expect(((await x.admin.get('/notifications')).body as Array<{ title: string }>).some((n) => n.title === 'Nuevo inicio de sesión')).toBe(true);
    // the same kind of device again: no new alert
    const again = new Client(x.api.baseUrl);
    again.userAgent = CHROME_WINDOWS;
    await again.login(x.adminEmail, x.adminPassword, x.companyId);
    expect(mails.length).toBe(before + 1);

    const list = (await laptop.get('/auth/sessions')).body as Array<{ id: string; device: string; current: boolean }>;
    const mine = list.find((s) => s.current)!;
    expect(mine.device).toBe('Chrome en Windows');
    expect(list.length).toBeGreaterThanOrEqual(3);
    // close the laptop's session from another one
    expect((await x.admin.del(`/auth/sessions/${mine.id}`)).status).toBe(204);
    expect((await laptop.post('/auth/refresh')).status).toBe(401);
    expect((await clerk.del(`/auth/sessions/${list.find((s) => !s.current)!.id}`)).status).toBe(404); // not someone else's
    // "close all the others": only the current session survives
    const closed = (await again.del('/auth/sessions')).body.closed as number;
    expect(closed).toBeGreaterThanOrEqual(1);
    expect(((await again.get('/auth/sessions')).body as Array<{ current: boolean }>).map((s) => s.current)).toEqual([true]);
    expect((await x.admin.post('/auth/refresh')).status).toBe(401);
  });

  it('profile: name change', async () => {
    expect((await clerk.patch('/me', { fullName: 'Auxiliar Renombrado' })).status).toBe(204);
    expect((await clerk.get('/me')).body.user.fullName).toBe('Auxiliar Renombrado');
    expect((await clerk.patch('/me', { fullName: 'A' })).status).toBe(400);
  });

  it('system status and "back up now": administrators only, one request at a time', async () => {
    expect((await clerk.get('/system/status')).status).toBe(403);
    const s = (await x.admin.get('/system/status')).body;
    expect(s).toMatchObject({ version: expect.any(String), databaseBytes: expect.any(Number) });
    const r = await x.admin.post('/system/backups');
    expect(r.status).toBe(202);
    expect((await x.admin.post('/system/backups')).body.error.code).toBe('BACKUP_PENDING');
    const after = (await x.admin.get('/system/status')).body;
    expect(after.pending).toBe(true);
    // the maintenance container records the result; here we play its part
    await ownerQuery("update core.backup_run set status = 'ok', started_at = now(), finished_at = now(), name = 'prueba', db_bytes = 1024, files_bytes = 2048 where id = $1", [r.body.id]);
    const done = (await x.admin.get('/system/status')).body;
    expect(done).toMatchObject({ pending: false, backupHealth: 'ok', lastBackup: { name: 'prueba', dbBytes: 1024 } });
  });
});
