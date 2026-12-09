import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installedModules } from '../../apps/api/src/installed-modules.js';
import { startWorker, type RunningWorker } from '../../apps/worker/src/worker.js';
import { selfSignedP12, SriSimulator } from '../../localization/ec/src/index.js';
import { xsdErrors } from '../../localization/ec/src/sri/xsd.testkit.js';
import { ownerQuery, testConfig, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

interface Edoc { id: string; status: string; docType: string; number: string; accessKey: string; annulmentStatus: string | null; annulmentDeadline: string | null }

const PROVIDER_RUC = '1792146739001';
/** Today in Ecuador: authorized documents can only be annulled until the 7th of the next month, so the flow runs on today's date. */
const TODAY = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const [YEAR, MONTH] = [Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7))];
const ATS = `AT${String(MONTH).padStart(2, '0')}${YEAR}`;
const NEXT_7 = MONTH === 12 ? `${YEAR + 1}-01-07` : `${YEAR}-${String(MONTH + 1).padStart(2, '0')}-07`;

describe('Fase 9a — SRI al día: ND, guía de remisión, liquidación de compra, anulaciones, ATS, RDEP y 103/104', () => {
  const sim = new SriSimulator(() => true);
  let x: Phase2Ctx;
  let worker: RunningWorker;
  const ids: Record<string, string> = {};

  const edocFor = async (sourceId: string, sourceEntity?: string): Promise<Edoc | undefined> =>
    (await x.admin.get(`/ec/documents?sourceId=${sourceId}${sourceEntity ? `&sourceEntity=${sourceEntity}` : ''}`)).body[0];
  async function waitFor(sourceId: string, status: string, sourceEntity?: string, ms = 20_000): Promise<Edoc> {
    const until = Date.now() + ms;
    for (;;) {
      const d = await edocFor(sourceId, sourceEntity);
      if (d?.status === status) return (await x.admin.get(`/ec/documents/${d.id}`)).body;
      if (Date.now() > until) throw new Error(`timeout esperando ${status}: ${JSON.stringify(d)}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  const xmlOf = async (id: string) => (await x.admin.raw('GET', `/ec/documents/${id}/xml`)).bytes.toString('utf8');
  const sell = async (customerId: string, docDate: string, qty = 10) => {
    const inv = await x.admin.post('/sales/invoices', { customerId, branchId: x.branch1, warehouseId: x.wh1, docDate, paymentMethod: 'credit', paymentTermsDays: 30,
      lines: [{ productId: ids.product, qty, unitPrice: '10' }] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const issued = await x.admin.post(`/sales/invoices/${inv.body.id}/issue`);
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    return issued.body;
  };

  beforeAll(async () => {
    await sim.start();
    const env = { SRI_BASE_URL: sim.url, SRI_SOFTWARE_PROVIDER_RUC: PROVIDER_RUC };
    x = await phase2Company(VALID.rucFactory, 'Comercial Andina S.A.', env);
    worker = await startWorker(testConfig(env), installedModules, { relayIntervalMs: 50 });
    await x.admin.put('/ec/certificate', { p12Base64: selfSignedP12('clave-segura', { cn: 'COMERCIAL ANDINA SA' }).toString('base64'), password: 'clave-segura' });

    const cust = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Ferretería López Cía. Ltda.', roles: ['customer'],
      email: 'compras@lopez.test', addresses: [{ line1: 'Av. Amazonas N24-03, Quito', isDefault: true }] });
    const fc = await x.admin.post('/parties', { kind: 'person', idType: 'final_consumer', idNumber: '9999999999999', legalName: 'CONSUMIDOR FINAL', roles: ['customer'] });
    const farmer = await x.admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Quinde Mora José Luis', roles: ['supplier'] });
    const sup = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucSupplier, legalName: 'Insumos del Pacífico S.A.', roles: ['supplier'] });
    ids.customer = cust.body.id; ids.fc = fc.body.id; ids.farmer = farmer.body.id; ids.supplier = sup.body.id;
    const p = await x.admin.post('/inventory/products', { code: 'CEM-50', name: 'Cemento tipo I 50 kg', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '10',
      custom: { sri_aux_code: 'F010401' } });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    ids.product = p.body.id;
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-03-01', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 500, unitCost: '6' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
  }, 90_000);
  afterAll(async () => { await worker?.stop(); await x?.api.close(); await sim.stop(); });

  it('every electronic document carries the RUC of the system provider and the product\'s SRI auxiliary code', async () => {
    const inv = await sell(ids.customer, TODAY);
    ids.invoice = inv.id;
    const doc = await waitFor(inv.id, 'authorized');
    const xml = await xmlOf(doc.id);
    expect(xml).toContain(`<campoAdicional nombre="RUC Proveedor">${PROVIDER_RUC}</campoAdicional>`);
    expect(xml).toContain('<codigoAuxiliar>F010401</codigoAuxiliar>');
  });

  it('debit note: raises the invoice balance, posts receivable/other income/VAT and is authorized as 05; voiding reverses it', async () => {
    const dn = await x.admin.post('/sales/debit-notes', { invoiceId: ids.invoice, docDate: TODAY, reason: 'Intereses por mora', lines: [{ description: 'Intereses de mora marzo', amount: '20' }] });
    expect(dn.status, JSON.stringify(dn.body)).toBe(201);
    expect(dn.body).toMatchObject({ status: 'posted', number: '001-001-000000001', subtotal: '20.000000', taxTotal: '3.000000', total: '23.000000' });
    expect((await x.admin.get(`/sales/invoices/${ids.invoice}`)).body).toMatchObject({ debitedAmount: '23.000000', balance: '138.000000' });
    const doc = await waitFor(dn.body.id, 'authorized');
    expect(doc.docType).toBe('05');
    expect(await xmlOf(doc.id)).toContain('<motivo><razon>Intereses de mora marzo</razon><valor>20.00</valor></motivo>');
    const [entry] = await ownerQuery<{ n: number }>("select count(*)::int n from accounting.journal_entry where source_entity = 'sales.debit_note' and source_id = $1", [dn.body.id]);
    expect(entry!.n).toBe(1);
    // an authorized document can only be annulled through the SRI: the ERP tracks the request until the 7th of next month
    const v = await x.admin.post(`/sales/debit-notes/${dn.body.id}/void`, { reason: 'Cargo indebido' });
    expect(v.body.status, JSON.stringify(v.body)).toBe('voided');
    expect((await x.admin.get(`/sales/invoices/${ids.invoice}`)).body.balance).toBe('115.000000');
    const after = (await edocFor(dn.body.id))!;
    expect(after).toMatchObject({ annulmentStatus: 'pending', annulmentDeadline: NEXT_7 });
    const resolved = await x.admin.post(`/ec/documents/${after.id}/annulment`, { status: 'annulled', note: 'Aceptada por el cliente' });
    expect(resolved.body.annulmentStatus).toBe('annulled');
  });

  it('invoices to consumidor final cannot be annulled (Res. NAC-DGERCGC25-00000014)', async () => {
    const inv = await sell(ids.fc, TODAY, 1);
    await waitFor(inv.id, 'authorized');
    const v = await x.admin.post(`/sales/invoices/${inv.id}/void`, { reason: 'Error de digitación' });
    expect(v.body.error.code).toBe('FINAL_CONSUMER_NO_ANNULMENT');
    expect((await x.admin.get(`/sales/invoices/${inv.id}`)).body.status).toBe('posted');
  });

  it('guía de remisión prefilled from the invoice: carrier, plate, recipient with its supporting invoice; authorized as 06', async () => {
    const pre = await x.admin.get(`/ec/waybills/prefill?invoiceId=${ids.invoice}`);
    expect(pre.status, JSON.stringify(pre.body)).toBe(200);
    expect(pre.body.recipients[0]).toMatchObject({ idNumber: VALID.rucCustomer, address: 'Av. Amazonas N24-03, Quito', support: { number: '001-001-000000001', date: TODAY } });
    expect(pre.body.recipients[0].support.authorization).toHaveLength(49);
    const body = { ...pre.body, issueDate: TODAY, startDate: TODAY, endDate: TODAY, departureAddress: 'Bodega central, Km 5 vía Daule',
      carrier: { idType: 'national_id', idNumber: VALID.cedula2, name: 'Transportes Ruiz', plate: 'gbc-1234' } };
    const saved = await x.admin.post('/ec/waybills', body);
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const issued = await x.admin.post(`/ec/waybills/${saved.body.id}/issue`);
    expect(issued.body).toMatchObject({ status: 'posted', number: '001-001-000000001', plate: 'GBC-1234' });
    const doc = await waitFor(saved.body.id, 'authorized');
    expect(doc.docType).toBe('06');
    const xml = await xmlOf(doc.id);
    expect(xml).toContain('<placa>GBC-1234</placa>');
    expect(xml).toContain('<numDocSustento>001-001-000000001</numDocSustento>');
  });

  it('liquidación de compra to a seller without RUC (03) and its withholding cites it as supporting document 03', async () => {
    const taxes = (await x.admin.get('/taxes')).body as Array<{ id: string; code: string; rate: string }>;
    const ret = (c: string) => taxes.find((t) => t.code === c)!;
    expect(ret('RET-312').rate).toBe('2.000000'); // catálogo ATS 06/08/2026
    expect(ret('RET-3440').rate).toBe('3.000000');
    const withRuc = await x.admin.post('/purchasing/invoices', { docKind: 'purchase_settlement', supplierId: ids.supplier, branchId: x.branch1, docDate: TODAY,
      lines: [{ description: 'x', qty: 1, unitPrice: '1', taxId: x.iva0 }] });
    expect(withRuc.body.error.code).toBe('SETTLEMENT_SUPPLIER');
    const lc = await x.admin.post('/purchasing/invoices', { docKind: 'purchase_settlement', supplierId: ids.farmer, branchId: x.branch1, docDate: TODAY,
      lines: [{ description: 'Maíz amarillo duro (quintal)', qty: 12, unitPrice: '20', taxId: x.iva0 }], withholdings: [{ taxId: ret('RET-311').id }] });
    expect(lc.status, JSON.stringify(lc.body)).toBe(201);
    const posted = await x.admin.post(`/purchasing/invoices/${lc.body.id}/post`);
    expect(posted.body, JSON.stringify(posted.body)).toMatchObject({ status: 'posted', supplierNumber: '001-001-000000001', withholdingTotal: '7.200000' });
    ids.settlement = lc.body.id;
    const doc = await waitFor(lc.body.id, 'authorized', 'purchasing.purchase_settlement');
    expect(doc.docType).toBe('03');
    const wh = await waitFor(lc.body.id, 'authorized', 'purchasing.withholding');
    const whXml = await xmlOf(wh.id);
    expect(whXml).toContain('<codDocSustento>03</codDocSustento>');
    expect(whXml).toContain(`<numAutDocSustento>${doc.accessKey}</numAutDocSustento>`);
    expect(whXml).toContain('<codigoRetencion>311</codigoRetencion>');
  });

  it('ATS of the month: valid against at.xsd, zipped as AT032026.zip; 103/104 support figures', async () => {
    const pur = await x.admin.post('/purchasing/invoices', { supplierId: ids.supplier, branchId: x.branch1, supplierNumber: '001-002-000004567', authorization: '1503202601179502911300120010020000045671234567811',
      docDate: TODAY, lines: [{ description: 'Sacos de polipropileno', qty: 100, unitPrice: '10', taxId: x.iva15 }], withholdings: [{ taxId: (await x.admin.get('/taxes')).body.find((t: { code: string }) => t.code === 'RET-312').id }] });
    await x.admin.post(`/purchasing/invoices/${pur.body.id}/post`);
    const summary = await x.admin.get(`/ec/filings/ats?year=${YEAR}&month=${MONTH}`);
    expect(summary.status, JSON.stringify(summary.body)).toBe(200);
    expect(summary.body, JSON.stringify(summary.body)).toMatchObject({ fileName: ATS, summary: { purchases: 2, incomeWithheld: '27.20', purchasesVat: '150.00' } });
    const zip = await x.admin.raw('GET', `/ec/filings/ats/file?year=${YEAR}&month=${MONTH}`);
    expect(zip.headers.get('content-disposition')).toContain(`${ATS}.zip`);
    const files = unzipSync(new Uint8Array(zip.bytes));
    const xml = strFromU8(files[`${ATS}.xml`]!);
    expect(await xsdErrors(xml, 'ats')).toEqual([]);
    expect(xml).toContain('<tipoComprobante>03</tipoComprobante>');
    expect(xml).toContain('<detalleAnulados><tipoComprobante>05</tipoComprobante>');   // the annulled debit note
    const decl = (await x.admin.get(`/ec/filings/declarations?year=${YEAR}&month=${MONTH}`)).body;
    expect(decl.form103.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: '311', base: '240.00', withheld: '7.20' }), expect.objectContaining({ code: '312', base: '1000.00', withheld: '20.00' }),
    ]));
    expect(decl.form104.purchasesVat).toBe('150.00');
  });

  it('RDEP without payroll runs is still a valid (empty) annex', async () => {
    const f = await x.admin.raw('GET', '/ec/filings/rdep/file?year=2026');
    expect(f.status).toBe(200);
    expect(await xsdErrors(f.bytes.toString('utf8'), 'rdep')).toEqual([]);
  });
});
