import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { Client, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Line { accountCode: string; debit: string; credit: string }
const net = (lines: Line[]) => {
  const m: Record<string, number> = {};
  for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100;
  for (const k of Object.keys(m)) if (m[k] === 0) delete m[k];
  return m;
};
// 1×1 transparent PNG: a stand-in for the customer's drawn signature
const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('Fase 6 — servicios en campo: contratos, calendario sin cruces, órdenes de trabajo, facturación recurrente', () => {
  let x: Phase2Ctx;
  let tech: Client;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Fumigaciones S.A.');
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Bodegas del Norte', roles: ['customer'] })).body.id;
    ids.service = (await x.admin.post('/inventory/products', { code: 'FUMI', name: 'Fumigación integral', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15 })).body.id;
    ids.insecticide = (await x.admin.post('/inventory/products', { code: 'INS', name: 'Insecticida concentrado', type: 'stockable', baseUomId: x.uom.UND })).body.id;
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-03-01', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: ids.insecticide, uomId: x.uom.UND, qty: 20, unitCost: '8' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);

    // a technician with a login for the mobile app
    const role = (await x.admin.get('/roles')).body.find((r: { code: string }) => r.code === 'field_technician');
    const u = await x.admin.post('/users', { email: `tecnico-${x.companyId.slice(-8)}@test.local`, fullName: 'Pedro Técnico', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.id, scopeType: 'company' });
    tech = new Client(x.api.baseUrl);
    await tech.login(u.body.email, 'Clave12345', x.companyId);
    ids.t1 = (await x.admin.post('/field-services/technicians', { party: { idType: 'national_id', idNumber: VALID.cedula, legalName: 'Pedro Técnico' }, code: 'T1', userId: u.body.id, hourlyCost: '5' })).body.id;
    ids.t2 = (await x.admin.post('/field-services/technicians', { party: { idType: 'national_id', idNumber: VALID.cedula2, legalName: 'Juan Ayudante' }, code: 'T2', hourlyCost: '4' })).body.id;
    ids.crew = (await x.admin.post('/field-services/crews', { code: 'C1', name: 'Cuadrilla norte', technicianIds: [ids.t1, ids.t2] })).body.id;
    ids.checklist = (await x.admin.post('/field-services/checklists', { code: 'FUM', name: 'Fumigación', items: [
      { key: 'ins', label: 'Inspección de áreas', required: true }, { key: 'apl', label: 'Aplicación del producto', required: true }, { key: 'rec', label: 'Recomendaciones al cliente', required: false }] })).body.id;
  }, 60_000);
  afterAll(async () => x?.api.close());

  it('creates a contract and schedules its visits at the preferred local time, assigned to the crew', async () => {
    const c = await x.admin.post('/field-services/contracts', { customerId: ids.customer, siteName: 'Bodega Norte', siteAddress: 'Av. Galo Plaza 123', serviceProductId: ids.service,
      frequencyUnit: 'week', frequencyEvery: 2, visitMinutes: 90, preferredTime: '09:00', startDate: '2026-03-02', amount: '120', billingEveryMonths: 1, nextBillingDate: '2026-03-01',
      defaultCrewId: ids.crew, checklistTemplateId: ids.checklist, warehouseId: x.wh1, areas: [{ name: 'Bodega 1', size: '800', unit: 'm2' }, { name: 'Oficinas', size: '120', unit: 'm2' }] });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ number: 'CTR-00001', status: 'draft', areas: [expect.objectContaining({ name: 'Bodega 1' }), expect.objectContaining({ name: 'Oficinas' })] });
    ids.contract = c.body.id;
    expect((await x.admin.post(`/field-services/contracts/${ids.contract}/schedule`, { until: '2026-03-31' })).body.error.code).toBe('CONTRACT_NOT_ACTIVE');
    await x.admin.post(`/field-services/contracts/${ids.contract}/status`, { status: 'active' });
    const s = await x.admin.post(`/field-services/contracts/${ids.contract}/schedule`, { until: '2026-03-31' });
    expect(s.body).toEqual({ created: 3, unassigned: [] });
    const wos = (await x.admin.get('/field-services/work-orders?from=2026-03-01&to=2026-03-31')).body;
    // 09:00 in Guayaquil (UTC−5) is 14:00 UTC
    expect(wos.map((w: { scheduledStart: string }) => new Date(w.scheduledStart).toISOString())).toEqual(['2026-03-02T14:00:00.000Z', '2026-03-16T14:00:00.000Z', '2026-03-30T14:00:00.000Z']);
    expect(wos[0].technicianIds.sort()).toEqual([ids.t1, ids.t2].sort());
    expect(wos[0].checklist).toHaveLength(3);
    ids.wo1 = wos[0].id;
    // scheduling again does not duplicate visits
    expect((await x.admin.post(`/field-services/contracts/${ids.contract}/schedule`, { until: '2026-03-31' })).body.created).toBe(0);
  });

  it('never double-books a technician', async () => {
    const clash = await x.admin.post('/field-services/work-orders', { customerId: ids.customer, description: 'Inspección extra', scheduledStart: '2026-03-16T09:30:00-05:00',
      scheduledEnd: '2026-03-16T10:00:00-05:00', technicianIds: [ids.t1] });
    expect(clash.body.error).toMatchObject({ code: 'SCHEDULE_CONFLICT' });
    expect(clash.body.error.message).toContain('Pedro Técnico');
    // right when the visit ends (10:30) is free
    const ok = await x.admin.post('/field-services/work-orders', { customerId: ids.customer, description: 'Inspección extra', scheduledStart: '2026-03-16T10:30:00-05:00',
      scheduledEnd: '2026-03-16T11:00:00-05:00', technicianIds: [ids.t1] });
    expect(ok.status).toBe(201);
    expect((await x.admin.post(`/field-services/work-orders/${ok.body.id}/assign`, { scheduledStart: '2026-03-16T10:00:00-05:00', scheduledEnd: '2026-03-16T11:00:00-05:00', technicianIds: [ids.t1] })).body.error.code)
      .toBe('SCHEDULE_CONFLICT');
    await x.admin.post(`/field-services/work-orders/${ok.body.id}/cancel`, { reason: 'No requerida' });
  });

  it('the technician completes the visit from the mobile API: checklist, supplies, hours and signature', async () => {
    const mine = (await tech.get('/field-services/mobile/my-orders?date=2026-03-02')).body;
    expect(mine.map((w: { id: string }) => w.id)).toEqual([ids.wo1]);
    expect((await tech.post(`/field-services/work-orders/${ids.wo1}/start`)).body.status).toBe('in_progress');
    const incomplete = await tech.post(`/field-services/work-orders/${ids.wo1}/complete`, { laborHours: '1.5', checklist: [{ key: 'ins', done: true }], signature: { name: 'Ana Cliente', image: SIGNATURE } });
    expect(incomplete.body.error).toMatchObject({ code: 'CHECKLIST_INCOMPLETE' });
    expect(incomplete.body.error.message).toContain('Aplicación del producto');
    expect((await tech.post(`/field-services/work-orders/${ids.wo1}/complete`, { laborHours: '1', checklist: [{ key: 'ins', done: true }, { key: 'apl', done: true }],
      signature: { name: 'Ana', image: 'data:text/html;base64,PHNjcmlwdD4=' } })).body.error.code).toBe('VALIDATION'); // not an image
    const done = await tech.post(`/field-services/work-orders/${ids.wo1}/complete`, {
      laborHours: '1.5', observations: 'Presencia leve de roedores en bodega 1', checklist: [{ key: 'ins', done: true }, { key: 'apl', done: true }, { key: 'rec', done: false }],
      supplies: [{ productId: ids.insecticide, qty: '2' }], signature: { name: 'Ana Cliente', idNumber: '1715223481', image: SIGNATURE } });
    expect(done.status).toBe(200);
    // supplies 2 × 8 = 16 ; labor 1.5 h × (5 + 4) = 13.50
    expect(done.body).toMatchObject({ status: 'completed', suppliesCost: '16.000000', laborCost: '13.500000', signedByName: 'Ana Cliente' });
    expect(done.body.supplies).toEqual([expect.objectContaining({ productName: 'Insecticida concentrado', qty: '2.000000', cost: '16.000000' })]);
    expect(Number((await x.admin.get(`/inventory/stock?productId=${ids.insecticide}`)).body[0].qty)).toBe(18);
    const entries = (await x.admin.get(`/accounting/entries?sourceId=${ids.wo1}`)).body as Array<{ id: string }>;
    const lines = (await x.admin.get(`/accounting/entries/${entries[0]!.id}`)).body.lines as Line[];
    expect(net(lines)).toEqual({ '5.1.06': 16, '1.01.03.06': -16 });
    // photos: generic attachments on the work order
    const photo = await tech.raw('POST', `/records/field_services.work_order/${ids.wo1}/attachments?filename=antes.png&mime=image/png`, Buffer.from(SIGNATURE.split(',')[1]!, 'base64'));
    expect(photo.status).toBe(201);
  });

  it('issues the service certificate (PDF) of a completed visit, with an editable template', async () => {
    expect((await x.admin.get(`/field-services/work-orders/${ids.wo1}`)).body.technicianNames).toContain('Pedro Técnico');
    if (!inject('gotenbergUrl')) return;
    const pdf = await x.admin.raw('GET', `/field-services/work-orders/${ids.wo1}/certificate`);
    expect(pdf.status).toBe(200);
    expect(pdf.bytes.subarray(0, 4).toString()).toBe('%PDF');
    const tpl = (await x.admin.get('/templates?entity=field_services.work_order')).body as Array<{ code: string }>;
    expect(tpl.map((t) => t.code)).toContain('CERTIFICADO');
  });

  it('bills the contract every month, once per period, through sales', async () => {
    const first = await x.admin.post('/field-services/billing/run', { date: '2026-03-31' });
    expect(first.body).toEqual([expect.objectContaining({ number: 'CTR-00001', periodStart: '2026-03-01', periodEnd: '2026-03-31', total: '138.000000' })]);
    const inv = (await x.admin.get(`/sales/invoices/${first.body[0].invoiceId}`)).body;
    expect(inv).toMatchObject({ status: 'posted', customerId: ids.customer, subtotal: '120.000000' });
    expect((await x.admin.post('/field-services/billing/run', { date: '2026-03-31' })).body).toEqual([]); // idempotent
    const next = await x.admin.post('/field-services/billing/run', { date: '2026-05-02' });
    expect(next.body.map((b: { periodStart: string }) => b.periodStart)).toEqual(['2026-04-01', '2026-05-01']);
    expect((await x.admin.get(`/field-services/contracts/${ids.contract}`)).body).toMatchObject({ nextBillingDate: '2026-06-01', billing: expect.any(Array) });
  });

  it('reports profitability by customer', async () => {
    const r = (await x.admin.get('/field-services/reports/profitability?from=2026-03-01&to=2026-05-31')).body;
    expect(r.rows).toEqual([expect.objectContaining({ customerName: 'Bodegas del Norte', visits: 1, hours: '1.50', revenue: '360.00', supplies: '16.00', labor: '13.50', margin: '330.50' })]);
  });
});
