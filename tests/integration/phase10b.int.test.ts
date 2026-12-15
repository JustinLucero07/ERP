import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DigestService, MailService, type MailMessage } from '@erp/core';
import { Client, ownerQuery, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

const TODAY = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const shift = (ym: string, n: number) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const PREV = shift(TODAY.slice(0, 7), -1);
const [YEAR, MONTH] = [Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7))];

describe('Fase 10b — semáforo tributario, alertas, flujo de caja, cobranza, resumen diario y RUC', () => {
  let x: Phase2Ctx;
  let clerk: Client;
  const mails: MailMessage[] = [];
  const ids: Record<string, string> = {};

  const issue = async (customerId: string, docDate: string, productId: string, qty: number, unitPrice: string) => {
    const inv = await x.admin.post('/sales/invoices', { customerId, branchId: x.branch1, warehouseId: x.wh1, docDate, paymentTermsDays: 0, lines: [{ productId, qty, unitPrice }] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const r = await x.admin.post(`/sales/invoices/${inv.body.id}/issue`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return inv.body.id as string;
  };

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Inteligente S.A.');
    const mail = x.api.app.get(MailService, { strict: false });
    mail.send = async (m: MailMessage) => { mails.push(m); return { messageId: null }; };
    ids.withEmail = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Cliente Puntual S.A.', roles: ['customer'], email: 'pagos@puntual.test' })).body.id;
    ids.noEmail = (await x.admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Cliente Sin Correo', roles: ['customer'] })).body.id;
    ids.supplier = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Proveedor Diez B', roles: ['supplier'] })).body.id;
    // two products: one normal, one that will be sold below cost and run out
    const mk = async (code: string, price: string, qty: number, cost: string) => {
      const p = await x.admin.post('/inventory/products', { code, name: code === 'BAJO' ? 'Producto bajo costo' : 'Producto normal', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: price });
      const adj = await x.admin.post('/inventory/adjustments', { docDate: `${PREV}-01`, warehouseId: x.wh1, reason: 'opening', lines: [{ productId: p.body.id, uomId: x.uom.UND, qty, unitCost: cost }] });
      await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
      return p.body.id as string;
    };
    ids.normal = await mk('NORM', '10', 100, '4');
    ids.cheap = await mk('BAJO', '5', 10, '6');
    // previous month: a sale (IVA 4.50) and a purchase without withholding (IVA 3.00)
    ids.prevInvoice = await issue(ids.noEmail, `${PREV}-01`, ids.normal, 3, '10');
    const pur = await x.admin.post('/purchasing/invoices', { supplierId: ids.supplier, branchId: x.branch1, supplierNumber: '001-001-000000777', docDate: `${PREV}-02`, lines: [{ description: 'Servicio de limpieza', qty: 1, unitPrice: '20', taxId: x.iva15 }] });
    expect(pur.status, JSON.stringify(pur.body)).toBe(201);
    expect((await x.admin.post(`/purchasing/invoices/${pur.body.id}/post`)).status).toBe(200);
    // today: 9 units of the cheap product below cost to the customer with e-mail (due today), one more to the one without
    ids.todayInvoice = await issue(ids.withEmail, TODAY, ids.cheap, 9, '5');
    ids.todayNoEmail = await issue(ids.noEmail, TODAY, ids.normal, 1, '10');

    const role = await x.admin.post('/roles', { code: 'aux10b', name: 'Auxiliar 10b', permissions: ['banking.account.read', 'sales.receivable.read'] });
    const u = await x.admin.post('/users', { email: `aux10b-${x.companyId.slice(-6)}@test.local`, fullName: 'Auxiliar Diez B', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.body.id, scopeType: 'company' });
    clerk = new Client(x.api.baseUrl);
    await clerk.login(u.body.email, 'Clave12345', x.companyId);
  }, 120_000);
  afterAll(async () => x?.api.close());

  it('tax calendar: IVA and withholdings of the closed month, due by the RUC, filed marks and alerts', async () => {
    const cal = (await x.admin.get(`/ec/tax-calendar?year=${YEAR}&month=${MONTH}`)).body;
    const f104 = cal.obligations.find((o: { code: string }) => o.code === '104');
    expect(f104).toMatchObject({ period: PREV, amount: '1.50', filed: null }); // 4.50 − 3.00
    expect(f104.due >= `${TODAY.slice(0, 7)}-01`).toBe(true);
    expect(f104.detail).toContain('IVA en ventas $4,50');
    expect(cal.obligations.find((o: { code: string }) => o.code === 'ats').period).toBe(shift(TODAY.slice(0, 7), -2));
    expect(cal.alerts.some((a: { title: string }) => /sin retención/.test(a.title))).toBe(false); // not required yet
    // an "obligado a llevar contabilidad" must withhold: the purchase shows up
    const mods = (await x.admin.get(`/companies/${x.companyId}/modules`)).body as Array<{ code: string; settings: Record<string, unknown> }>;
    await x.admin.put(`/companies/${x.companyId}/modules/loc-ec/settings`, { ...mods.find((m) => m.code === 'loc-ec')!.settings, obligadoContabilidad: true });
    const after = (await x.admin.get(`/ec/tax-calendar?year=${YEAR}&month=${MONTH}`)).body;
    expect(after.alerts.find((a: { title: string }) => /1 compra sin retención/.test(a.title)).body).toContain('001-001-000000777');
    // "ya la presenté": green light, and it no longer weighs on the cash forecast
    const filed = await x.admin.post('/ec/tax-calendar/filed', { code: '103', period: PREV, reference: 'CEP 123' });
    expect(filed.status, JSON.stringify(filed.body)).toBe(204);
    const marked = (await x.admin.get(`/ec/tax-calendar?year=${YEAR}&month=${MONTH}`)).body.obligations.find((o: { code: string }) => o.code === '103');
    expect(marked).toMatchObject({ light: 'ok', filed: { reference: 'CEP 123' } });
    expect((await x.admin.del(`/ec/tax-calendar/filed/103/${PREV}`)).status).toBe(204);
    expect((await clerk.get(`/ec/tax-calendar?year=${YEAR}&month=${MONTH}`)).status).toBe(403);
  });

  it('smart alerts: selling below cost and running out, by permission, dismissable per user', async () => {
    const list = (await x.admin.get('/insights')).body as Array<{ rule: string; key: string; title: string; severity: string }>;
    const below = list.find((i) => i.rule === 'sales.below_cost')!;
    expect(below).toMatchObject({ key: ids.cheap, severity: 'danger', title: 'Vende «Producto bajo costo» por debajo del costo' });
    const out = list.find((i) => i.rule === 'inventory.stock_days')!;
    expect(out).toMatchObject({ key: ids.cheap, severity: 'danger' }); // 1 unit left, 9 sold in 30 days → 3 days
    expect(out.title).toMatch(/Quedan 3 días de «Producto bajo costo»/);
    expect(((await clerk.get('/insights')).body as Array<{ rule: string }>).some((i) => i.rule === 'sales.below_cost')).toBe(false); // no sales.invoice.read
    expect((await x.admin.post('/insights/dismiss', { rule: 'sales.below_cost', key: ids.cheap })).status).toBe(204);
    expect(((await x.admin.get('/insights')).body as Array<{ rule: string }>).some((i) => i.rule === 'sales.below_cost')).toBe(false);
  });

  it('cash-flow forecast: collections, payments and taxes week by week, with what-if scenarios', async () => {
    const base = (await x.admin.get('/banking/cash-forecast?weeks=8')).body;
    expect(base.sources).toEqual(expect.arrayContaining(['Cobros a clientes', 'Pagos a proveedores', 'Impuestos']));
    expect(base.weeks).toHaveLength(8);
    const week1 = base.weeks[0];
    expect(week1.items.some((i: { label: string }) => /Cobro factura/.test(i.label))).toBe(true); // due today
    expect(week1.items.some((i: { label: string; amount: number }) => /Pago factura 001-001-000000777/.test(i.label) && i.amount === -23)).toBe(true); // overdue: owed now
    expect(base.overdueReceivables).toBeCloseTo(34.5, 2); // last month's sale, not counted unless asked
    const withOverdue = (await x.admin.get('/banking/cash-forecast?weeks=8&includeOverdue=true')).body;
    expect(withOverdue.weeks[0].inflows).toBeCloseTo(week1.inflows + 34.5, 2);
    // customers paying 14 days late: today's collections move two weeks later
    const late = (await x.admin.get('/banking/cash-forecast?weeks=8&delayDays=14')).body;
    expect(late.weeks[0].inflows).toBe(0);
    expect(late.weeks[2].inflows).toBeCloseTo(week1.inflows, 2);
    expect(late.weeks.at(-1).closing).toBeCloseTo(base.weeks.at(-1).closing, 2); // same money, later
    // a user without the payables permission sees a partial forecast, and is told so
    const partial = (await clerk.get('/banking/cash-forecast')).body;
    expect(partial.hidden).toEqual(expect.arrayContaining(['Pagos a proveedores', 'Impuestos']));
  });

  it('automatic collections: each step once per invoice, with the statement; no e-mail or excluded → skipped', async () => {
    const policy = (await x.admin.get('/sales/dunning/policy')).body;
    expect(policy).toMatchObject({ enabled: false, version: 0 });
    expect(policy.steps.map((s: { days: number }) => s.days)).toEqual([-3, 0, 7, 15]);
    expect((await x.admin.put('/sales/dunning/policy', { ...policy, enabled: true, steps: [...policy.steps, { days: 0, subject: 'dup', message: 'mensaje duplicado' }] })).status).toBe(400);
    expect((await x.admin.put('/sales/dunning/policy', { enabled: true, steps: policy.steps, excludedPartyIds: [] })).body).toMatchObject({ enabled: true, version: 1 });
    const before = mails.length;
    const run = (await x.admin.post('/sales/dunning/run')).body;
    expect(run.sent).toBe(1);
    expect(run.skipped).toBeGreaterThanOrEqual(1); // the customer without e-mail
    const m = mails.slice(before).find((x) => x.to === 'pagos@puntual.test')!;
    expect(m.subject).toMatch(/^Su factura 001-001-\d{9} vence hoy$/);
    expect(String(m.html)).toContain('Total pendiente');
    expect((await x.admin.post('/sales/dunning/run')).body).toEqual({ sent: 0, skipped: 0, failed: 0 }); // never twice
    const log = (await x.admin.get('/sales/dunning/log')).body as Array<{ status: string; message: string | null }>;
    expect(log.some((l) => l.status === 'skipped' && l.message === 'El cliente no tiene correo')).toBe(true);
    expect((await clerk.post('/sales/dunning/run')).status).toBe(403);
  });

  it('daily summary: the user\'s own indicators and alerts at the chosen hour, once a day', async () => {
    expect((await x.admin.put('/me/preferences/digest', { value: { enabled: true, hour: 0 } })).status).toBe(204);
    const digest = x.api.app.get(DigestService, { strict: false });
    const before = mails.length;
    expect(await digest.sendDue()).toBeGreaterThanOrEqual(1);
    const m = mails.slice(before).find((x) => x.to === x.to && /^Resumen de/.test(x.subject))!;
    expect(m.to).toBe(x.adminEmail);
    expect(String(m.html)).toContain('Ventas del mes');
    expect(String(m.html)).toContain('Quedan 3 días'); // alerts travel in the summary
    const again = mails.length;
    await digest.sendDue();
    expect(mails.slice(again).filter((x) => x.to === m.to && /^Resumen de/.test(x.subject))).toHaveLength(0); // once a day
    expect((await x.admin.post('/me/digest/test')).body).toEqual({ to: x.adminEmail });
  });

  it('RUC lookup for the setup wizard: check digit, SRI data mapped and a suggested business type', async () => {
    let server: Server | undefined;
    const [orig] = await ownerQuery<{ value: string }>("select value::text as value from core.parameter where namespace = 'ec.ruc' and key = 'lookup_url' and company_id is null");
    try {
      server = createServer((req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify([{ razonSocial: 'ÓPTICA DEMO VISIÓN S.A.', nombreComercial: 'ÓPTICA VISIÓN', actividadEconomicaPrincipal: 'VENTA AL POR MENOR DE ARTÍCULOS DE ÓPTICA', obligadoLlevarContabilidad: 'SI', estadoContribuyenteRuc: 'ACTIVO', ruc: req.url }]));
      });
      await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
      const port = (server.address() as { port: number }).port;
      await ownerQuery("update core.parameter set value = $1::jsonb where namespace = 'ec.ruc' and key = 'lookup_url' and company_id is null", [JSON.stringify(`http://127.0.0.1:${port}/ruc/{ruc}`)]);
      const r = (await x.admin.get(`/ec/ruc/${VALID.rucOptics}`)).body;
      expect(r).toMatchObject({ valid: true, kind: 'organization', found: true, source: 'sri', legalName: 'ÓPTICA DEMO VISIÓN S.A.', tradeName: 'ÓPTICA VISIÓN', obligadoContabilidad: true, suggestedProfile: 'optics' });
      expect((await x.admin.get('/ec/ruc/17900116740')).body).toMatchObject({ valid: false, found: false, reason: 'El RUC debe tener 13 dígitos' });
      expect((await clerk.get(`/ec/ruc/${VALID.rucOptics}`)).status).toBe(403);
    } finally {
      await ownerQuery("update core.parameter set value = $1::jsonb where namespace = 'ec.ruc' and key = 'lookup_url' and company_id is null", [orig!.value]);
      await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    }
  });
});
