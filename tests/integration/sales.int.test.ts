import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { installedModules } from '../../apps/api/src/installed-modules.js';
import { startWorker, type RunningWorker } from '../../apps/worker/src/worker.js';
import { selfSignedP12, SriSimulator } from '../../localization/ec/src/index.js';
import { mod11CheckDigit } from '../../localization/ec/src/sri/access-key.js';
import { Client, ownerQuery, testConfig, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

/** The simulator checks the XAdES signature with an independent implementation (xml-crypto). */
function verifySignature(xml: string): boolean {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const sig = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
  const cert = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'X509Certificate')[0]?.textContent;
  if (!sig || !cert) return false;
  const v = new SignedXml({ publicCert: `-----BEGIN CERTIFICATE-----\n${cert}\n-----END CERTIFICATE-----` });
  v.loadSignature(sig as never);
  try { return v.checkSignature(xml); } catch { return false; }
}

interface Edoc { id: string; status: string; docType: string; number: string; accessKey: string; authorizationNumber: string | null; emailedTo: string | null; messages?: Array<{ message: string; stage: string }> }

describe('Fase 3 — ventas + facturación electrónica SRI (simulador local)', () => {
  const sim = new SriSimulator(verifySignature);
  let x: Phase2Ctx;
  let worker: RunningWorker;
  let rep: Client;
  const ids: Record<string, string> = {};

  const stock = async (productId: string) =>
    Number(((await x.admin.get(`/inventory/stock?productId=${productId}`)).body as Array<{ warehouseId: string; qty: string }>).find((s) => s.warehouseId === x.wh1)?.qty ?? 0);
  const edocFor = async (sourceId: string): Promise<Edoc | undefined> => (await x.admin.get(`/ec/documents?sourceId=${sourceId}`)).body[0];
  async function waitFor(sourceId: string, status: string, ms = 20_000): Promise<Edoc> {
    const until = Date.now() + ms;
    for (;;) {
      const d = await edocFor(sourceId);
      if (d?.status === status) return (await x.admin.get(`/ec/documents/${d.id}`)).body;
      if (Date.now() > until) throw new Error(`timeout esperando ${status}: ${JSON.stringify(d)}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  const invoiceBody = (customerId: string, lines: unknown[], extra: Record<string, unknown> = {}) =>
    ({ customerId, branchId: x.branch1, warehouseId: x.wh1, docDate: '2026-03-02', lines, ...extra });

  beforeAll(async () => {
    await sim.start();
    x = await phase2Company(VALID.rucFactory, 'Ventas Electrónicas S.A.', { SRI_BASE_URL: sim.url });
    worker = await startWorker(testConfig({ SRI_BASE_URL: sim.url }), installedModules, { relayIntervalMs: 50 });

    const cust = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Distribuidora Cliente Cía. Ltda.', roles: ['customer'], email: 'compras@cliente.test' });
    const fc = await x.admin.post('/parties', { kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] });
    const sup = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Transportes Proveedor S.A.', roles: ['supplier'], email: 'fact@prov.test' });
    ids.customer = cust.body.id; ids.finalConsumer = fc.body.id; ids.supplier = sup.body.id;
    const p = await x.admin.post('/inventory/products', { code: 'DET-1L', name: 'Detergente líquido 1 L', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '2.50' });
    const svc = await x.admin.post('/inventory/products', { code: 'SRV-INST', name: 'Servicio de instalación', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '100' });
    ids.product = p.body.id; ids.service = svc.body.id;
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-03-01', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 100, unitCost: '1.20' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);

    // sales rep without credit override
    const role = (await x.admin.get('/roles')).body.find((r: { code: string }) => r.code === 'sales_rep');
    const u = await x.admin.post('/users', { email: `vend-${x.companyId.slice(-8)}@test.local`, fullName: 'Vendedor', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.id, scopeType: 'company' });
    rep = new Client(x.api.baseUrl);
    await rep.login(u.body.email, 'Clave12345', x.companyId);
  }, 60_000);
  afterAll(async () => { await worker?.stop(); await x?.api.close(); await sim.stop(); });

  it('stores the signing certificate encrypted and never returns it', async () => {
    expect((await x.admin.put('/ec/certificate', { p12Base64: selfSignedP12('clave').toString('base64'), password: 'mala' })).body.error.code).toBe('CERT_INVALID');
    const up = await x.admin.put('/ec/certificate', { p12Base64: selfSignedP12('clave-segura', { cn: 'VENTAS ELECTRONICAS SA' }).toString('base64'), password: 'clave-segura' });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ subject: expect.stringContaining('VENTAS ELECTRONICAS SA'), expired: false });
    expect(JSON.stringify(up.body)).not.toContain('clave-segura');
    const [row] = await ownerQuery<{ p12_sealed: string; password_sealed: string }>('select p12_sealed, password_sealed from loc_ec.certificate where company_id = $1', [x.companyId]);
    expect(row!.password_sealed).not.toContain('clave');
    expect(Buffer.from(row!.p12_sealed, 'base64').length).toBeGreaterThan(1000);
  });

  it('resolves prices: customer price list with quantity breaks → default list → product price', async () => {
    const pl = await x.admin.post('/sales/price-lists', { code: 'MAYORISTA', name: 'Mayoristas', items: [
      { productId: ids.product, uomId: x.uom.UND, minQty: 1, price: '2.30' }, { productId: ids.product, uomId: x.uom.UND, minQty: 20, price: '2.10' }] });
    expect(pl.status).toBe(201);
    await x.admin.put(`/sales/customers/${ids.customer}`, { paymentTermsDays: 30, creditLimit: '400', priceListId: pl.body.id });
    const price = async (qty: number, customerId?: string) =>
      (await x.admin.get(`/sales/prices?productId=${ids.product}&uomId=${x.uom.UND}&qty=${qty}${customerId ? `&customerId=${customerId}` : ''}`)).body.price;
    expect(Number(await price(5, ids.customer))).toBe(2.3);
    expect(Number(await price(25, ids.customer))).toBe(2.1);
    expect(Number(await price(5))).toBe(2.5);
  });

  it('quotation → order → partial delivery moves stock at cost', async () => {
    const q = await x.admin.post('/sales/orders', { docKind: 'quotation', customerId: ids.customer, warehouseId: x.wh1, docDate: '2026-03-01', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 40 }] });
    expect(q.status).toBe(201);
    expect(q.body).toMatchObject({ number: expect.stringMatching(/^COT-/), status: 'draft', subtotal: '84.000000', taxTotal: '12.600000', total: '96.600000', paymentTermsDays: 30 });
    for (const action of ['send', 'accept']) expect((await x.admin.post(`/sales/orders/${q.body.id}/quotation-action`, { action })).status).toBe(200);
    const conv = await x.admin.post(`/sales/orders/${q.body.id}/quotation-action`, { action: 'convert' });
    expect(conv.body).toMatchObject({ docKind: 'order', status: 'draft', number: expect.stringMatching(/^PED-/) });
    ids.order = conv.body.id;
    expect((await x.admin.post(`/sales/orders/${ids.order}/confirm`)).body.status).toBe('confirmed');

    const order = (await x.admin.get(`/sales/orders/${ids.order}`)).body;
    const d = await x.admin.post('/sales/deliveries', { orderId: ids.order, docDate: '2026-03-02', lines: [{ orderLineId: order.lines[0].id, qty: 30 }] });
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ status: 'posted', number: expect.stringMatching(/^DES-/) });
    expect(Number(d.body.lines[0].costAmount)).toBeCloseTo(36, 6); // 30 × 1.20
    expect(await stock(ids.product)).toBe(70);
    expect((await x.admin.get(`/sales/orders/${ids.order}`)).body.status).toBe('partially_delivered');
  });

  it('issues the invoice in one operation and the worker gets it authorized by the SRI', async () => {
    const draft = await x.admin.post('/sales/invoices/from-order', { orderId: ids.order, docDate: '2026-03-02' });
    expect(draft.body).toMatchObject({ status: 'draft', total: '72.450000' }); // 30 × 2.10 = 63 + 15 %
    const inv = await x.admin.post(`/sales/invoices/${draft.body.id}/issue`);
    expect(inv.status).toBe(200);
    expect(inv.body).toMatchObject({ status: 'posted', number: '001-001-000000001', balance: '72.450000', paymentMethod: 'credit', dueDate: '2026-04-01' });
    expect(Number(inv.body.costTotal)).toBeCloseTo(36, 6);
    expect(await stock(ids.product)).toBe(70); // already delivered: no second stock movement
    ids.invoice = inv.body.id;

    let doc = await waitFor(ids.invoice, 'authorized');
    for (let i = 0; i < 50 && !doc.emailedTo; i++) { await new Promise((r) => setTimeout(r, 100)); doc = (await x.admin.get(`/ec/documents/${doc.id}`)).body; }
    expect(doc).toMatchObject({ docType: '01', number: '001-001-000000001', authorizationNumber: doc.accessKey, emailedTo: 'compras@cliente.test' });
    expect(doc.accessKey).toMatch(/^020320260117927183090011001001000000001\d{8}1\d$/);
    expect(mod11CheckDigit(doc.accessKey.slice(0, 48))).toBe(Number(doc.accessKey[48]));
    expect(sim.received.get(doc.accessKey)).toBeDefined(); // the signature was verified by the simulator

    const text = (await x.admin.raw('GET', `/ec/documents/${doc.id}/xml`)).bytes.toString('utf8');
    expect(text).toContain('<estado>AUTORIZADO</estado>');
    expect(text).toContain('<importeTotal>72.45</importeTotal>');
    expect(text).toContain('<razonSocialComprador>Distribuidora Cliente Cía. Ltda.</razonSocialComprador>');
    if (inject('gotenbergUrl')) {
      const ride = await x.admin.raw('GET', `/ec/documents/${doc.id}/ride`);
      expect(ride.headers.get('content-type')).toContain('application/pdf');
    }
    expect((await x.admin.get('/ec/documents/summary')).body.authorized).toBeGreaterThanOrEqual(1);
  });

  it('enforces the credit limit unless the user may override it', async () => {
    // open balance 72.45; limit 400 → a 4 × 100 + IVA service invoice (460) exceeds it
    const draft = await rep.post('/sales/invoices', invoiceBody(ids.customer, [{ productId: ids.service, qty: 4 }]));
    expect(draft.status).toBe(201);
    const denied = await rep.post(`/sales/invoices/${draft.body.id}/issue`);
    expect(denied.body.error).toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
    expect((await x.admin.get(`/sales/invoices/${draft.body.id}`)).body).toMatchObject({ status: 'draft', number: null });
    const ok = await x.admin.post(`/sales/invoices/${draft.body.id}/issue`); // admin holds sales.credit.override
    expect(ok.body).toMatchObject({ status: 'posted', number: '001-001-000000002', total: '460.000000' });
    ids.invoice2 = ok.body.id;
    expect(await stock(ids.product)).toBe(70); // services never move stock
  });

  it('rejects in the same transaction an invoice the SRI would not accept (consumidor final over the legal limit)', async () => {
    const draft = await x.admin.post('/sales/invoices', invoiceBody(ids.finalConsumer, [{ productId: ids.product, qty: 20, unitPrice: '2.50' }], { paymentMethod: 'cash' })); // 57.50
    const r = await x.admin.post(`/sales/invoices/${draft.body.id}/issue`);
    expect(r.body.error).toMatchObject({ code: 'FINAL_CONSUMER_LIMIT' });
    expect((await x.admin.get(`/sales/invoices/${draft.body.id}`)).body.status).toBe('draft');
    expect(await stock(ids.product)).toBe(70); // the stock movement was rolled back as well
    // within the limit (parameter ec.tax/final_consumer_max_invoice = 50) it works and does not consume an extra number
    await x.admin.put(`/sales/invoices/${draft.body.id}`, invoiceBody(ids.finalConsumer, [{ productId: ids.product, qty: 10, unitPrice: '2.50' }], { paymentMethod: 'cash' }));
    const ok = await x.admin.post(`/sales/invoices/${draft.body.id}/issue`);
    expect(ok.body).toMatchObject({ status: 'posted', number: '001-001-000000003', total: '28.750000' });
    expect(Number(ok.body.costTotal)).toBeCloseTo(12, 6);
    expect(await stock(ids.product)).toBe(60);
    await waitFor(ok.body.id, 'authorized');
  });

  it('credit note returns goods at their original cost and is authorized as document 04', async () => {
    const inv = (await x.admin.get(`/sales/invoices/${ids.invoice}`)).body;
    const cn = await x.admin.post('/sales/credit-notes', { invoiceId: ids.invoice, docDate: '2026-03-05', reason: 'Devolución por envase dañado', returnStock: true, lines: [{ invoiceLineId: inv.lines[0].id, qty: 5 }] });
    expect(cn.status).toBe(201);
    // per-line rounding (half up): 5 × 2.10 = 10.50; IVA 1.575 → 1.58
    expect(cn.body).toMatchObject({ status: 'posted', number: '001-001-000000001', total: '12.080000', applied: '12.080000' });
    expect(await stock(ids.product)).toBe(65);
    expect((await x.admin.get(`/sales/invoices/${ids.invoice}`)).body).toMatchObject({ balance: '60.370000', creditedAmount: '12.080000' });
    const over = await x.admin.post('/sales/credit-notes', { invoiceId: ids.invoice, docDate: '2026-03-05', reason: 'Otra', lines: [{ invoiceLineId: inv.lines[0].id, qty: 26 }] });
    expect(over.body.error.code).toBe('OVER_CREDITED');
    const doc = await waitFor(cn.body.id, 'authorized');
    expect(doc.docType).toBe('04');
    const xml = (await x.admin.raw('GET', `/ec/documents/${doc.id}/xml`)).bytes.toString('utf8');
    expect(xml).toContain('<numDocModificado>001-001-000000001</numDocModificado>');
    expect(xml).toContain('<motivo>Devolución por envase dañado</motivo>');
  });

  it('collections settle invoices and the aging reflects what is still open', async () => {
    const c = await x.admin.post('/sales/collections', { customerId: ids.customer, docDate: '2026-03-10', method: 'transfer', reference: 'TRX-778', amount: '100.00',
      allocations: [{ invoiceId: ids.invoice, amount: '60.38' }] });
    expect(c.body.error?.code).toBe('OVERPAYMENT');
    const ok = await x.admin.post('/sales/collections', { customerId: ids.customer, docDate: '2026-03-10', method: 'transfer', reference: 'TRX-778', amount: '100.00',
      allocations: [{ invoiceId: ids.invoice, amount: '60.37' }] });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'posted', unallocated: '39.630000' });
    expect((await x.admin.get(`/sales/invoices/${ids.invoice}`)).body).toMatchObject({ paymentStatus: 'paid', balance: '0.000000' });
    // 460 due 2026-04-01 → 31-60 days overdue on 2026-05-15; the advance shows as customer credit
    const aging = (await x.admin.get('/sales/receivables?asOf=2026-05-15')).body;
    const row = aging.customers.find((r: { customerId: string }) => r.customerId === ids.customer);
    expect(row).toMatchObject({ total: '460.00', credit: '39.63' });
    expect(row.buckets.d31_60).toBe('460.00');
  });

  it('returns lot-tracked goods to the same lots (FEFO out, exact lots back)', async () => {
    const p = await x.admin.post('/inventory/products', { code: 'DET-LOTE', name: 'Desinfectante por lote', type: 'stockable', baseUomId: x.uom.UND, tracking: 'lot', trackExpiry: true, saleTaxId: x.iva15, salePrice: '4' });
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-03-01', warehouseId: x.wh1, reason: 'opening', lines: [
      { productId: p.body.id, uomId: x.uom.UND, qty: 5, unitCost: '2.00', lotCode: 'L-OLD', lotExpiry: '2026-12-31' },
      { productId: p.body.id, uomId: x.uom.UND, qty: 10, unitCost: '2.00', lotCode: 'L-NEW', lotExpiry: '2027-12-31' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
    const d = await x.admin.post('/sales/invoices', invoiceBody(ids.finalConsumer, [{ productId: p.body.id, qty: 8 }], { paymentMethod: 'cash', docDate: '2026-03-05' }));
    const inv = await x.admin.post(`/sales/invoices/${d.body.id}/issue`);
    expect(inv.body.status, JSON.stringify(inv.body)).toBe('posted');
    const lots = async () => Object.fromEntries(((await x.admin.get(`/inventory/lots?productId=${p.body.id}`)).body as Array<{ code: string; qty: string }>).map((l) => [l.code, Number(l.qty)]));
    expect(await lots()).toEqual({ 'L-OLD': 0, 'L-NEW': 7 }); // FEFO: the 5 expiring first, then 3 of the newer lot
    // credit notes to consumidor final are not allowed by the SRI → use a named customer invoice instead
    const d2 = await x.admin.post('/sales/invoices', invoiceBody(ids.customer, [{ productId: p.body.id, qty: 4 }], { paymentMethod: 'cash', docDate: '2026-03-05' }));
    const inv2 = (await x.admin.post(`/sales/invoices/${d2.body.id}/issue`)).body;
    expect(await lots()).toEqual({ 'L-OLD': 0, 'L-NEW': 3 });
    const cn = await x.admin.post('/sales/credit-notes', { invoiceId: inv2.id, docDate: '2026-03-06', reason: 'Devolución parcial', returnStock: true, lines: [{ invoiceLineId: inv2.lines[0].id, qty: 3 }] });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);
    expect(await lots()).toEqual({ 'L-OLD': 0, 'L-NEW': 6 });
  });

  it('keeps selling when the SRI is down and catches up on retry; rejected documents keep the SRI messages', async () => {
    sim.down = true;
    let signed: Edoc;
    try {
    const d1 = await x.admin.post('/sales/invoices', invoiceBody(ids.customer, [{ productId: ids.product, qty: 2 }], { paymentMethod: 'cash', docDate: '2026-03-12' }));
    const i1 = await x.admin.post(`/sales/invoices/${d1.body.id}/issue`);
    expect(i1.body.status, JSON.stringify(i1.body)).toBe('posted'); // the sale never waits for the SRI
    signed = await waitFor(i1.body.id, 'signed');
    expect(signed.messages!.at(-1)!.message).toMatch(/No se pudo contactar al SRI|HTTP 503/);
    } finally { sim.down = false; }
    const retry = await x.admin.post(`/ec/documents/${signed.id}/process`, {});
    expect(retry.body.document.status).toBe('authorized');

    const bad = await x.admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'RECHAZAR Cliente Demo', roles: ['customer'] });
    const d2 = await x.admin.post('/sales/invoices', invoiceBody(bad.body.id, [{ productId: ids.service, qty: 1 }], { paymentMethod: 'cash', docDate: '2026-03-12' }));
    const i2 = await x.admin.post(`/sales/invoices/${d2.body.id}/issue`);
    const rejected = await waitFor(i2.body.id, 'rejected');
    expect(rejected.messages!.some((m) => m.stage === 'authorization' && m.message === 'ERROR ESTABLECIMIENTO CERRADO')).toBe(true);
    // voiding the invoice in the ERP is recorded on the electronic document
    expect((await x.admin.post(`/sales/invoices/${i2.body.id}/void`, { reason: 'Rechazada por el SRI' })).body.status).toBe('voided');
    const after = (await x.admin.get(`/ec/documents/${rejected.id}`)).body;
    expect(after.sourceVoidedAt).not.toBeNull();
  });

  it('issues the electronic withholding voucher (07) when a supplier invoice with withholdings is posted', async () => {
    const taxes = (await x.admin.get('/taxes')).body as Array<{ id: string; code: string }>;
    const ret = (c: string) => taxes.find((t) => t.code === c)!.id;
    const inv = await x.admin.post('/purchasing/invoices', {
      supplierId: ids.supplier, branchId: x.branch1, supplierNumber: '001-001-000000812', authorization: '1234567890', docDate: '2026-03-06',
      lines: [{ description: 'Flete Quito - Guayaquil', qty: 1, unitPrice: '200', taxId: x.iva15 }],
      withholdings: [{ taxId: ret('RET-310') }, { taxId: ret('RIVA-30') }],
    });
    expect(inv.status).toBe(201);
    const posted = await x.admin.post(`/purchasing/invoices/${inv.body.id}/post`);
    // 200 + 30 IVA = 230; retención renta 1 % de 200 = 2; IVA 30 % de 30 = 9
    expect(posted.body).toMatchObject({ status: 'posted', withholdingTotal: '11.000000', balance: '219.000000', withholdingNumber: '001-001-000000001' });
    const doc = await waitFor(inv.body.id, 'authorized');
    expect(doc.docType).toBe('07');
    const xml = (await x.admin.raw('GET', `/ec/documents/${doc.id}/xml`)).bytes.toString('utf8');
    expect(xml).toContain('<codigoRetencion>310</codigoRetencion>');
    expect(xml).toContain('<codigoRetencion>1</codigoRetencion>');
    expect(xml).toContain('<valorRetenido>9.00</valorRetenido>');
    expect(xml).toContain('<periodoFiscal>03/2026</periodoFiscal>');
  });
});
