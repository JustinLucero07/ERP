import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Line { accountCode: string; debit: string; credit: string }
const net = (lines: Line[]) => {
  const m: Record<string, number> = {};
  for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100;
  for (const k of Object.keys(m)) if (m[k] === 0) delete m[k];
  return m;
};

describe('Fase 4 — bancos y cajas: movimientos, pagos y cobros, conciliación', () => {
  let x: Phase2Ctx;
  const ids: Record<string, string> = {};
  let acc: Record<string, string> = {};
  const netOf = async (sourceId: string) => {
    const list = (await x.admin.get(`/accounting/entries?sourceId=${sourceId}`)).body as Array<{ id: string }>;
    const full = await Promise.all(list.map(async (e) => (await x.admin.get(`/accounting/entries/${e.id}`)).body as { lines: Line[] }));
    return net(full.flatMap((e) => e.lines));
  };
  const balance = async (id: string) => Number(((await x.admin.get('/banking/accounts')).body as Array<{ id: string; balance: string }>).find((a) => a.id === id)!.balance);

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Tesorería S.A.');
    acc = Object.fromEntries(((await x.admin.get('/accounting/accounts')).body as Array<{ code: string; id: string }>).map((a) => [a.code, a.id]));
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Cliente Banco', roles: ['customer'] })).body.id;
    ids.supplier = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Proveedor Banco', roles: ['supplier'] })).body.id;
    ids.svc = (await x.admin.post('/inventory/products', { code: 'SRV', name: 'Servicio', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15 })).body.id;
  }, 60_000);
  afterAll(async () => x?.api.close());

  it('creates bank accounts and cash boxes linked to ledger accounts, with opening balances against equity', async () => {
    const bad = await x.admin.post('/banking/accounts', { kind: 'bank', code: 'X', name: 'Mal', glAccountId: acc['4.1.01'] });
    expect(bad.body.error.code).toBe('VALIDATION'); // an income account cannot hold a bank account
    const pich = await x.admin.post('/banking/accounts', { kind: 'bank', code: 'PICH', name: 'Banco Pichincha Cta. Cte.', bankName: 'Banco Pichincha', accountNumber: '2100123456',
      accountType: 'checking', glAccountId: acc['1.01.01.03'], nextCheckNumber: 501, openingBalance: '1000', openingDate: '2026-02-01' });
    expect(pich.status).toBe(201);
    expect(pich.body).toMatchObject({ balance: '1000.00', glAccount: '1.01.01.03 Bancos' });
    ids.pich = pich.body.id;
    const opening = (await x.admin.get(`/banking/movements?bankAccountId=${ids.pich}`)).body[0];
    expect(opening).toMatchObject({ kind: 'opening', amount: '1000.000000' });
    expect(await netOf(opening.id)).toEqual({ '1.01.01.03': 1000, '3.06.03': -1000 });

    // a second bank needs its own ledger account: create it under 1.01.01 and mark it as cash
    const gl = await x.admin.post('/accounting/accounts', { code: '1.01.01.04', name: 'Banco Guayaquil', parentId: acc['1.01.01'], isCash: true });
    expect(gl.body).toMatchObject({ type: 'asset', isPostable: true, isCash: true });
    ids.gye = (await x.admin.post('/banking/accounts', { kind: 'bank', code: 'GYE', name: 'Banco Guayaquil Ahorros', accountType: 'savings', glAccountId: gl.body.id })).body.id;
    ids.box = (await x.admin.post('/banking/accounts', { kind: 'cash', code: 'CAJA1', name: 'Caja matriz', glAccountId: acc['1.01.01.01'] })).body.id;
    expect((await x.admin.get('/banking/accounts')).body).toHaveLength(3);
  });

  it('own movements are accounted against the chosen account; checks take the next number', async () => {
    const fee = await x.admin.post('/banking/movements', { bankAccountId: ids.pich, date: '2026-02-03', kind: 'charge', amount: '2.50', description: 'Comisión mantenimiento', counterpartAccountId: acc['5.2.03.02'] });
    expect(fee.body).toMatchObject({ amount: '-2.500000', kind: 'charge' });
    expect(await netOf(fee.body.id)).toEqual({ '5.2.03.02': 2.5, '1.01.01.03': -2.5 });
    const chk = await x.admin.post('/banking/movements', { bankAccountId: ids.pich, date: '2026-02-04', kind: 'check', amount: '40', description: 'Cheque arriendo de bodega', counterpartAccountId: acc['5.2.02.20'] });
    expect(chk.body).toMatchObject({ checkNumber: '000501', amount: '-40.000000' });
    ids.check = chk.body.id;
    expect(await balance(ids.pich)).toBe(957.5);
  });

  it('transfers between accounts: one balanced entry, two movements, voided together', async () => {
    const t = await x.admin.post('/banking/transfers', { fromBankAccountId: ids.pich, toBankAccountId: ids.gye, date: '2026-02-05', amount: '300' });
    expect(t.status).toBe(201);
    expect(t.body.map((m: { amount: string }) => Number(m.amount)).sort()).toEqual([-300, 300]);
    const transferId = t.body[0].transferId;
    expect(await netOf(transferId)).toEqual({ '1.01.01.04': 300, '1.01.01.03': -300 });
    expect(await balance(ids.gye)).toBe(300);
    const voided = await x.admin.post(`/banking/movements/${t.body[0].id}/void`, { reason: 'Cuenta equivocada' });
    expect(voided.body.status).toBe('voided');
    expect(await balance(ids.gye)).toBe(0);
    expect(await netOf(transferId)).toEqual({});
    await x.admin.post('/banking/transfers', { fromBankAccountId: ids.pich, toBankAccountId: ids.gye, date: '2026-02-06', amount: '200' });
  });

  it('collections and supplier payments land in the chosen account and post to its ledger account', async () => {
    const d = await x.admin.post('/sales/invoices', { customerId: ids.customer, branchId: x.branch1, docDate: '2026-02-07', paymentMethod: 'transfer', lines: [{ productId: ids.svc, qty: 1, unitPrice: '100' }] });
    const inv = (await x.admin.post(`/sales/invoices/${d.body.id}/issue`)).body;
    const col = await x.admin.post('/sales/collections', { customerId: ids.customer, docDate: '2026-02-08', method: 'transfer', reference: 'TRX-9001', amount: '115', bankAccountId: ids.gye,
      allocations: [{ invoiceId: inv.id, amount: '115' }] });
    expect(col.status).toBe(201);
    ids.collection = col.body.id;
    expect(await netOf(col.body.id)).toEqual({ '1.01.01.04': 115, '1.01.02.05': -115 }); // Banco Guayaquil, not the default bank
    expect(await balance(ids.gye)).toBe(315);

    const pay = await x.admin.post('/purchasing/payments', { supplierId: ids.supplier, docDate: '2026-02-09', method: 'cash', amount: '25', bankAccountId: ids.box, allocations: [] });
    expect(pay.status).toBe(201);
    expect(await netOf(pay.body.id)).toEqual({ '2.01.03.01': 25, '1.01.01.01': -25 }); // advance to the supplier from the cash box
    expect(await balance(ids.box)).toBe(-25);

    const other = await x.admin.post('/sales/collections', { customerId: ids.customer, docDate: '2026-02-09', method: 'transfer', amount: '5', bankAccountId: '00000000-0000-7000-8000-000000000000', allocations: [] });
    expect(other.body.error.code).toBe('NOT_FOUND'); // unknown account: the collection is not recorded
  });

  it('reconciles a statement: auto-match, bank-only lines, outstanding items; reconciled movements are locked', async () => {
    // Pichincha book: +1000 opening, −2.50 fee, −40 check 000501, −300/+300 voided transfer, −200 transfer
    const st = await x.admin.post('/banking/statements', { bankAccountId: ids.pich, periodFrom: '2026-02-01', periodTo: '2026-02-28', openingBalance: '1000', closingBalance: '792.30', lines: [
      { date: '2026-02-03', description: 'COMISION MANTENIMIENTO', amount: '-2.50' },
      { date: '2026-02-06', description: 'TRANSFERENCIA A BANCO GUAYAQUIL', amount: '-200' },
      { date: '2026-02-28', description: 'IVA COMISIONES', amount: '-5.20' },
    ] });
    expect(st.status).toBe(201);
    expect(st.body.lines.filter((l: { movementId: string | null }) => l.movementId)).toHaveLength(2);
    expect(st.body.outstanding.map((m: { id: string }) => m.id)).toEqual([ids.check]); // the check has not been cashed yet
    expect(st.body.summary).toMatchObject({ unmatchedLines: 1, outstandingTotal: '-40.00', canClose: false });
    expect((await x.admin.post(`/banking/statements/${st.body.id}/close`)).body.error.code).toBe('RECONCILIATION_DIFFERENCE');

    const line = st.body.lines.find((l: { movementId: string | null }) => !l.movementId);
    const fixed = await x.admin.post(`/banking/statements/${st.body.id}/lines/${line.id}/create-movement`, { kind: 'charge', counterpartAccountId: acc['5.2.03.02'] });
    expect(fixed.body.summary).toMatchObject({ unmatchedLines: 0, difference: '0.00', canClose: true, statementBalance: '792.30', adjustedBookBalance: '792.30' });
    const closed = await x.admin.post(`/banking/statements/${st.body.id}/close`);
    expect(closed.body.status).toBe('reconciled');

    const fee = (await x.admin.get(`/banking/movements?bankAccountId=${ids.pich}`)).body.find((m: { kind: string; amount: string }) => m.kind === 'charge' && m.amount === '-2.500000');
    expect((await x.admin.post(`/banking/movements/${fee.id}/void`, { reason: 'Error' })).body.error.code).toBe('RECONCILED');
    expect((await x.admin.post('/banking/statements', { bankAccountId: ids.pich, periodFrom: '2026-02-15', periodTo: '2026-03-31', openingBalance: '792.30', closingBalance: '792.30', lines: [] })).body.error.code)
      .toBe('STATEMENT_OVERLAP');
    // the next month starts where the reconciled one ended; the check clears in March
    const mar = await x.admin.post('/banking/statements', { bankAccountId: ids.pich, periodFrom: '2026-03-01', periodTo: '2026-03-31', openingBalance: '792.30', closingBalance: '752.30',
      lines: [{ date: '2026-03-02', description: 'CHEQUE 000501', amount: '-40' }] });
    expect(mar.body.summary).toMatchObject({ unmatchedLines: 0, difference: '0.00', canClose: true });
  });

  it('voiding a collection voids its bank movement and reverses its entry', async () => {
    expect((await x.admin.post(`/sales/collections/${ids.collection}/void`, { reason: 'Transferencia rechazada' })).body.status).toBe('voided');
    expect(await balance(ids.gye)).toBe(200);
    expect(await netOf(ids.collection)).toEqual({});
    const cf = (await x.admin.get('/accounting/reports/cash-flow?from=2026-02-01&to=2026-02-28')).body;
    expect(cf.reconciles).toBe(true);
    // Pichincha 752.30 (book, incl. the uncleared check) + Guayaquil 315 (the reversal of the collection is dated today) − 25 cash box
    expect(cf.closing).toBe('1042.30');
  });
});
