import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Line { accountCode: string; debit: string; credit: string }
const net = (lines: Line[]) => {
  const m: Record<string, number> = {};
  for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100;
  for (const k of Object.keys(m)) if (m[k] === 0) delete m[k];
  return m;
};

describe('Fase 6b — distribución: POS con turnos de caja, rutas con autoventa y comisiones', () => {
  let x: Phase2Ctx;
  let cashier: Client;
  let seller: Client;
  let supervisor: Client;
  const ids: Record<string, string> = {};
  const netOf = async (sourceId: string) => {
    const list = (await x.admin.get(`/accounting/entries?sourceId=${sourceId}`)).body as Array<{ id: string }>;
    const full = await Promise.all(list.map(async (e) => (await x.admin.get(`/accounting/entries/${e.id}`)).body as { lines: Line[] }));
    return net(full.flatMap((e) => e.lines));
  };
  const userWithRole = async (name: string, roleCode: string) => {
    const role = (await x.admin.get('/roles')).body.find((r: { code: string }) => r.code === roleCode);
    const u = await x.admin.post('/users', { email: `${name}-${x.companyId.slice(-8)}@test.local`, fullName: name, password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.id, scopeType: 'company' });
    const c = new Client(x.api.baseUrl);
    await c.login(u.body.email, 'Clave12345', x.companyId);
    return { client: c, userId: u.body.id as string };
  };

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Distribuidora Costa S.A.');
    const acc = Object.fromEntries(((await x.admin.get('/accounting/accounts')).body as Array<{ code: string; id: string }>).map((a) => [a.code, a.id]));
    ids.box = (await x.admin.post('/banking/accounts', { kind: 'cash', code: 'CAJA-POS', name: 'Caja POS', glAccountId: acc['1.01.01.01'] })).body.id;
    ids.bank = (await x.admin.post('/banking/accounts', { kind: 'bank', code: 'PICH', name: 'Banco Pichincha', glAccountId: acc['1.01.01.03'] })).body.id;
    ids.van = (await x.admin.post('/banking/accounts', { kind: 'cash', code: 'CAJA-RUTA', name: 'Caja vendedor ruta', glAccountId: acc['1.01.01.01'] })).body.id;
    ids.premium = (await x.admin.post('/inventory/categories', { code: 'PREM', name: 'Línea premium' })).body.id;
    ids.soap = (await x.admin.post('/inventory/products', { code: 'JAB', name: 'Jabón líquido 1 L', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '10', barcode: '7861000000017' })).body.id;
    ids.perfume = (await x.admin.post('/inventory/products', { code: 'PER', name: 'Ambientador premium', type: 'stockable', categoryId: ids.premium, baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '20' })).body.id;
    for (const wh of [x.wh1, x.wh2]) {
      const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-11-01', warehouseId: wh, reason: 'opening', lines: [
        { productId: ids.soap, uomId: x.uom.UND, qty: 100, unitCost: '4' }, { productId: ids.perfume, uomId: x.uom.UND, qty: 50, unitCost: '9' }] });
      await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
    }
    ids.fc = (await x.admin.post('/parties', { kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] })).body.id;
    ids.shop = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Tienda Don Pepe', roles: ['customer'] })).body.id;
    cashier = (await userWithRole('cajera', 'pos_cashier')).client;
    const s = await userWithRole('vendedor', 'route_seller');
    seller = s.client;
    ids.sellerUser = s.userId;
    supervisor = (await userWithRole('supervisor', 'sales_supervisor')).client;
  }, 90_000);
  afterAll(async () => x?.api.close());

  // Route visits use a fixed past date (2026-12-07) and the POS sells with today's date: the route runs first so the
  // invoices of the shared emission point keep their dates in order on any day the suite runs.
  it('plans the seller day and records visits: van sale with payment, no sale needs a reason', async () => {
    const plan = await x.admin.post('/distribution/commission-plans', { code: 'STD', name: 'Comisión estándar', basis: 'invoiced', defaultRate: '3', rules: [{ categoryId: ids.premium, rate: '5' }] });
    const sl = await x.admin.post('/distribution/sellers', { party: { idType: 'national_id', idNumber: VALID.cedula, legalName: 'Andrés Mora' }, userId: ids.sellerUser, code: 'V01',
      commissionPlanId: plan.body.id, warehouseId: x.wh2, cashAccountId: ids.van });
    expect(sl.status).toBe(201);
    ids.seller = sl.body.id;
    const r = await x.admin.post('/distribution/routes', { code: 'R-NORTE', name: 'Ruta norte', sellerId: ids.seller, weekdays: [1, 4], customers: [{ customerId: ids.shop }] });
    expect(r.status).toBe(201);
    ids.route = r.body.id;
    // Monday 2026-12-07 is a route day; Tuesday is not
    expect((await seller.get('/distribution/mobile/day-plan?date=2026-12-08')).body.routes).toEqual([]);
    const plan7 = (await seller.get('/distribution/mobile/day-plan?date=2026-12-07')).body;
    expect(plan7.routes[0].stops).toEqual([expect.objectContaining({ name: 'Tienda Don Pepe', visit: null, balance: '0.00' })]);
    expect((await seller.post('/distribution/visits', { routeId: ids.route, customerId: ids.shop, date: '2026-12-07', status: 'no_sale' })).body.error.code).toBe('VALIDATION');
    // 10 × 10 + 5 × 20 = 200 + 15 % = 230 ; pays 100 in cash
    const v = await seller.post('/distribution/visits', { routeId: ids.route, customerId: ids.shop, date: '2026-12-07', status: 'sold',
      lines: [{ productId: ids.soap, qty: '10' }, { productId: ids.perfume, qty: '5' }], payment: { method: 'cash', amount: '100' }, latitude: '-0.180653', longitude: '-78.467834' });
    expect(v.status).toBe(201);
    expect(v.body).toMatchObject({ status: 'sold', amount: '230.000000', collected: '100.000000' });
    ids.routeInvoice = v.body.invoiceId;
    expect(Number((await x.admin.get(`/inventory/stock?productId=${ids.soap}&warehouseId=${x.wh2}`)).body[0].qty)).toBe(90);  // from the van
    expect((await seller.post('/distribution/visits', { routeId: ids.route, customerId: ids.shop, date: '2026-12-07', status: 'no_sale', noSaleReason: 'Cerrado' })).body.error.code)
      .toBe('ALREADY_VISITED');
    expect((await seller.get('/distribution/mobile/day-plan?date=2026-12-07')).body.routes[0].stops[0]).toMatchObject({ balance: '130.00', visit: expect.objectContaining({ status: 'sold' }) });
  });

  it('runs a cash session: mixed payments with change, nothing issued when payment is short, cash-up with shortage', async () => {
    const t = await x.admin.post('/distribution/pos/terminals', { code: 'POS1', name: 'Caja 1', branchId: x.branch1, warehouseId: x.wh1, cashAccountId: ids.box, cardAccountId: ids.bank,
      defaultCustomerId: ids.fc });
    expect(t.status).toBe(201);
    ids.terminal = t.body.id;
    const s = await cashier.post('/distribution/pos/sessions/open', { terminalId: ids.terminal, openingAmount: '50' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    ids.session = s.body.id;
    expect((await supervisor.post('/distribution/pos/sessions/open', { terminalId: ids.terminal, openingAmount: '0' })).body.error.code).toBe('SESSION_OPEN');

    // 2 × 10 + 15 % VAT = 23.00 ; card 10 + cash 20 → change 7.00
    const sale = await cashier.post('/distribution/pos/sales', { sessionId: ids.session, lines: [{ productId: ids.soap, qty: '2' }],
      payments: [{ method: 'card', amount: '10', reference: 'VOUCHER-881' }, { method: 'cash', amount: '20' }] });
    expect(sale.status).toBe(201);
    expect(sale.body).toMatchObject({ total: '23.000000', change: '7.00' });
    expect((await x.admin.get(`/sales/invoices/${sale.body.invoiceId}`)).body).toMatchObject({ status: 'posted', paymentStatus: 'paid', customerId: ids.fc });
    const invoicesBefore = (await x.admin.get('/sales/invoices')).body.items?.length ?? (await x.admin.get('/sales/invoices')).body.length;
    const short = await cashier.post('/distribution/pos/sales', { sessionId: ids.session, lines: [{ productId: ids.perfume, qty: '1' }], payments: [{ method: 'cash', amount: '20' }] });
    expect(short.body.error.message).toBe('Faltan 3.00 por pagar');
    const invoicesAfter = (await x.admin.get('/sales/invoices')).body.items?.length ?? (await x.admin.get('/sales/invoices')).body.length;
    expect(invoicesAfter).toBe(invoicesBefore);   // the whole sale rolled back
    const cur = (await cashier.get('/distribution/pos/sessions/current')).body;
    expect(cur.live).toMatchObject({ sales: 1, total: '23.00', byMethod: { card: '10.00', cash: '13.00' } });
    // drawer: 50 + 13 = 63 expected, 60 counted
    const closed = await cashier.post(`/distribution/pos/sessions/${ids.session}/close`, { countedAmount: '60', notes: 'Faltante por revisar' });
    expect(closed.body).toMatchObject({ status: 'closed', expectedCash: '63.000000', difference: '-3.000000' });
    expect((await cashier.post('/distribution/pos/sales', { sessionId: ids.session, lines: [{ productId: ids.soap, qty: '1' }], payments: [{ method: 'cash', amount: '20' }] })).body.error.code)
      .toBe('SESSION_CLOSED');
  });

  it('settles commissions by plan and category; another user approves; the entry is reversed when voided', async () => {
    const run = await x.admin.post('/distribution/commissions/calculate', { from: '2026-12-01', to: '2026-12-31' });
    expect(run.status).toBe(201);
    // route sale: 100 × 3 % + 100 × 5 % (premium) = 8.00 ; the POS sale has no seller
    expect(run.body.lines).toEqual([expect.objectContaining({ sellerName: 'Andrés Mora', baseAmount: '200.000000', commission: '8.000000' })]);
    expect((await x.admin.post(`/distribution/commissions/runs/${run.body.id}/approve`)).body.error.code).toBe('SAME_USER');
    const ok = await supervisor.post(`/distribution/commissions/runs/${run.body.id}/approve`);
    expect(ok.body.status).toBe('approved');
    expect(await netOf(run.body.id)).toEqual({ '5.2.01.05': 8, '2.01.07.13': -8 });
    expect((await x.admin.post('/distribution/commissions/calculate', { from: '2026-12-15', to: '2027-01-15' })).body.error.code).toBe('PERIOD_SETTLED');
    expect((await supervisor.post(`/distribution/commissions/runs/${run.body.id}/void`, { reason: 'Error en el plan' })).body.status).toBe('voided');
    expect(await netOf(run.body.id)).toEqual({});
    const rep = (await supervisor.get('/distribution/reports/sellers?from=2026-12-01&to=2026-12-31')).body;
    expect(rep).toEqual([expect.objectContaining({ name: 'Andrés Mora', invoices: 1, sold: '200.00', collectedOnRoute: '100.00', visits: 1, effectiveness: 100 })]);
  });
});
