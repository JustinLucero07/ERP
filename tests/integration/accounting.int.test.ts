import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Line { accountCode: string; debit: string; credit: string; partyId: string | null; costCenterCode: string | null }
interface Entry { id: string; number: string; status: string; kind: string; sourceEventType: string | null; totalDebit: string; reversedBy: string | null; lines: Line[] }

/** account code -> net (debit − credit), rounded to cents, zero accounts removed */
const net = (lines: Line[]) => {
  const m: Record<string, number> = {};
  for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100;
  for (const k of Object.keys(m)) if (m[k] === 0) delete m[k];
  return m;
};

describe('Fase 4 — contabilidad: asientos automáticos, matriz, períodos y estados financieros', () => {
  let x: Phase2Ctx;
  const ids: Record<string, string> = {};
  let acc: Record<string, string> = {};

  const entriesOf = async (sourceId: string): Promise<Entry[]> => {
    const list = (await x.admin.get(`/accounting/entries?sourceId=${sourceId}`)).body as Array<{ id: string }>;
    return Promise.all(list.map(async (e) => (await x.admin.get(`/accounting/entries/${e.id}`)).body));
  };
  const netOf = async (sourceId: string) => net((await entriesOf(sourceId)).flatMap((e) => e.lines));
  const sell = async (customerId: string, lines: unknown[], docDate: string) => {
    const d = await x.admin.post('/sales/invoices', { customerId, branchId: x.branch1, warehouseId: x.wh1, docDate, paymentMethod: 'cash', lines });
    return x.admin.post(`/sales/invoices/${d.body.id}/issue`);
  };

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Contable S.A.');
    acc = Object.fromEntries(((await x.admin.get('/accounting/accounts')).body as Array<{ code: string; id: string }>).map((a) => [a.code, a.id]));
    const taxes = (await x.admin.get('/taxes')).body as Array<{ id: string; code: string }>;
    ids.ret312 = taxes.find((t) => t.code === 'RET-312')!.id;
    ids.riva30 = taxes.find((t) => t.code === 'RIVA-30')!.id;
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Cliente Contable', roles: ['customer'] })).body.id;
    ids.supplier = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Proveedor Contable', roles: ['supplier'] })).body.id;
    ids.det = (await x.admin.post('/inventory/products', { code: 'DET', name: 'Detergente', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, purchaseTaxId: x.iva15 })).body.id;
    ids.ace = (await x.admin.post('/inventory/products', { code: 'ACE', name: 'Aceite', type: 'stockable', baseUomId: x.uom.UND, purchaseTaxId: x.iva15 })).body.id;
  }, 60_000);
  afterAll(async () => x?.api.close());

  it('seeds the Ecuadorian chart of accounts, the matrix and the rules for a new company', async () => {
    expect(acc['1.01.01.03']).toBeDefined();
    expect(acc['2.01.07.03']).toBeDefined();
    const mappings = (await x.admin.get('/accounting/mappings')).body as Array<{ role: string; scopeType: string; scopeId: string; accountCode: string }>;
    expect(mappings).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'revenue', scopeType: 'default', accountCode: '4.1.01' }),
      expect.objectContaining({ role: 'cash', scopeType: 'payment_method', scopeId: 'cash', accountCode: '1.01.01.01' }),
      expect.objectContaining({ role: 'withholding_payable', scopeType: 'tax', scopeId: 'kind:withholding_vat', accountCode: '2.01.07.03' }),
    ]));
    const rules = (await x.admin.get('/accounting/rules')).body as Array<{ code: string }>;
    expect(rules.map((r) => r.code)).toEqual(expect.arrayContaining(['SALES_INVOICE', 'PURCHASE_INVOICE', 'STOCK_SALES', 'STOCK_OPENING']));
    const cc = (await x.admin.get('/accounting/cost-centers')).body;
    expect(cc).toEqual([expect.objectContaining({ code: 'CC-001', branchId: x.branch1 })]);
  });

  it('opening inventory goes against opening balances (equity), not against an expense', async () => {
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-01-05', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: ids.det, uomId: x.uom.UND, qty: 100, unitCost: '2.00' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
    const [e] = await entriesOf(adj.body.id);
    expect(e).toMatchObject({ status: 'posted', kind: 'auto', sourceEventType: 'inventory.movement.posted', number: 'AS-2026-000001' });
    expect(net(e!.lines)).toEqual({ '1.01.03.06': 200, '3.06.03': -200 });
  });

  it('purchases: receipt against goods-received, invoice with price variance and withholdings, payment from the bank', async () => {
    const po = await x.admin.post('/purchasing/orders', { supplierId: ids.supplier, warehouseId: x.wh1, docDate: '2026-01-06', lines: [{ productId: ids.ace, uomId: x.uom.UND, qty: 10, unitPrice: '5.00', taxId: x.iva15 }] });
    await x.admin.post(`/purchasing/orders/${po.body.id}/confirm`, {});
    const rc = await x.admin.post('/purchasing/receipts', { orderId: po.body.id, docDate: '2026-01-07', lines: [{ orderLineId: po.body.lines[0].id, qty: 10 }] });
    await x.admin.post(`/purchasing/receipts/${rc.body.id}/post`);
    expect(await netOf(rc.body.id)).toEqual({ '1.01.03.06': 50, '2.01.03.03': -50 });

    const draft = await x.admin.post('/purchasing/invoices/from-receipts', { receiptIds: [rc.body.id], supplierNumber: '001-001-000000777', docDate: '2026-01-08' });
    const lines = draft.body.lines.map((l: Record<string, unknown>) => ({ ...l, unitPrice: '5.20' }));
    await x.admin.put(`/purchasing/invoices/${draft.body.id}`, { supplierId: ids.supplier, branchId: x.branch1, supplierNumber: '001-001-000000777', docDate: '2026-01-08', lines,
      withholdings: [{ taxId: ids.ret312 }, { taxId: ids.riva30 }] });
    const posted = await x.admin.post(`/purchasing/invoices/${draft.body.id}/post`);
    expect(posted.body).toMatchObject({ total: '59.800000', withholdingTotal: '3.380000', balance: '56.420000' });
    ids.purchase = draft.body.id;
    // 52.00 + IVA 7.80 = 59.80; renta 2 % (código 312, catálogo ATS 2026) = 1.04; IVA 30 % = 2.34 -> owed 56.42
    expect(await netOf(draft.body.id)).toEqual({ '2.01.03.03': 50, '5.1.02': 2, '1.01.05.01': 7.8, '2.01.03.01': -56.42, '2.01.07.02': -1.04, '2.01.07.03': -2.34 });
    const [inv] = await entriesOf(draft.body.id);
    expect(inv!.lines.find((l) => l.accountCode === '2.01.03.01')!.partyId).toBe(ids.supplier);

    const pay = await x.admin.post('/purchasing/payments', { supplierId: ids.supplier, docDate: '2026-01-10', method: 'transfer', amount: '56.42', allocations: [{ invoiceId: draft.body.id, amount: '56.42' }] });
    expect(pay.status).toBe(201);
    expect(await netOf(pay.body.id)).toEqual({ '2.01.03.01': 56.42, '1.01.01.03': -56.42 });
  });

  it('sales: revenue, VAT and receivable in one entry; cost of sales from the stock movement; category-specific revenue account', async () => {
    const inv = await sell(ids.customer, [{ productId: ids.det, qty: 10, unitPrice: '5.00' }], '2026-01-15');
    expect(inv.body.status).toBe('posted');
    ids.inv1 = inv.body.id;
    const entries = await entriesOf(inv.body.id);
    expect(entries.map((e) => e.sourceEventType).sort()).toEqual(['inventory.movement.posted', 'sales.invoice.issued']);
    const rev = entries.find((e) => e.sourceEventType === 'sales.invoice.issued')!;
    expect(net(rev.lines)).toEqual({ '1.01.02.05': 57.5, '4.1.01': -50, '2.01.07.01': -7.5 });
    expect(rev.lines.find((l) => l.accountCode === '1.01.02.05')!.partyId).toBe(ids.customer);
    expect(rev.lines.find((l) => l.accountCode === '4.1.01')!.costCenterCode).toBe('CC-001'); // income lines carry the branch cost center
    expect(net(entries.find((e) => e.sourceEventType === 'inventory.movement.posted')!.lines)).toEqual({ '5.1.01': 20, '1.01.03.06': -20 });

    // the matrix: services of one category go to "prestación de servicios"
    const cat = await x.admin.post('/inventory/categories', { code: 'SERV', name: 'Servicios técnicos' });
    const svc = await x.admin.post('/inventory/products', { code: 'INST', name: 'Instalación', type: 'service', baseUomId: x.uom.UND, categoryId: cat.body.id, saleTaxId: x.iva15 });
    const map = await x.admin.put('/accounting/mappings', { role: 'revenue', scopeType: 'product_category', scopeId: cat.body.id, accountId: acc['4.1.02'] });
    expect(map.status).toBe(200);
    expect((await x.admin.put('/accounting/mappings', { role: 'revenue', scopeType: 'default', scopeId: '', accountId: acc['4.1'] })).body.error.code).toBe('ACCOUNT_NOT_POSTABLE');
    const inv2 = await sell(ids.customer, [{ productId: svc.body.id, qty: 1, unitPrice: '100' }], '2026-01-16');
    ids.inv2 = inv2.body.id;
    expect(await netOf(inv2.body.id)).toEqual({ '1.01.02.05': 115, '4.1.02': -100, '2.01.07.01': -15 });
  });

  it('collections by payment method (cash box, withholdings received) and voids reverse every entry of the invoice', async () => {
    const c1 = await x.admin.post('/sales/collections', { customerId: ids.customer, docDate: '2026-01-20', method: 'cash', amount: '57.50', allocations: [{ invoiceId: ids.inv1, amount: '57.50' }] });
    expect(await netOf(c1.body.id)).toEqual({ '1.01.01.01': 57.5, '1.01.02.05': -57.5 });
    const c2 = await x.admin.post('/sales/collections', { customerId: ids.customer, docDate: '2026-01-20', method: 'withholding', reference: 'RET 001-001-55', amount: '2.00', allocations: [{ invoiceId: ids.inv2, amount: '2.00' }] });
    expect(await netOf(c2.body.id)).toEqual({ '1.01.05.02': 2, '1.01.02.05': -2 });

    const inv3 = await sell(ids.customer, [{ productId: ids.det, qty: 1, unitPrice: '5' }], '2026-01-21');
    expect((await x.admin.post(`/sales/invoices/${inv3.body.id}/void`, { reason: 'Error de digitación' })).body.status).toBe('voided');
    const entries = await entriesOf(inv3.body.id);
    expect(entries).toHaveLength(4); // revenue + cost, and their reversals
    expect(entries.filter((e) => e.kind === 'reversal')).toHaveLength(1);
    expect(entries.find((e) => e.sourceEventType === 'sales.invoice.issued')!.reversedBy).not.toBeNull();
    expect(net(entries.flatMap((e) => e.lines))).toEqual({});
  });

  it('manual entries: validated, balanced, numbered when posted; posted entries are immutable', async () => {
    const bad = await x.admin.post('/accounting/entries', { entryDate: '2026-01-31', description: 'Luz de enero', post: true, lines: [
      { accountId: acc['5.2.02.15'], debit: '30' }, { accountId: acc['1.01.01.03'], credit: '29' }] });
    expect(bad.body.error.code).toBe('ENTRY_UNBALANCED');
    const group = await x.admin.post('/accounting/entries', { entryDate: '2026-01-31', description: 'Luz', lines: [{ accountId: acc['5.2.02'], debit: '30' }, { accountId: acc['1.01.01.03'], credit: '30' }] });
    expect(group.body.error.code).toBe('ACCOUNT_NOT_POSTABLE');
    const draft = await x.admin.post('/accounting/entries', { entryDate: '2026-01-31', description: 'Servicios básicos de enero', lines: [
      { accountId: acc['5.2.02.15'], debit: '30' }, { accountId: acc['1.01.01.03'], credit: '30' }] });
    expect(draft.body).toMatchObject({ status: 'draft', number: null, kind: 'manual' });
    const posted = await x.admin.post(`/accounting/entries/${draft.body.id}/post`);
    expect(posted.body).toMatchObject({ status: 'posted', number: expect.stringMatching(/^AS-2026-\d{6}$/), totalDebit: '30.000000' });
    ids.manual = draft.body.id;
    expect((await x.admin.put(`/accounting/entries/${draft.body.id}`, { entryDate: '2026-01-31', description: 'cambio', lines: [
      { accountId: acc['5.2.02.15'], debit: '31' }, { accountId: acc['1.01.01.03'], credit: '31' }] })).body.error.code).toBe('NOT_DRAFT');
  });

  it('financial statements agree with each other and with the entries', async () => {
    const tb = (await x.admin.get('/accounting/reports/trial-balance?from=2026-01-01&to=2026-01-31')).body;
    expect(tb.balanced).toBe(true);
    const bank = tb.rows.find((r: { code: string }) => r.code === '1.01.01.03');
    expect(bank).toMatchObject({ closingCredit: '86.42' }); // −56.42 payment −30 utilities
    const group = tb.rows.find((r: { code: string }) => r.code === '1.01.01');
    expect(group).toMatchObject({ isPostable: false, closingCredit: '28.92' }); // 57.50 cash box − 86.42 bank

    const is = (await x.admin.get('/accounting/reports/income-statement?from=2026-01-01&to=2026-01-31')).body;
    // income 50 + 100 + 5 ; costs 20 + 2 (cost of the voided sale) + 2 (price variance) + 30 (utilities).
    // The voided invoice is reversed on the day it was voided (today), not in January.
    expect(is).toMatchObject({ totalIncome: '155.00', totalExpenses: '54.00', netResult: '101.00' });
    const bs = (await x.admin.get('/accounting/reports/balance-sheet?asOf=2026-01-31')).body;
    expect(bs).toMatchObject({ balanced: true, unclosedResult: '101.00' });
    expect(bs.totalAssets).toBe(bs.totalLiabilitiesAndEquity);

    const cf = (await x.admin.get('/accounting/reports/cash-flow?from=2026-01-01&to=2026-01-31')).body;
    expect(cf).toMatchObject({ opening: '0.00', closing: '-28.92', netChange: '-28.92', reconciles: true });
    expect(cf.operating.find((r: { code: string }) => r.code === '1.01.02.05')).toMatchObject({ amount: '57.50' });

    const ledger = (await x.admin.get(`/accounting/reports/ledger?accountId=${acc['1.01.02.05']}&from=2026-01-01&to=2026-01-31`)).body;
    expect(ledger.opening).toBe('0.00');
    expect(ledger.closing).toBe('118.75'); // 57.50 + 115 + 5.75 − 57.50 − 2 (the reversal of 5.75 is dated today)
    expect(ledger.lines.at(-1).balance).toBe('118.75');

    const xlsx = await x.admin.raw('GET', '/accounting/reports/trial-balance?from=2026-01-01&to=2026-01-31&format=xlsx');
    expect(xlsx.headers.get('content-type')).toContain('spreadsheetml');
    expect(xlsx.bytes.subarray(0, 2).toString()).toBe('PK');
    if (inject('gotenbergUrl')) {
      const pdf = await x.admin.raw('GET', '/accounting/reports/balance-sheet?asOf=2026-01-31&format=pdf');
      expect(pdf.bytes.subarray(0, 4).toString()).toBe('%PDF');
    }
  });

  it('a closed period blocks documents of every module dated in it', async () => {
    const years = (await x.admin.get('/accounting/fiscal-years')).body;
    const jan = years[0].periods.find((p: { number: number }) => p.number === 1);
    const feb = years[0].periods.find((p: { number: number }) => p.number === 2);
    expect((await x.admin.post(`/accounting/periods/${feb.id}/close`)).body.error.code).toBe('PREVIOUS_PERIOD_OPEN');
    expect((await x.admin.post(`/accounting/periods/${jan.id}/close`)).body.status).toBe('closed');

    const svc = (await x.admin.post('/inventory/products', { code: 'ASES', name: 'Asesoría', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15 })).body.id;
    const d = await x.admin.post('/sales/invoices', { customerId: ids.customer, branchId: x.branch1, warehouseId: x.wh1, docDate: '2026-01-31', paymentMethod: 'cash', lines: [{ productId: svc, qty: 1, unitPrice: '5' }] });
    const blocked = await x.admin.post(`/sales/invoices/${d.body.id}/issue`);
    expect(blocked.body.error.code).toBe('PERIOD_CLOSED');
    expect((await x.admin.get(`/sales/invoices/${d.body.id}`)).body).toMatchObject({ status: 'draft', number: null });
    const manual = await x.admin.post('/accounting/entries', { entryDate: '2026-01-15', description: 'Ajuste', post: true, lines: [{ accountId: acc['5.2.02.15'], debit: '1' }, { accountId: acc['1.01.01.03'], credit: '1' }] });
    expect(manual.body.error.code).toBe('PERIOD_CLOSED');
    expect((await x.admin.post(`/accounting/entries/${ids.manual}/reverse`, { date: '2026-01-31', reason: 'Registro duplicado' })).body.error.code).toBe('PERIOD_CLOSED');

    // February is open: the same invoice dated in February goes through
    await x.admin.put(`/sales/invoices/${d.body.id}`, { customerId: ids.customer, branchId: x.branch1, warehouseId: x.wh1, docDate: '2026-02-02', paymentMethod: 'cash', lines: [{ productId: svc, qty: 1, unitPrice: '5' }] });
    expect((await x.admin.post(`/sales/invoices/${d.body.id}/issue`)).body.status).toBe('posted');
    expect((await x.admin.post(`/accounting/periods/${jan.id}/reopen`)).body.status).toBe('open');
  });

  it('re-posting the event history is idempotent', async () => {
    const before = ((await x.admin.get('/accounting/entries?limit=1000')).body as unknown[]).length;
    const r = await x.admin.post('/accounting/repost', { from: '2025-12-01', to: '2027-01-31' });
    expect(r.body).toMatchObject({ entries: 0, failed: [] });
    expect(r.body.events).toBeGreaterThan(10);
    expect(((await x.admin.get('/accounting/entries?limit=1000')).body as unknown[]).length).toBe(before);
  });

  it('rejects posting rules that reference unknown roles', async () => {
    const rule = ((await x.admin.get('/accounting/rules')).body as Array<{ id: string; code: string; name: string; definition: { lines: Array<{ account: string }> } }>).find((r) => r.code === 'SALES_INVOICE')!;
    const broken = { ...rule.definition, lines: [...rule.definition.lines, { side: 'debit', account: 'no_existe', amount: 'total' }] };
    expect((await x.admin.put(`/accounting/rules/${rule.id}`, { name: rule.name, definition: broken })).body.error.code).toBe('VALIDATION');
  });

  it('closes the fiscal year: income and expenses move to the result of the year, and it can be reopened', async () => {
    const years = (await x.admin.get('/accounting/fiscal-years')).body;
    const y = years.find((v: { year: number }) => v.year === 2026);
    const is = (await x.admin.get('/accounting/reports/income-statement?from=2026-01-01&to=2026-12-31')).body;
    const closed = await x.admin.post(`/accounting/fiscal-years/${y.id}/close`);
    expect(closed.body.closingEntryId).toBeTruthy();
    const closing = (await x.admin.get(`/accounting/entries/${closed.body.closingEntryId}`)).body as Entry;
    expect(closing.kind).toBe('closing');
    expect(net(closing.lines)['3.07.01']).toBe(-Number(is.netResult)); // profit credited to equity
    // the income statement of the year still shows the operations (closing entries are excluded)…
    expect((await x.admin.get('/accounting/reports/income-statement?from=2026-01-01&to=2026-12-31')).body.netResult).toBe(is.netResult);
    // …and the balance sheet now carries the result inside equity
    const bs = (await x.admin.get('/accounting/reports/balance-sheet?asOf=2026-12-31')).body;
    expect(bs).toMatchObject({ balanced: true, unclosedResult: '0.00' });
    expect(bs.equity.find((r: { code: string }) => r.code === '3.07.01').amount).toBe(is.netResult);
    const blocked = await x.admin.post('/accounting/entries', { entryDate: '2026-06-30', description: 'Ajuste de junio', post: true, lines: [{ accountId: acc['5.2.02.15'], debit: '1' }, { accountId: acc['1.01.01.03'], credit: '1' }] });
    expect(blocked.body.error.code).toBe('PERIOD_CLOSED');

    await x.admin.post(`/accounting/fiscal-years/${y.id}/reopen`);
    const after = (await x.admin.get('/accounting/reports/balance-sheet?asOf=2026-12-31')).body;
    expect(after).toMatchObject({ balanced: true, unclosedResult: is.netResult });
  });
});
