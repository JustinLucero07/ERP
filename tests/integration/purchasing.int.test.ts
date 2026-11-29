import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { Client, ownerQuery } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

describe('Fase 2 — ciclo de compras: orden → aprobación → recepción → factura → pago', () => {
  let x: Phase2Ctx;
  let manager: Client;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    x = await phase2Company('0993184616001', 'Compras S.A.');
    const sup = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: '1795029113001', legalName: 'Proveedor Químico', roles: ['supplier'], email: 'v@p.test' });
    ids.supplier = sup.body.id;
    await x.admin.put(`/purchasing/suppliers/${ids.supplier}`, { paymentTermsDays: 30 });
    const p1 = await x.admin.post('/inventory/products', { code: 'AC-CIT', name: 'Ácido cítrico', type: 'stockable', baseUomId: x.uom.KG, tracking: 'lot', purchaseTaxId: x.iva15, uoms: [{ uomId: x.uom.CJ, factor: 25, isPurchaseDefault: true }] });
    const p2 = await x.admin.post('/inventory/products', { code: 'ENV-1L', name: 'Envase PET 1L', type: 'stockable', baseUomId: x.uom.UND, purchaseTaxId: x.iva15 });
    const p3 = await x.admin.post('/inventory/products', { code: 'TRANS', name: 'Servicio de transporte', type: 'service', baseUomId: x.uom.UND, purchaseTaxId: x.iva15 });
    ids.acid = p1.body.id; ids.bottle = p2.body.id; ids.freight = p3.body.id;

    // purchasing manager (role seeded by the purchasing module)
    const role = (await x.admin.get('/roles')).body.find((r: { code: string }) => r.code === 'purchasing_manager');
    const u = await x.admin.post('/users', { email: `jefe-${x.companyId.slice(-8)}@test.local`, fullName: 'Jefe Compras', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.id, scopeType: 'company' });
    manager = new Client(x.api.baseUrl);
    await manager.login(u.body.email, 'Clave12345');
  });
  afterAll(async () => x?.api.close());

  const orderBody = (lines: unknown[]) => ({ supplierId: ids.supplier, warehouseId: x.wh1, docDate: '2026-02-02', lines });

  it('prices the order with per-line taxes and approves small orders directly', async () => {
    const o = await x.admin.post('/purchasing/orders', orderBody([
      { productId: ids.acid, uomId: x.uom.CJ, qty: 4, unitPrice: '62.50', taxId: x.iva15 },             // 100 kg @ 2.50
      { productId: ids.bottle, uomId: x.uom.UND, qty: 1000, unitPrice: '0.40', discountPct: 10, taxId: x.iva15 }, // 360
    ]));
    expect(o.status).toBe(201);
    expect(o.body).toMatchObject({ status: 'draft', number: expect.stringMatching(/^OC-\d{4}-00001$/), subtotal: '610.000000', taxTotal: '91.500000', total: '701.500000', paymentTermsDays: 30 });
    ids.order = o.body.id;
    const c = await x.admin.post(`/purchasing/orders/${ids.order}/confirm`, {});
    expect(c.body.status).toBe('done');
    expect((await x.admin.get(`/purchasing/orders/${ids.order}`)).body.status).toBe('approved');
  });

  it('sends large orders to the purchasing manager (workflow from Phase 1b)', async () => {
    const big = await x.admin.post('/purchasing/orders', orderBody([{ productId: ids.bottle, uomId: x.uom.UND, qty: 5000, unitPrice: '0.40', taxId: x.iva15 }]));
    const c = await x.admin.post(`/purchasing/orders/${big.body.id}/confirm`, { comment: 'Stock de temporada' });
    expect(c.body.status).toBe('pending_approval');
    expect((await x.admin.put(`/purchasing/orders/${big.body.id}`, orderBody([{ productId: ids.bottle, uomId: x.uom.UND, qty: 1, unitPrice: '0.40' }]))).body.error.code).toBe('APPROVAL_PENDING');
    const inbox = (await manager.get('/approvals/inbox')).body;
    expect(inbox[0]).toMatchObject({ entityLabel: 'Orden de compra', transitionLabel: 'Confirmar orden' });
    expect((await manager.post(`/approvals/${inbox[0].id}/approve`, {})).body.status).toBe('approved');
    expect((await x.admin.get(`/purchasing/orders/${big.body.id}`)).body.status).toBe('approved');
    expect((await x.admin.post(`/purchasing/orders/${big.body.id}/cancel`, { reason: 'Ya no se necesita' })).body.status).toBe('cancelled');
  });

  it('receives partially, valuing stock at the order net price, and blocks over-receipts', async () => {
    const o = (await x.admin.get(`/purchasing/orders/${ids.order}`)).body;
    const [acidLine, bottleLine] = o.lines;
    const over = await x.admin.post('/purchasing/receipts', { orderId: ids.order, docDate: '2026-02-03', lines: [{ orderLineId: bottleLine.id, qty: 1001 }] });
    expect((await x.admin.post(`/purchasing/receipts/${over.body.id}/post`)).body.error.code).toBe('OVER_RECEIVED');

    const r1 = await x.admin.post('/purchasing/receipts', { orderId: ids.order, docDate: '2026-02-03', supplierDoc: 'GR-551', lines: [
      { orderLineId: acidLine.id, qty: 2, lotCode: 'L-2602' }, { orderLineId: bottleLine.id, qty: 600 },
    ] });
    expect(Number(r1.body.lines[1].unitCost)).toBe(0.36); // 0.40 − 10 %
    const posted = await x.admin.post(`/purchasing/receipts/${r1.body.id}/post`);
    expect(posted.body).toMatchObject({ status: 'posted', number: 'REC-000001' });
    ids.r1 = r1.body.id;
    expect((await x.admin.get(`/purchasing/orders/${ids.order}`)).body.status).toBe('partially_received');

    const stock = (await x.admin.get(`/inventory/stock?productId=${ids.acid}`)).body;
    expect(stock[0]).toMatchObject({ lotCode: 'L-2602', avgCost: '2.500000' });
    expect(Number(stock[0].qty)).toBe(50); // 2 boxes × 25 kg
    const kardex = (await x.admin.get(`/inventory/products/${ids.bottle}/kardex`)).body.moves;
    expect(kardex[0]).toMatchObject({ sourceEntity: 'purchasing.receipt', sourceNumber: 'REC-000001', reason: 'receipt' });

    const r2 = await x.admin.post('/purchasing/receipts', { orderId: ids.order, docDate: '2026-02-05', lines: [{ orderLineId: acidLine.id, qty: 2, lotCode: 'L-2603' }, { orderLineId: bottleLine.id, qty: 400 }] });
    await x.admin.post(`/purchasing/receipts/${r2.body.id}/post`);
    ids.r2 = r2.body.id;
    expect((await x.admin.get(`/purchasing/orders/${ids.order}`)).body.status).toBe('received');
  });

  it('invoices from receipts with 3-way match, opening the payable', async () => {
    const draft = await x.admin.post('/purchasing/invoices/from-receipts', { receiptIds: [ids.r1, ids.r2], supplierNumber: '001-002-000004521', docDate: '2026-02-06' });
    expect(draft.status).toBe(201);
    expect(draft.body.lines).toHaveLength(4);
    // the supplier charged 0.37 for the bottles of the first receipt -> warning, not an error
    const lines = draft.body.lines.map((l: Record<string, unknown>) => ({ ...l, unitPrice: l.receiptLineId && Number(l.qty) === 600 ? '0.37' : l.unitPrice, discountPct: Number(l.qty) === 600 ? '0' : l.discountPct }));
    lines.push({ productId: ids.freight, description: 'Flete', qty: '1', unitPrice: '20', taxId: x.iva15 });
    const upd = await x.admin.put(`/purchasing/invoices/${draft.body.id}`, { supplierId: ids.supplier, branchId: x.branch1, supplierNumber: '001-002-000004521', docDate: '2026-02-06', lines });
    expect(upd.status).toBe(200);
    const posted = await x.admin.post(`/purchasing/invoices/${draft.body.id}/post`);
    expect(posted.body).toMatchObject({ status: 'posted', number: 'FP-000001', dueDate: '2026-03-08', paymentStatus: 'open' });
    expect(posted.body.warnings).toEqual([expect.stringContaining('Envase PET 1L')]);
    // 250 + 222 (600×0.37) + 144 (400×0.36) + 20 = 636 ; IVA 15 % = 95.40
    expect(posted.body).toMatchObject({ subtotal: '636.000000', taxTotal: '95.400000', total: '731.400000', balance: '731.400000' });
    expect(posted.body.taxes).toEqual([expect.objectContaining({ code: 'IVA15', base: '636.000000', amount: '95.400000' })]);
    ids.invoice = draft.body.id;

    const dup = await x.admin.post('/purchasing/invoices', { supplierId: ids.supplier, branchId: x.branch1, supplierNumber: '001-002-000004521', docDate: '2026-02-06', lines: [{ description: 'x', qty: 1, unitPrice: 1 }] });
    expect(dup.status).toBe(409);
    const over = await x.admin.post('/purchasing/invoices/from-receipts', { receiptIds: [ids.r1], supplierNumber: '001-002-000009999', docDate: '2026-02-07' });
    expect(over.body.error.code).toBe('NOTHING_TO_INVOICE');
    expect((await x.admin.post(`/purchasing/receipts/${ids.r1}/void`, { reason: 'Prueba' })).body.error.code).toBe('RECEIPT_INVOICED');
  });

  it('pays partially, keeps the rest as an advance and applies it later', async () => {
    const p = await x.admin.post('/purchasing/payments', { supplierId: ids.supplier, docDate: '2026-02-10', method: 'transfer', reference: 'TRX-88', amount: '500', allocations: [{ invoiceId: ids.invoice, amount: '300' }] });
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ number: 'PAG-000001', allocated: '300.000000', unallocated: '200.000000' });
    ids.payment = p.body.id;
    expect((await x.admin.get(`/purchasing/invoices/${ids.invoice}`)).body).toMatchObject({ paymentStatus: 'partial', balance: '431.400000' });

    const overpay = await x.admin.post('/purchasing/payments', { supplierId: ids.supplier, docDate: '2026-02-10', method: 'cash', amount: '1000', allocations: [{ invoiceId: ids.invoice, amount: '500' }] });
    expect(overpay.body.error.code).toBe('OVERPAYMENT');

    const aging = (await x.admin.get('/purchasing/payables?asOf=2026-04-20')).body;
    expect(aging.suppliers[0]).toMatchObject({ supplierName: 'Proveedor Químico', total: '431.40', advance: '200.00' });
    expect(aging.suppliers[0].buckets.d31_60).toBe('431.40'); // due 2026-03-08, 43 days overdue

    const applied = await x.admin.post(`/purchasing/payments/${ids.payment}/apply`, { allocations: [{ invoiceId: ids.invoice, amount: '200' }] });
    expect(applied.body).toMatchObject({ unallocated: '0.000000', allocated: '500.000000' });
    expect((await x.admin.get(`/purchasing/invoices/${ids.invoice}`)).body.balance).toBe('231.400000');

    const statement = (await x.admin.get(`/purchasing/suppliers/${ids.supplier}/statement`)).body;
    expect(statement.map((s: { kind: string; balance: string }) => [s.kind, s.balance])).toEqual([['invoice', '731.40'], ['payment', '231.40']]);
  });

  it('reverses payments and invoices in the right order', async () => {
    expect((await x.admin.post(`/purchasing/invoices/${ids.invoice}/void`, { reason: 'Prueba' })).body.error.code).toBe('INVOICE_HAS_PAYMENTS');
    expect((await x.admin.post(`/purchasing/payments/${ids.payment}/void`, { reason: 'Cheque devuelto' })).body.status).toBe('voided');
    expect((await x.admin.get(`/purchasing/invoices/${ids.invoice}`)).body).toMatchObject({ paymentStatus: 'open', balance: '731.400000' });
    expect((await x.admin.post(`/purchasing/invoices/${ids.invoice}/void`, { reason: 'Factura mal emitida' })).body.status).toBe('voided');
    // now the receipt can be reversed: stock leaves at the received cost
    const before = (await x.admin.get('/inventory/valuation')).body.items.find((i: { productId: string }) => i.productId === ids.bottle);
    expect((await x.admin.post(`/purchasing/receipts/${ids.r2}/void`, { reason: 'Devolución' })).body.status).toBe('voided');
    const after = (await x.admin.get('/inventory/valuation')).body.items.find((i: { productId: string }) => i.productId === ids.bottle);
    expect(Number(before.qty) - Number(after.qty)).toBe(400);
    expect(Number(before.value) - Number(after.value)).toBeCloseTo(144, 6);
    expect((await x.admin.get(`/purchasing/orders/${ids.order}`)).body.status).toBe('partially_received');
  });

  it('requires approved, unblocked suppliers for orders (supplier onboarding workflow)', async () => {
    await x.admin.post('/workflows', { entity: 'core.party', code: 'onboarding', name: 'Alta', appliesWhen: { in: ['supplier', { var: 'roles' }] }, definition: {
      initialState: 'pending', states: [{ code: 'pending', label: 'Pendiente', kind: 'draft' }, { code: 'approved', label: 'Aprobado', kind: 'done' }],
      transitions: [{ code: 'approve', label: 'Aprobar', from: ['pending'], to: 'approved' }] } }).then((r) => x.admin.post(`/workflows/${r.body.id}/activate`));
    const s = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: '1793842062001', legalName: 'Nuevo Proveedor', roles: ['supplier'] });
    const o = await x.admin.post('/purchasing/orders', { supplierId: s.body.id, warehouseId: x.wh1, docDate: '2026-02-11', lines: [{ productId: ids.bottle, uomId: x.uom.UND, qty: 1, unitPrice: '1' }] });
    const c = await x.admin.post(`/purchasing/orders/${o.body.id}/confirm`, {});
    expect(c.body.error).toMatchObject({ code: 'SUPPLIER_NOT_APPROVED' });
  });

  it('publishes the domain events other modules will consume', async () => {
    const rows = await ownerQuery<{ type: string; n: string }>(`select type, count(*) n from core.outbox_event where company_id = $1 and type like any(array['purchasing.%', 'inventory.movement.posted']) group by type`, [x.companyId]);
    const types = Object.fromEntries(rows.map((r) => [r.type, Number(r.n)]));
    expect(types).toMatchObject({ 'purchasing.order.approved': 2, 'purchasing.receipt.posted': 2, 'purchasing.receipt.voided': 1, 'purchasing.invoice.posted': 1, 'purchasing.invoice.voided': 1, 'purchasing.payment.posted': 1, 'purchasing.payment.voided': 1 });
    expect(types['inventory.movement.posted']).toBe(3);
  });

  it('prints the purchase order with the seeded template and respects module activation', async () => {
    if (inject('gotenbergUrl')) {
      const pdf = await x.admin.raw('GET', `/records/purchasing.order/${ids.order}/print`);
      expect(pdf.status).toBe(200);
      expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    }
    expect((await x.admin.post(`/companies/${x.companyId}/modules/inventory/disable`)).body.error.code).toBe('DEPENDENT_MODULES');
    await x.admin.post(`/companies/${x.companyId}/modules/purchasing/disable`);
    const off = await x.admin.get('/purchasing/orders');
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('MODULE_DISABLED');
    await x.admin.post(`/companies/${x.companyId}/modules/purchasing/enable`);
    expect((await x.admin.get('/purchasing/orders')).status).toBe(200);
  });
});
