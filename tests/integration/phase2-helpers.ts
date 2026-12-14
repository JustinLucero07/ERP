import { Client, createTenantAdmin, startApi, type TestApi } from './helpers.js';

export interface Phase2Ctx {
  api: TestApi;
  admin: Client;
  companyId: string;
  uom: Record<string, string>;
  iva15: string;
  iva0: string;
  wh1: string;
  wh2: string;
  branch1: string;
  adminEmail: string;
  adminPassword: string;
}

/** Company with plan "complete": inventory and purchasing enabled and seeded by their own setup subscribers. */
export async function phase2Company(taxId: string, name: string, overrides: Record<string, string | undefined> = {}): Promise<Phase2Ctx> {
  const api = await startApi(undefined, overrides);
  const t = await createTenantAdmin();
  const admin = new Client(api.baseUrl);
  await admin.login(t.email, t.password);
  const c = await admin.post('/companies', { legalName: name, taxId, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD', planCode: 'complete' });
  if (c.status !== 201) throw new Error(JSON.stringify(c.body));
  await admin.switchCompany(c.body.id);
  const uoms = (await admin.get('/inventory/uoms')).body as Array<{ id: string; code: string }>;
  const taxes = (await admin.get('/taxes')).body as Array<{ id: string; code: string }>;
  const wh = (await admin.get('/warehouses')).body as Array<{ id: string; branchId: string }>;
  const wh2 = await admin.post('/warehouses', { branchId: wh[0]!.branchId, code: 'BOD-02', name: 'Bodega 2' });
  return {
    api, admin, companyId: c.body.id, adminEmail: t.email, adminPassword: t.password, uom: Object.fromEntries(uoms.map((u) => [u.code, u.id])),
    iva15: taxes.find((x) => x.code === 'IVA15')!.id, iva0: taxes.find((x) => x.code === 'IVA0')!.id,
    wh1: wh[0]!.id, wh2: wh2.body.id, branch1: wh[0]!.branchId,
  };
}
