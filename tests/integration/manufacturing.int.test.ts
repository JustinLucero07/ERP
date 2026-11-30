import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Line { accountCode: string; debit: string; credit: string }
const net = (lines: Line[]) => {
  const m: Record<string, number> = {};
  for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100;
  for (const k of Object.keys(m)) if (m[k] === 0) delete m[k];
  return m;
};

describe('Fase 6 — manufactura: fórmulas, calidad, costo real por lote, trazabilidad y asientos', () => {
  let x: Phase2Ctx;
  const ids: Record<string, string> = {};
  const netOf = async (sourceId: string) => {
    const list = (await x.admin.get(`/accounting/entries?sourceId=${sourceId}`)).body as Array<{ id: string }>;
    const full = await Promise.all(list.map(async (e) => (await x.admin.get(`/accounting/entries/${e.id}`)).body as { lines: Line[] }));
    return net(full.flatMap((e) => e.lines));
  };
  const product = (body: Record<string, unknown>) => x.admin.post('/inventory/products', body).then((r) => r.body.id as string);

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Fábrica S.A.');
    ids.sls = await product({ code: 'SLS', name: 'Lauril sulfato de sodio', type: 'stockable', baseUomId: x.uom.KG, tracking: 'lot', trackExpiry: true });
    ids.acid = await product({ code: 'ACID', name: 'Ácido cítrico', type: 'stockable', baseUomId: x.uom.KG });
    ids.bottle = await product({ code: 'ENV', name: 'Envase 1 L', type: 'stockable', baseUomId: x.uom.UND });
    ids.det = await product({ code: 'DET', name: 'Detergente 1 L', type: 'stockable', baseUomId: x.uom.UND, tracking: 'lot', trackExpiry: true, saleTaxId: x.iva15 });
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-03-01', warehouseId: x.wh1, reason: 'opening', lines: [
      { productId: ids.sls, uomId: x.uom.KG, qty: 20, unitCost: '3.00', lotCode: 'SLS-OLD', lotExpiry: '2027-01-31' },
      { productId: ids.sls, uomId: x.uom.KG, qty: 50, unitCost: '3.20', lotCode: 'SLS-NEW', lotExpiry: '2027-06-30' },
      { productId: ids.acid, uomId: x.uom.KG, qty: 10, unitCost: '2.40' },
      { productId: ids.bottle, uomId: x.uom.UND, qty: 500, unitCost: '0.30' },
    ] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Supermercado Cliente', roles: ['customer'] })).body.id;
  }, 60_000);
  afterAll(async () => x?.api.close());

  it('defines a formula with quantities, scrap, labor and overhead, and explodes it with availability', async () => {
    const bom = await x.admin.post('/manufacturing/boms', { productId: ids.det, code: 'F-DET', name: 'Detergente líquido', baseQty: 100, expectedYieldPct: 98, laborCost: 40,
      overheadPct: 10, overheadPerUnit: 0.05, shelfLifeDays: 730, lines: [
        { componentId: ids.sls, kind: 'material', mode: 'qty', qty: 30 }, { componentId: ids.acid, kind: 'material', mode: 'qty', qty: 1 },
        { componentId: ids.bottle, kind: 'packaging', mode: 'qty', qty: 100, scrapPct: 2 }] });
    expect(bom.status).toBe(201);
    ids.bom = bom.body.id;
    expect((await x.admin.post('/manufacturing/boms', { productId: ids.det, code: 'F-X', name: 'Circular', baseQty: 1, lines: [{ componentId: ids.det, kind: 'material', mode: 'qty', qty: 1 }] })).body.error.code).toBe('VALIDATION');
    const req = (await x.admin.get(`/manufacturing/boms/${ids.bom}/requirements?qty=200&warehouseId=${x.wh1}`)).body as Array<{ componentCode: string; required: string; shortage: string }>;
    expect(req.map((r) => [r.componentCode, Number(r.required), Number(r.shortage)])).toEqual([['SLS', 60, 0], ['ACID', 2, 0], ['ENV', 204, 0]]);
    for (const [parameter, minValue, maxValue] of [['pH', '6.5', '7.5'], ['Densidad', '1.01', null]] as const) {
      expect((await x.admin.post('/manufacturing/quality-specs', { productId: ids.det, parameter, minValue, maxValue, unit: parameter === 'pH' ? null : 'g/ml' })).status).toBe(201);
    }
  });

  it('warns about shortages when releasing and requires passing quality before closing', async () => {
    const big = await x.admin.post('/manufacturing/orders', { bomId: ids.bom, plannedQty: 300, sourceWarehouseId: x.wh1, outputWarehouseId: x.wh1, plannedDate: '2026-03-10' });
    const rel = await x.admin.post(`/manufacturing/orders/${big.body.id}/release`);
    expect(rel.body.shortages).toEqual([expect.objectContaining({ componentName: 'Lauril sulfato de sodio', required: '90.000000', shortage: '20' })]);
    await x.admin.post(`/manufacturing/orders/${big.body.id}/cancel`);

    const o = await x.admin.post('/manufacturing/orders', { bomId: ids.bom, plannedQty: 200, sourceWarehouseId: x.wh1, outputWarehouseId: x.wh1, plannedDate: '2026-03-10' });
    expect(o.body).toMatchObject({ status: 'draft', number: expect.stringMatching(/^OP-2026-\d{5}$/) });
    ids.order = o.body.id;
    expect((await x.admin.post(`/manufacturing/orders/${ids.order}/release`)).body.shortages).toEqual([]);
    expect((await x.admin.post(`/manufacturing/orders/${ids.order}/complete`, { actualQty: 196, completedDate: '2026-03-10' })).body.error.code).toBe('QUALITY_NOT_PASSED');
    const spec = (await x.admin.get(`/manufacturing/orders/${ids.order}`)).body.quality as Array<{ id: string; parameter: string }>;
    const ph = spec.find((s) => s.parameter === 'pH')!.id; const den = spec.find((s) => s.parameter === 'Densidad')!.id;
    expect((await x.admin.post(`/manufacturing/orders/${ids.order}/quality`, { results: [{ specId: ph, value: 8.1 }, { specId: den, value: 1.03 }] })).body.qcStatus).toBe('failed');
    expect((await x.admin.post(`/manufacturing/orders/${ids.order}/quality`, { results: [{ specId: ph, value: 7.0 }] })).body.qcStatus).toBe('passed');
  });

  it('closes the order: FEFO lots consumed at real cost, lot produced at materials + labor + overhead', async () => {
    const done = await x.admin.post(`/manufacturing/orders/${ids.order}/complete`, { actualQty: 196, completedDate: '2026-03-10' });
    expect(done.status).toBe(200);
    // average costing (company default): SLS 60 kg × 3.142857 (= (20×3 + 50×3.2)/70) = 188.57 ; acid 4.80 ; bottles 204 × 0.30 = 61.20 → 254.57
    // labor 40 × 2 batches = 80 ; overhead 10 % × 254.57 + 0.05 × 196 = 35.26 ; total 369.83 / 196
    expect(done.body).toMatchObject({ status: 'posted', materialsCost: '254.570000', laborCost: '80.000000', overheadCost: '35.260000', totalCost: '369.830000',
      unitCost: '1.886888', yieldPct: '98.000', lotCode: 'DET-260310-01', lotExpiry: '2028-03-09', belowExpectedYield: false });
    // lots are picked FEFO: the one expiring first is used up before the newer one
    expect(done.body.lines[0].lots.map((l: { lotCode: string; qty: string }) => [l.lotCode, l.qty])).toEqual([['SLS-OLD', '20'], ['SLS-NEW', '40']]);
    const stock = (await x.admin.get(`/inventory/stock?productId=${ids.det}`)).body;
    expect(stock[0]).toMatchObject({ lotCode: 'DET-260310-01' });
    expect(Number(stock[0].qty)).toBe(196);
    // production in process clears to zero: materials in, lot out, labor and overhead absorbed
    expect(await netOf(ids.order)).toEqual({ '1.01.03.06': 115.26, '5.1.04': -80, '5.1.05': -35.26 });
    if (inject('gotenbergUrl')) {
      const pdf = await x.admin.raw('GET', `/records/manufacturing.bom/${ids.bom}/print`);
      expect(pdf.bytes.subarray(0, 4).toString()).toBe('%PDF');
    }
  });

  it('traces a lot backwards to raw-material lots and forwards to the customer invoice', async () => {
    const d = await x.admin.post('/sales/invoices', { customerId: ids.customer, branchId: x.branch1, warehouseId: x.wh1, docDate: '2026-03-12', paymentMethod: 'cash',
      lines: [{ productId: ids.det, qty: 50, unitPrice: '3.50' }] });
    const inv = await x.admin.post(`/sales/invoices/${d.body.id}/issue`);
    expect(inv.body.status).toBe('posted');
    const t = (await x.admin.get(`/manufacturing/trace?productId=${ids.det}&lot=DET-260310-01`)).body;
    expect(t.origin).toMatchObject({ kind: 'production', entity: 'manufacturing.order', id: ids.order });
    expect(t.components.map((c: { productCode: string; lotCode: string; qty: string }) => [c.productCode, c.lotCode, c.qty])).toEqual([['SLS', 'SLS-OLD', '20'], ['SLS', 'SLS-NEW', '40']]);
    expect(t.components[0].origin).toMatchObject({ entity: 'inventory.adjustment' });
    expect(t.destinations).toEqual([expect.objectContaining({ entity: 'sales.invoice', id: inv.body.id, qty: '50', party: 'Supermercado Cliente' })]);
    const raw = (await x.admin.get(`/manufacturing/trace?productId=${ids.sls}&lot=SLS-OLD`)).body;
    expect(raw.destinations).toEqual([expect.objectContaining({ entity: 'manufacturing.order', id: ids.order, qty: '20' })]);
  });

  it('voids an unused production order: stock and entries are reversed', async () => {
    const o = await x.admin.post('/manufacturing/orders', { bomId: ids.bom, plannedQty: 10, sourceWarehouseId: x.wh1, outputWarehouseId: x.wh1, plannedDate: '2026-03-13' });
    await x.admin.post(`/manufacturing/orders/${o.body.id}/release`);
    await x.admin.post(`/manufacturing/orders/${o.body.id}/quality/waive`, { reason: 'Lote de prueba piloto' });
    const done = await x.admin.post(`/manufacturing/orders/${o.body.id}/complete`, { actualQty: 10, completedDate: '2026-03-13', lotCode: 'PILOTO-1', lotExpiry: '2027-03-13' });
    expect(done.body).toMatchObject({ status: 'posted', qcStatus: 'waived' });
    const voided = await x.admin.post(`/manufacturing/orders/${o.body.id}/void`, { reason: 'Prueba' });
    expect(voided.body.status, JSON.stringify(voided.body)).toBe('voided');
    expect(await netOf(o.body.id)).toEqual({});
    const lots = (await x.admin.get(`/inventory/lots?productId=${ids.det}`)).body as Array<{ code: string; qty: string }>;
    expect(Number(lots.find((l) => l.code === 'PILOTO-1')!.qty)).toBe(0);
    // the first lot was partly sold: voiding it would leave negative stock
    expect((await x.admin.post(`/manufacturing/orders/${ids.order}/void`, { reason: 'x'.repeat(5) })).status).toBeGreaterThanOrEqual(400);
  });

  it('keeps sanitary registrations with expiry warnings and a yield report', async () => {
    await x.admin.post('/manufacturing/registrations', { productId: ids.det, number: 'ARCSA-NSO-0001', authority: 'ARCSA', expiryDate: '2099-01-01' });
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await x.admin.post('/manufacturing/registrations', { productId: ids.det, number: 'ARCSA-NSO-0002', authority: 'ARCSA', expiryDate: soon });
    const expiring = (await x.admin.get('/manufacturing/registrations?expiringWithin=60')).body;
    expect(expiring.map((r: { number: string }) => r.number)).toEqual(['ARCSA-NSO-0002']);
    const y = (await x.admin.get('/manufacturing/reports/yield?from=2026-03-01&to=2026-03-31')).body;
    const first = y.find((r: { id: string }) => r.id === ids.order);
    expect(first.components.find((c: { componentName: string }) => c.componentName === 'Envase 1 L').variancePct).toBe('2'); // the 2 % scrap
  });
});
