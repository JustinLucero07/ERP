import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTenantAdmin, ownerQuery, startApi, type TestApi, VALID } from './helpers.js';

/**
 * End-to-end over HTTP against a real Postgres: auth, companies with localization plugin, modules,
 * branch-scoped permissions, parties, RLS isolation, audit trail and effective-dated parameters.
 */
describe('Fase 1a — flujo completo por API', () => {
  let api: TestApi;
  let admin: Client;
  let tenant: Awaited<ReturnType<typeof createTenantAdmin>>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    api = await startApi();
    tenant = await createTenantAdmin();
    admin = new Client(api.baseUrl);
  });
  afterAll(async () => api?.close());

  it('rejects wrong credentials and logs in a tenant admin without companies', async () => {
    const bad = await new Client(api.baseUrl).post('/auth/login', { email: tenant.email, password: 'wrong-pass1' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');

    const s = await admin.login(tenant.email, tenant.password);
    expect(s.companyId).toBeNull();
    const me = await admin.get('/me');
    expect(me.status).toBe(200);
    expect(me.body.user.isTenantAdmin).toBe(true);
    expect(me.body.companies).toEqual([]);

    const noCompany = await admin.get('/parties');
    expect(noCompany.status).toBe(400);
    expect(noCompany.body.error.code).toBe('COMPANY_REQUIRED');
  });

  it('creates an Ecuadorian company: validates RUC via the EC plugin and seeds VAT taxes through a sync event', async () => {
    // third digit 8 does not exist in Ecuadorian RUCs
    const invalid = await admin.post('/companies', { legalName: 'Mala S.A.', taxId: '1782718309001', countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('INVALID_TAX_ID');

    const created = await admin.post('/companies', {
      legalName: 'Fábrica Test S.A.', taxId: VALID.rucFactory, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD', planCode: 'complete',
    });
    expect(created.status).toBe(201);
    ids.factory = created.body.id;
    expect(created.body.settings.amountDecimals).toBe(2);

    await admin.switchCompany(ids.factory);
    const taxes = await admin.get('/taxes');
    expect(taxes.status).toBe(200);
    expect(taxes.body.filter((t: { kind: string }) => t.kind === 'vat').map((t: { code: string }) => t.code).sort()).toEqual(['IVA0', 'IVA15', 'IVA5', 'IVA_EXENTO', 'IVA_NO_OBJETO']);
    expect(taxes.body.find((t: { code: string }) => t.code === 'RIVA-30')).toMatchObject({ kind: 'withholding_vat', calcBase: 'tax_amount', locData: { sri: { codigo: '2', codigoRetencion: '1' } } });
    const iva15 = taxes.body.find((t: { code: string }) => t.code === 'IVA15');
    expect(iva15.rate).toBe('15.000000');
    expect(iva15.locData.sri.codigoPorcentaje).toBe('4');

    const modules = await admin.get(`/companies/${ids.factory}/modules`);
    const enabled = modules.body.filter((m: { enabled: boolean }) => m.enabled).map((m: { code: string }) => m.code);
    expect(enabled).toEqual(expect.arrayContaining(['core', 'loc-ec']));

    const branches = await admin.get('/branches');
    expect(branches.body).toHaveLength(1);
    expect(branches.body[0]).toMatchObject({ code: '001', isMain: true });
    ids.mainBranch = branches.body[0].id;
  });

  it('a company without localization uses the generic validator and gets no fiscal seeds', async () => {
    const created = await admin.post('/companies', { legalName: 'Genérica LLC', taxId: 'ANY-123', countryCode: 'US', baseCurrency: 'USD' });
    expect(created.status).toBe(201);
    ids.generic = created.body.id;
    await admin.switchCompany(ids.generic);
    expect((await admin.get('/taxes')).body).toEqual([]);
    const party = await admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: '12-3456789', legalName: 'US Vendor Inc', roles: ['supplier'] });
    expect(party.status).toBe(201);
    expect(party.body.idNumber).toBe('123456789');
    await admin.switchCompany(ids.factory);
  });

  it('protects mandatory modules', async () => {
    expect((await admin.post(`/companies/${ids.factory}/modules/core/disable`)).body.error.code).toBe('MODULE_REQUIRED');
    expect((await admin.post(`/companies/${ids.factory}/modules/loc-ec/disable`)).body.error.code).toBe('MODULE_REQUIRED');
  });

  it('sets up a second branch, a branch-scoped role and a user', async () => {
    const north = await admin.post('/branches', { code: '002', name: 'Sucursal Norte' });
    expect(north.status).toBe(201);
    ids.north = north.body.id;
    const wh = await admin.post('/warehouses', { branchId: ids.north, code: 'BOD-N1', name: 'Bodega Norte' });
    expect(wh.status).toBe(201);

    const dupBranch = await admin.post('/branches', { code: '002', name: 'Otra' });
    expect(dupBranch.status).toBe(409);
    expect(dupBranch.body.error.code).toBe('DUPLICATE');

    const unknownPerm = await admin.post('/roles', { code: 'xx', name: 'Rol X', permissions: ['sales.invoice.fly'] });
    expect(unknownPerm.body.error.code).toBe('UNKNOWN_PERMISSION');

    const role = await admin.post('/roles', {
      code: 'seller', name: 'Vendedor', permissions: ['core.party.read', 'core.party.write', 'core.branch.read', 'core.warehouse.read'],
    });
    expect(role.status).toBe(201);
    ids.sellerRole = role.body.id;

    const user = await admin.post('/users', { email: `seller-${ids.factory.slice(-8)}@test.local`, fullName: 'Vendedor Norte', password: 'Vendedor123' });
    expect(user.status).toBe(201);
    ids.seller = user.body.id;
    ids.sellerEmail = user.body.email;

    const assign = await admin.post(`/users/${ids.seller}/roles`, { roleId: ids.sellerRole, scopeType: 'branch', scopeId: ids.north });
    expect(assign.status).toBe(201);
    expect(assign.body[0]).toMatchObject({ roleCode: 'seller', scopeType: 'branch', scopeName: 'Sucursal Norte' });
  });

  it('the seller only sees what their role and branch allow', async () => {
    const seller = new Client(api.baseUrl);
    const s = await seller.login(ids.sellerEmail!, 'Vendedor123');
    expect(s.companyId).toBe(ids.factory);

    const menu = await seller.get('/meta/menu');
    const flat = JSON.stringify(menu.body);
    expect(flat).toContain('/parties');
    expect(flat).toContain('/settings/branches');
    expect(flat).not.toContain('/settings/users');

    const branches = await seller.get('/branches');
    expect(branches.body.map((b: { code: string }) => b.code)).toEqual(['002']);
    expect((await seller.get(`/branches/${ids.mainBranch}`)).status).toBe(403);
    expect((await seller.get('/warehouses')).body.map((w: { code: string }) => w.code)).toEqual(['BOD-N1']);

    const users = await seller.get('/users');
    expect(users.status).toBe(403);
    expect(users.body.error.code).toBe('FORBIDDEN');
    expect((await seller.post('/roles', { code: 'boss', name: 'Jefe', permissions: ['*'] })).status).toBe(403);

    // parties
    const badCedula = await seller.post('/parties', { kind: 'person', idType: 'national_id', idNumber: '1715223480', legalName: 'Juan Error', roles: ['customer'] });
    expect(badCedula.status).toBe(400);
    expect(badCedula.body.error.code).toBe('INVALID_ID_NUMBER');

    const p = await seller.post('/parties', {
      kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Cliente Andes S.A.', roles: ['customer'],
      addresses: [{ line1: 'Av. Amazonas N24', city: 'Quito', countryCode: 'EC', isDefault: true }], contacts: [{ name: 'Ana Compras', email: 'ana@andes.test' }],
    });
    expect(p.status).toBe(201);
    expect(p.body.addresses).toHaveLength(1);
    ids.party = p.body.id;

    const dup = await seller.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Duplicado', roles: ['customer'] });
    expect(dup.status).toBe(409);

    const badRole = await seller.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Paciente X', roles: ['patient'] });
    expect(badRole.body.error.code).toBe('INVALID_PARTY_ROLE');

    const upd = await seller.patch(`/parties/${ids.party}`, { version: p.body.version, tradeName: 'Andes' });
    expect(upd.status).toBe(200);
    expect(upd.body.version).toBe(p.body.version + 1);
    const stale = await seller.patch(`/parties/${ids.party}`, { version: p.body.version, tradeName: 'Otra' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const list = await seller.get('/parties?q=andes&role=customer');
    expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([ids.party]);
    expect(list.body.items[0].roles).toEqual(['customer']);

    expect((await seller.del(`/parties/${ids.party}`)).status).toBe(403); // core.party.delete not granted
  });

  it('prevents privilege escalation by delegated administrators', async () => {
    const role = await admin.post('/roles', { code: 'hr', name: 'RR.HH.', permissions: ['core.user.read', 'core.user.write', 'core.role.read', 'core.role.write', 'core.party.read'] });
    const u = await admin.post('/users', { email: `hr-${ids.factory.slice(-8)}@test.local`, fullName: 'RRHH', password: 'Recursos123' });
    await admin.post(`/users/${u.body.id}/roles`, { roleId: role.body.id, scopeType: 'company' });

    const hr = new Client(api.baseUrl);
    await hr.login(u.body.email, 'Recursos123');
    const escalate = await hr.post('/roles', { code: 'more', name: 'Más', permissions: ['core.party.write'] });
    expect(escalate.status).toBe(403);
    expect(escalate.body.error.code).toBe('PRIVILEGE_ESCALATION');
    const assignSeller = await hr.post(`/users/${u.body.id}/roles`, { roleId: ids.sellerRole, scopeType: 'company' });
    expect(assignSeller.body.error.code).toBe('PRIVILEGE_ESCALATION');
    const ok = await hr.post('/roles', { code: 'viewer', name: 'Consulta', permissions: ['core.party.read'] });
    expect(ok.status).toBe(201);
  });

  it('isolates companies: data of one company is invisible from another, even by id', async () => {
    await admin.switchCompany(ids.generic);
    expect((await admin.get(`/parties/${ids.party}`)).status).toBe(404);
    expect((await admin.get('/parties')).body.items.every((p: { id: string }) => p.id !== ids.party)).toBe(true);
    await admin.switchCompany(ids.factory);
    expect((await admin.get(`/parties/${ids.party}`)).status).toBe(200);
  });

  it('records a full audit trail with the acting user (written by DB trigger)', async () => {
    const audit = await admin.get(`/audit?table=core.party&recordId=${ids.party}`);
    expect(audit.status).toBe(200);
    const actions = audit.body.items.map((a: { action: string }) => a.action);
    expect(actions).toEqual(['update', 'insert']);
    const update = audit.body.items[0];
    expect(update.userId).toBe(ids.seller);
    expect(update.userName).toBe('Vendedor Norte');
    expect(update.changedFields).toEqual(['trade_name']);
    expect(update.oldValues).toEqual({ trade_name: null });
    expect(update.newValues).toEqual({ trade_name: 'Andes' });

    const userAudit = await ownerQuery<{ new_values: Record<string, unknown> }>(
      `select new_values from core.audit_log where table_name = 'core.user_account' and record_id = $1`, [ids.seller]);
    expect(userAudit[0]!.new_values).not.toHaveProperty('password_hash');
  });

  it('resolves effective-dated parameters (global from the localization, overridable by company)', async () => {
    const at = async (d: string) => (await admin.get(`/parameters?namespace=ec.tax&at=${d}`)).body
      .find((p: { key: string }) => p.key === 'vat_general_rate');
    expect((await at('2023-05-10')).value).toBe(12);
    expect(await at('2025-01-01')).toMatchObject({ value: 15, scope: 'global' });

    const set = await admin.post('/parameters', { namespace: 'ec.tax', key: 'vat_general_rate', value: 16, validFrom: '2030-01-01' });
    expect(set.status).toBe(201);
    expect(await at('2030-06-01')).toMatchObject({ value: 16, scope: 'company' });
    expect((await at('2029-12-31')).value).toBe(15);

    await admin.switchCompany(ids.generic);
    expect((await at('2030-06-01')).value).toBe(15); // other companies keep the global value
    await admin.switchCompany(ids.factory);
  });

  it('rotates refresh tokens and revokes the whole session on token reuse', async () => {
    const c = new Client(api.baseUrl);
    await c.login(tenant.email, tenant.password);
    const original = c.cookie!;
    const r1 = await c.post('/auth/refresh');
    expect(r1.status).toBe(200);
    expect(c.cookie).not.toBe(original);
    const rotated = c.cookie!;

    // immediate re-use of the old token = concurrent tabs -> rejected without killing the session
    c.cookie = original;
    expect((await c.post('/auth/refresh')).body.error.code).toBe('TOKEN_ROTATED');

    // re-use after the grace window = theft -> whole family revoked, the newest token dies too
    await ownerQuery(`update core.refresh_token set revoked_at = now() - interval '5 minutes' where revoked_at is not null and user_id = $1`, [tenant.userId]);
    c.cookie = original;
    expect((await c.post('/auth/refresh')).body.error.code).toBe('TOKEN_REUSED');
    c.cookie = rotated;
    expect((await c.post('/auth/refresh')).status).toBe(401);
  });

  it('locks the account after repeated failures', async () => {
    const victim = await createTenantAdmin('Victim12345');
    const c = new Client(api.baseUrl);
    for (let i = 0; i < 5; i++) await c.post('/auth/login', { email: victim.email, password: 'nope-nope1' });
    const locked = await c.post('/auth/login', { email: victim.email, password: 'Victim12345' });
    expect(locked.status).toBe(401);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('serves the OpenAPI document generated from the zod schemas', async () => {
    const res = await fetch(`${api.baseUrl}/openapi.json`);
    const doc = await res.json();
    expect(doc.paths['/api/v1/parties'].post.requestBody.content['application/json'].schema.properties.idType.enum).toContain('final_consumer');
  });
});
