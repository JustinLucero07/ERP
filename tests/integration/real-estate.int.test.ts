import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

describe('Fase 6b — inmobiliaria: arriendos con garantía e incremento, ventas en cuotas, cobranza, mora y mantenimiento', () => {
  let x: Phase2Ctx;
  const ids: Record<string, string> = {};
  const svc = async (code: string, name: string, tax: string) => (await x.admin.post('/inventory/products', { code, name, type: 'service', baseUomId: x.uom.UND, saleTaxId: tax })).body.id as string;

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Inmobiliaria Los Ceibos S.A.');
    ids.rent = await svc('ARR', 'Arriendo de vivienda', x.iva0);
    ids.late = await svc('MORA', 'Recargo por mora', x.iva0);
    ids.home = await svc('VTA', 'Venta de inmueble', x.iva0);
    ids.interest = await svc('INT', 'Intereses de financiamiento', x.iva0);
    ids.repair = await svc('MANT', 'Reparaciones a cargo del inquilino', x.iva15);
    ids.tenant = (await x.admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Lucía Andrade', roles: ['customer'] })).body.id;
    const buyer = await x.admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula2, legalName: 'Marco Vélez', roles: ['other'] });
    expect(buyer.status, JSON.stringify(buyer.body)).toBe(201);
    ids.buyer = buyer.body.id;
    ids.plumber = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Gasfitería Rápida', roles: ['supplier'], email: 'g@test.local' })).body.id;
  }, 60_000);
  afterAll(async () => x?.api.close());

  it('organizes properties in buildings', async () => {
    const b = await x.admin.post('/real-estate/properties', { code: 'ED-CEIBOS', name: 'Edificio Los Ceibos', kind: 'building', address: 'Av. Los Ceibos 300' });
    ids.building = b.body.id;
    const apt = await x.admin.post('/real-estate/properties', { code: 'CB-301', name: 'Departamento 301', kind: 'apartment', parentId: ids.building, area: '95', bedrooms: 3, bathrooms: '2', rentPrice: '800' });
    expect(apt.status).toBe(201);
    ids.apt = apt.body.id;
    expect((await x.admin.post('/real-estate/properties', { code: 'X', name: 'Mal', kind: 'house', parentId: ids.apt })).body.error.code).toBe('VALIDATION');
    ids.house = (await x.admin.post('/real-estate/properties', { code: 'CS-12', name: 'Casa 12 Urb. Las Palmas', kind: 'house', area: '180', listPrice: '60000' })).body.id;
    expect((await x.admin.get(`/real-estate/properties?parentId=${ids.building}`)).body.map((p: { code: string }) => p.code)).toEqual(['CB-301']);
  });

  it('activates a lease with the yearly increase and collects the deposit as a credit in favor of the tenant', async () => {
    const l = await x.admin.post('/real-estate/leases', { propertyId: ids.apt, tenantId: ids.tenant, startDate: '2026-01-15', endDate: '2027-02-28', rent: '800', billingProductId: ids.rent,
      depositAmount: '1600', increasePct: '5', lateFeePct: '2', lateGraceDays: 5, lateFeeProductId: ids.late });
    expect(l.status).toBe(201);
    expect(l.body).toMatchObject({ number: 'ARR-00001', status: 'draft', tenantName: 'Lucía Andrade' });
    expect(l.body.installments).toHaveLength(14);
    expect(l.body.installments[12]).toMatchObject({ dueDate: '2027-01-15', amount: '840.00' });
    expect(l.body.installments[13]).toMatchObject({ periodEnd: '2027-02-28', amount: '420.00' });
    ids.lease = l.body.id;
    expect((await x.admin.post(`/real-estate/leases/${ids.lease}/deposit`, { date: '2026-01-10', method: 'cash' })).body.error.code).toBe('NOT_ACTIVE');
    expect((await x.admin.post(`/real-estate/leases/${ids.lease}/activate`)).body.status).toBe('active');
    expect((await x.admin.get(`/real-estate/properties/${ids.apt}`)).body.status).toBe('rented');
    const other = (await x.admin.post('/real-estate/leases', { propertyId: ids.apt, tenantId: ids.tenant, startDate: '2026-03-01', endDate: '2026-12-31', rent: '700', billingProductId: ids.rent })).body.id;
    expect((await x.admin.post(`/real-estate/leases/${other}/activate`)).body.error.code).toBe('PROPERTY_NOT_AVAILABLE');
    const dep = await x.admin.post(`/real-estate/leases/${ids.lease}/deposit`, { date: '2026-01-10', method: 'transfer', reference: 'TRX-1' });
    expect(dep.body).toMatchObject({ depositCollectedAt: '2026-01-10' });
    expect((await x.admin.get(`/sales/collections/${dep.body.depositCollectionId}`)).body).toMatchObject({ amount: '1600.000000', unallocated: '1600.000000' });
    expect((await x.admin.post(`/real-estate/leases/${ids.lease}/deposit`, { date: '2026-01-10', method: 'cash' })).body.error.code).toBe('ALREADY_COLLECTED');
  });

  it('bills due installments once, applies payments to the oldest and charges late fees after the grace days', async () => {
    const run = await x.admin.post('/real-estate/billing/run', { date: '2026-03-01' });
    expect(run.body.map((r: { seq: number; total: string }) => [r.seq, r.total])).toEqual([[1, '800.000000'], [2, '800.000000']]);
    expect((await x.admin.post('/real-estate/billing/run', { date: '2026-03-01' })).body).toEqual([]);  // idempotent
    const pay = await x.admin.post('/real-estate/collections', { contractKind: 'lease', contractId: ids.lease, docDate: '2026-03-02', method: 'transfer', amount: '1000' });
    expect(pay.body.applied.map((a: { amount: string }) => a.amount)).toEqual(['800.00', '200.00']);
    const fees = await x.admin.post('/real-estate/late-fees/run', { date: '2026-03-10' });
    // installment 2 (due 15 Feb) owes 600 → 2 % = 12.00 ; installment 1 is paid
    expect(fees.body).toEqual([expect.objectContaining({ contract: 'ARR-00001', seq: 2, fee: '12.00' })]);
    expect((await x.admin.post('/real-estate/late-fees/run', { date: '2026-03-20' })).body).toEqual([]);
    const ar = (await x.admin.get('/real-estate/reports/arrears?asOf=2026-03-10')).body;
    expect(ar.rows).toEqual([expect.objectContaining({ contract: 'ARR-00001', party: 'Lucía Andrade', seq: 2, balance: '600.000000', days: 23, bucket: 'd1_30', lateFeeInvoiced: true })]);
    const lease = (await x.admin.get(`/real-estate/leases/${ids.lease}`)).body;
    expect(lease.installments.slice(0, 3).map((i: { status: string; balance: string }) => [i.status, i.balance])).toEqual([['invoiced', '0.00'], ['invoiced', '600.00'], ['pending', '800.00']]);
  });

  it('sells a house on installments with French amortization (property sold, buyer becomes customer)', async () => {
    const s = await x.admin.post('/real-estate/sales', { propertyId: ids.house, buyerId: ids.buyer, contractDate: '2026-04-01', price: '60000', downPayment: '12000', installments: 12,
      annualRate: '10', firstDueDate: '2026-05-05', billingProductId: ids.home, interestProductId: ids.interest });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ number: 'VTA-00001', totalInterest: '2639.56' });
    expect(s.body.installmentsList[1]).toMatchObject({ amount: '4219.96', interest: '400.00' });
    ids.sale = s.body.id;
    expect((await x.admin.post('/real-estate/sales', { propertyId: ids.house, buyerId: ids.buyer, contractDate: '2026-04-01', price: '1000', installments: 2, annualRate: '10',
      firstDueDate: '2026-05-01', billingProductId: ids.home })).body.error.details.issues[0].path).toBe('interestProductId');
    expect((await x.admin.post(`/real-estate/sales/${ids.sale}/activate`)).body.status).toBe('active');
    expect((await x.admin.get(`/real-estate/properties/${ids.house}`)).body.status).toBe('sold');
    expect((await x.admin.get(`/parties/${ids.buyer}`)).body.roles).toContain('customer');
    const run = (await x.admin.post('/real-estate/billing/run', { date: '2026-05-05' })).body as Array<{ contract: string; seq: number; total: string }>;
    // down payment + first installment (principal and interest lines) + two more months of rent
    expect(run.filter((r) => r.contract === 'VTA-00001').map((r) => [r.seq, r.total])).toEqual([[0, '12000.000000'], [1, '4219.960000']]);
    expect(run.filter((r) => r.contract === 'ARR-00001').map((r) => r.seq)).toEqual([3, 4]);
    expect((await x.admin.post(`/real-estate/sales/${ids.sale}/cancel`, { reason: 'Desistimiento' })).body.error.code).toBe('HAS_INVOICES');
  });

  it('bills a repair to the tenant and reports occupancy and income per property', async () => {
    const m = await x.admin.post('/real-estate/maintenance', { propertyId: ids.apt, title: 'Fuga en el lavamanos del baño principal', priority: 'high', supplierPartyId: ids.plumber, chargeTo: 'tenant' });
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({ number: 'MNT-00001', leaseId: ids.lease, status: 'open' });
    expect((await x.admin.post(`/real-estate/maintenance/${m.body.id}/charge`, { productId: ids.repair })).body.error.code).toBe('NOT_DONE');
    await x.admin.post(`/real-estate/maintenance/${m.body.id}/status`, { status: 'done', completedDate: '2026-05-06', cost: '40' });
    const ch = await x.admin.post(`/real-estate/maintenance/${m.body.id}/charge`, { productId: ids.repair, date: '2026-05-06' });
    expect(ch.body.invoiceNumber).toBeTruthy();
    const occ = (await x.admin.get('/real-estate/reports/occupancy')).body;
    expect(occ).toMatchObject({ units: 2, rented: 1, sold: 1, occupancyPct: 100 });
    const inc = (await x.admin.get('/real-estate/reports/income?from=2026-01-01&to=2026-12-31')).body;
    expect(inc.find((r: { code: string }) => r.code === 'CB-301')).toMatchObject({ billed: '3252.00', collected: '1000.00' }); // 4 × 800 + 12 fee + 40 repair
  });

  it('renews the lease in one step: same tenant and terms, last rent plus the increase, deposit carried over', async () => {
    const r = await x.admin.post(`/real-estate/leases/${ids.lease}/renew`, { months: 12, increasePct: '3' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'active', startDate: '2027-03-01', endDate: '2028-02-29', rent: '865.200000', renewedFromId: ids.lease, tenantName: 'Lucía Andrade' });
    expect(r.body.depositCollectionId).toBeTruthy();
    expect(r.body.installments).toHaveLength(12);
    expect((await x.admin.post(`/real-estate/leases/${ids.lease}/renew`, {})).body.error.code).toBe('ALREADY_RENEWED');
    ids.renewal = r.body.id;
  });

  it('ending one of two active contracts of a property keeps it rented', async () => {
    expect((await x.admin.post(`/real-estate/leases/${ids.renewal}/terminate`, { date: '2027-03-01', reason: 'El inquilino no seguirá' })).body.status).toBe('terminated');
    expect((await x.admin.get(`/real-estate/properties/${ids.apt}`)).body.status).toBe('rented'); // the original lease is still active
  });

  it('terminates the lease early: future installments are cancelled and the unit is available again', async () => {
    const t = await x.admin.post(`/real-estate/leases/${ids.lease}/terminate`, { date: '2026-06-30', reason: 'Traslado laboral del inquilino' });
    expect(t.body.status).toBe('terminated');
    expect(t.body.installments.filter((i: { status: string }) => i.status === 'cancelled')).toHaveLength(8);  // July 2026 … Feb 2027
    expect((await x.admin.get(`/real-estate/properties/${ids.apt}`)).body.status).toBe('available');
  });
});
