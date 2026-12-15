import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAccessKey } from '../../localization/ec/src/sri/access-key.js';
import { buildInvoiceXml, type Issuer, type SalesDocInput, type SnapshotTax } from '../../localization/ec/src/sri/documents.js';
import { SriSimulator } from '../../localization/ec/src/index.js';
import { VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

const TODAY = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const SUPPLIER: Issuer = {
  ruc: VALID.rucSupplier, legalName: 'Proveedora Electrónica S.A.', tradeName: 'ProveElec', headOfficeAddress: 'Av. Amazonas 100, Quito', environment: '1',
  obligadoContabilidad: true, contribuyenteEspecial: null, rimpe: 'none', agenteRetencion: null, granContribuyente: null, softwareProviderRuc: null,
};
const IVA = (base: string, amount: string): SnapshotTax => ({ code: 'IVA15', kind: 'vat', rate: '15', base, amount, locData: { sri: { codigo: '2', codigoPorcentaje: '4' } } });

/** An invoice the supplier issued to our company: two lines, one with our product code, one with the supplier's own code. */
function supplierInvoice(seq: number, buyer: string) {
  const sale: SalesDocInput = {
    number: `001-002-${String(seq).padStart(9, '0')}`, date: TODAY, total: '57.50', subtotal: '50', discount: '0', currency: 'USD', branch: { address: 'Quito' },
    customer: { idType: 'tax_id', idNumber: buyer, legalName: 'Electrónica Recibida S.A.', email: null, address: 'Guayaquil' },
    lines: [
      { code: 'GUANTE', auxCode: null, description: 'Guantes de nitrilo (caja)', qty: '2', unitPrice: '10', discount: '0', subtotal: '20', taxes: [IVA('20', '3')] },
      { code: 'PV-777', auxCode: null, description: 'Mascarilla N95 (proveedor)', qty: '3', unitPrice: '10', discount: '0', subtotal: '30', taxes: [IVA('30', '4.5')] },
    ],
    taxes: [IVA('50', '7.5')], payments: [{ method: 'credit', amount: '57.50', termDays: 30 }], modifies: null, reason: null, additionalInfo: {},
  };
  const key = buildAccessKey({ date: TODAY, docType: '01', ruc: VALID.rucSupplier, environment: '1', establishment: '001', emissionPoint: '002', sequential: String(seq), numericCode: '87654321' });
  return { key, xml: buildInvoiceXml(SUPPLIER, sale, key, { establishment: '001', emissionPoint: '002', sequential: String(seq).padStart(9, '0') }) };
}

describe('Fase 10c — compras desde el comprobante electrónico, comprobantes recibidos y dictado', () => {
  const sim = new SriSimulator(() => true);
  let x: Phase2Ctx;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await sim.start();
    x = await phase2Company(VALID.rucFactory, 'Electrónica Recibida S.A.', { SRI_BASE_URL: sim.url });
    ids.glove = (await x.admin.post('/inventory/products', { code: 'GUANTE', name: 'Guantes de nitrilo', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '12' })).body.id;
    ids.mask = (await x.admin.post('/inventory/products', { code: 'MASC-N95', name: 'Mascarilla N95', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '15' })).body.id;
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Ferretería Dictada S.A.', roles: ['customer'] })).body.id;
  }, 120_000);
  afterAll(async () => { await x?.api.close(); await sim.stop(); });

  it('from the XML file: supplier created, our product paired by code, VAT by rate, a draft with the access key', async () => {
    const { key, xml } = supplierInvoice(1, VALID.rucFactory);
    const r = await x.admin.post('/purchasing/invoices/from-electronic', { xml });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ supplier: { name: 'Proveedora Electrónica S.A.', created: true }, matched: 1, lines: 2, documentTotal: 57.5 });
    expect(r.body.warnings.map((w: { message: string }) => w.message).join(' ')).toMatch(/1 de 2 líneas no se emparejaron/);
    const inv = (await x.admin.get(`/purchasing/invoices/${r.body.invoiceId}`)).body;
    expect(inv).toMatchObject({ status: 'draft', supplierNumber: '001-002-000000001', authorization: key, docDate: TODAY, total: '57.500000' });
    expect(inv.lines.map((l: { productId: string | null; taxId: string }) => [l.productId, l.taxId])).toEqual([[ids.glove, x.iva15], [null, x.iva15]]);
    ids.first = r.body.invoiceId;
    // the same invoice again: refused, pointing to the registered one
    const dup = await x.admin.post('/purchasing/invoices/from-electronic', { xml });
    expect(dup.body.error).toMatchObject({ code: 'DUPLICATE_PURCHASE', details: { invoiceId: ids.first } });
  });

  it('pairs are remembered: once the user assigns the product and posts, the next invoice comes fully matched', async () => {
    const inv = (await x.admin.get(`/purchasing/invoices/${ids.first}`)).body;
    const lines = inv.lines.map((l: Record<string, unknown>, i: number) => ({
      productId: i === 1 ? ids.mask : l.productId, uomId: x.uom.UND, description: l.description, qty: l.qty, unitPrice: l.unitPrice, taxId: l.taxId, supplierCode: l.supplierCode,
    }));
    expect((await x.admin.put(`/purchasing/invoices/${ids.first}`, { supplierId: inv.supplierId, branchId: inv.branchId, supplierNumber: inv.supplierNumber, authorization: inv.authorization, docDate: inv.docDate, lines })).status).toBe(200);
    const posted = await x.admin.post(`/purchasing/invoices/${ids.first}/post`);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    const next = supplierInvoice(2, VALID.rucFactory);
    sim.received.set(next.key, { xml: next.xml, authorized: true, queries: 0 }); // what the supplier sent to the SRI
    const r = await x.admin.post('/purchasing/invoices/from-electronic', { accessKey: next.key });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ matched: 2, lines: 2, supplier: { created: false } });
    ids.second = r.body.invoiceId;
  });

  it('from the access key: check digit, SRI not found / not authorized, invoice issued to another RUC', async () => {
    const { key } = supplierInvoice(3, VALID.rucFactory);
    const typo = `${key.slice(0, 40)}${key[40] === '9' ? '8' : '9'}${key.slice(41)}`;
    expect((await x.admin.post('/purchasing/invoices/from-electronic', { accessKey: typo })).body.error.message).toMatch(/dígito verificador/);
    expect((await x.admin.post('/purchasing/invoices/from-electronic', { accessKey: key })).body.error.code).toBe('EDOC_NOT_FOUND');
    const other = supplierInvoice(4, VALID.rucOptics);
    sim.received.set(other.key, { xml: other.xml, authorized: false, queries: 0 });
    expect((await x.admin.post('/purchasing/invoices/from-electronic', { accessKey: other.key })).body.error.code).toBe('EDOC_NOT_AUTHORIZED');
    sim.received.set(other.key, { xml: other.xml, authorized: true, queries: 0 });
    const r = await x.admin.post('/purchasing/invoices/from-electronic', { accessKey: other.key });
    expect(r.body.warnings[0].message).toMatch(new RegExp(`emitida a ${VALID.rucOptics}`));
    sim.down = true;
    expect((await x.admin.post('/purchasing/invoices/from-electronic', { accessKey: supplierInvoice(5, VALID.rucFactory).key })).body.error.code).toBe('SRI_UNAVAILABLE');
    sim.down = false;
    // the preview reads without creating anything
    const pv = await x.admin.post('/purchasing/electronic/preview', { accessKey: other.key });
    expect(pv.body).toMatchObject({ number: '001-002-000000004', supplier: { idNumber: VALID.rucSupplier }, total: 57.5 });
  });

  it('received documents report: registered, missing and other types, from the SRI text', async () => {
    const missing = supplierInvoice(9, VALID.rucFactory);
    const wh = buildAccessKey({ date: TODAY, docType: '07', ruc: VALID.rucCustomer, environment: '1', establishment: '001', emissionPoint: '001', sequential: '5', numericCode: '11112222' });
    const report = [
      'COMPROBANTE\tSERIE_COMPROBANTE\tRUC_EMISOR\tRAZON_SOCIAL_EMISOR\tFECHA_EMISION\tCLAVE_ACCESO\tIMPORTE_TOTAL',
      `Factura\t001-002-000000002\t${VALID.rucSupplier}\tPROVEEDORA ELECTRONICA S.A.\t${TODAY}\t${supplierInvoice(2, VALID.rucFactory).key}\t57.50`,
      `Factura\t001-002-000000009\t${VALID.rucSupplier}\tPROVEEDORA ELECTRONICA S.A.\t${TODAY}\t${missing.key}\t99.99`,
      `Comprobante de Retención\t001-001-000000005\t${VALID.rucCustomer}\tFERRETERIA\t${TODAY}\t${wh}\t3.00`,
    ].join('\n');
    expect((await x.admin.post(`/purchasing/invoices/${ids.second}/post`)).status).toBe(200); // drafts do not count: not declared yet
    const r = (await x.admin.post('/ec/received/compare', { text: report })).body;
    expect(r.summary).toEqual({ total: 3, registered: 1, missing: 1, other: 1, invalid: 0 });
    expect(r.rows[0]).toMatchObject({ status: 'missing', number: '001-002-000000009', total: 99.99, supplierName: 'PROVEEDORA ELECTRONICA S.A.' });
    expect(r.rows.find((x: { status: string }) => x.status === 'registered')).toMatchObject({ invoiceId: ids.second });
    expect(r.rows.find((x: { docType: string }) => x.docType === '07').note).toMatch(/regístrela como cobro/);
    expect((await x.admin.post('/ec/received/compare', { text: 'sin claves '.repeat(10) })).status).toBe(400);
  });

  it('dictation without the AI model: rules read customer, items and terms; search resolves them', async () => {
    const r = (await x.admin.post('/assistant/draft', { text: 'Factúrale a Ferretería Dictada 4 guantes a 11,50 y 2 mascarillas, a crédito 30 días' })).body;
    expect(r).toMatchObject({ source: 'reglas', paymentTermsDays: 30, customer: { query: 'Ferretería Dictada', match: { id: ids.customer } } });
    expect(r.lines).toEqual([
      expect.objectContaining({ query: 'guantes', qty: 4, unitPrice: 11.5, match: expect.objectContaining({ id: ids.glove }) }),
      expect.objectContaining({ query: 'mascarillas', qty: 2, unitPrice: null, match: expect.objectContaining({ id: ids.mask }) }),
    ]);
    const vague = (await x.admin.post('/assistant/draft', { text: 'hola, ¿qué tal?' })).body;
    expect(vague.warnings.join(' ')).toMatch(/No se entendieron productos/);
  });
});
