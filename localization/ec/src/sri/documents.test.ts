import { describe, expect, it } from 'vitest';
import { buildCreditNoteXml, buildDebitNoteXml, buildInvoiceXml, buildPurchaseSettlementXml, buildWaybillXml, buildWithholdingXml, type Issuer, type SalesDocInput, type SnapshotTax } from './documents.js';
import { xsdErrors } from './xsd.testkit.js';

export const ISSUER: Issuer = {
  ruc: '0992547812001', legalName: 'Química Andina S.A.', tradeName: 'QuimAndina', headOfficeAddress: 'Av. 9 de Octubre 100, Guayaquil', environment: '1',
  obligadoContabilidad: true, contribuyenteEspecial: null, rimpe: 'none', agenteRetencion: '1', granContribuyente: null, softwareProviderRuc: '1792146739001',
};
export const KEY = '0912202601099254781200110010010000000011234567811';
export const N = { establishment: '001', emissionPoint: '001', sequential: '000000001' };
export const IVA15: SnapshotTax = { code: 'IVA15', kind: 'vat', rate: '15', base: '100', amount: '15', locData: { sri: { codigo: '2', codigoPorcentaje: '4' } } };

export const SALE: SalesDocInput = {
  number: '001-001-000000001', date: '2026-12-09', total: '115', subtotal: '100', discount: '0', currency: 'USD',
  branch: { address: 'Km 5 vía Daule' },
  customer: { idType: 'tax_id', idNumber: '1790012345001', legalName: 'Ferretería López & Hijos', email: 'compras@lopez.ec', address: 'Quito' },
  lines: [{ code: 'P-001', auxCode: 'F010401', description: 'Cemento <tipo I>', qty: '2', unitPrice: '50', discount: '0', subtotal: '100', taxes: [IVA15] }],
  taxes: [IVA15],
  payments: [{ method: 'credit', amount: '115', termDays: 30 }],
  modifies: null, reason: null,
  additionalInfo: { Email: 'compras@lopez.ec' },
};

describe('SRI XML against the official XSD (ficha técnica 2.34)', () => {
  it('factura 1.1.0, with the RUC of the system provider and the auxiliary code', async () => {
    const xml = buildInvoiceXml(ISSUER, SALE, KEY, N);
    expect(await xsdErrors(xml, 'factura_V1.1.0')).toEqual([]);
    expect(xml).toContain('<campoAdicional nombre="RUC Proveedor">1792146739001</campoAdicional>');
    expect(xml).toContain('<codigoAuxiliar>F010401</codigoAuxiliar>');
    expect(xml).toContain('Ferretería López &amp; Hijos');
  });

  it('nota de crédito 1.1.0 and the "Gran Contribuyente" legend', async () => {
    const xml = buildCreditNoteXml({ ...ISSUER, granContribuyente: 'NAC-GCORIOC20-00000001' },
      { ...SALE, modifies: { number: '001-001-000000001', date: '2026-12-01' }, reason: 'Devolución' }, KEY, N);
    expect(await xsdErrors(xml, 'notaCredito_V1.1.0')).toEqual([]);
    expect(xml).toContain('<campoAdicional nombre="Gran Contribuyente">NAC-GCORIOC20-00000001</campoAdicional>');
  });

  it('nota de débito 1.0.0 (interest for late payment)', async () => {
    const xml = buildDebitNoteXml(ISSUER, { ...SALE, modifies: { number: '001-001-000000001', date: '2026-11-01' }, reason: 'Intereses de mora',
      lines: [{ code: 'S/C', description: 'Intereses por mora noviembre', qty: '1', unitPrice: '100', discount: '0', subtotal: '100', taxes: [IVA15] }] }, KEY, N);
    expect(await xsdErrors(xml, 'notaDebito_V1.0.0')).toEqual([]);
    expect(xml).toContain('<motivo><razon>Intereses por mora noviembre</razon><valor>100.00</valor></motivo>');
  });

  it('guía de remisión 1.1.0 (two recipients, one with its invoice)', async () => {
    const xml = buildWaybillXml(ISSUER, {
      number: '001-001-000000001', date: '2026-12-09', branch: { address: 'Km 5 vía Daule' }, departureAddress: 'Bodega central, Km 5 vía Daule',
      carrier: { idType: 'national_id', idNumber: '0912345678', legalName: 'Transportes Ruiz', email: null, address: null, plate: 'gbc-1234' },
      startDate: '2026-12-09', endDate: '2026-12-10',
      recipients: [
        { idNumber: '1790012345001', name: 'Ferretería López', address: 'Quito, Av. Amazonas', reason: 'Venta', route: 'Guayaquil - Quito',
          support: { number: '001-001-000000001', date: '2026-12-09', authorization: KEY }, lines: [{ code: 'P-001', description: 'Cemento tipo I', qty: '20' }] },
        { idNumber: '0992547812001', name: 'Química Andina (bodega norte)', address: 'Guayaquil norte', reason: 'Traslado entre establecimientos', destinationEstablishment: '002',
          lines: [{ code: 'P-002', auxCode: 'F010401', description: 'Cemento tipo II', qty: '5' }] },
      ],
    }, KEY, N);
    expect(await xsdErrors(xml, 'guiaRemision_V1.1.0')).toEqual([]);
    expect(xml).toContain('<placa>GBC-1234</placa>');
  });

  it('liquidación de compra 1.1.0 to a farmer identified by cédula (rejected for a supplier with RUC)', async () => {
    const IVA0: SnapshotTax = { code: 'IVA0', kind: 'vat', rate: '0', base: '240', amount: '0', locData: { sri: { codigo: '2', codigoPorcentaje: '0' } } };
    const doc = {
      number: '001-001-000000001', date: '2026-12-09', currency: 'USD', branch: { address: null },
      supplier: { idType: 'national_id', idNumber: '0912345678', legalName: 'José Quinde (agricultor)', email: null, address: 'Recinto La Unión, Daule' },
      subtotal: '240', discount: '0', total: '240',
      lines: [{ code: 'MAIZ', description: 'Maíz amarillo duro (quintal)', uom: 'qq', qty: '12', unitPrice: '20', discount: '0', subtotal: '240', taxes: [IVA0] }],
      taxes: [IVA0], payments: [{ method: 'cash', amount: '240', termDays: 0 }],
    };
    const xml = buildPurchaseSettlementXml(ISSUER, doc, KEY, N);
    expect(await xsdErrors(xml, 'liquidacionCompra_V1.1.0')).toEqual([]);
    expect(() => buildPurchaseSettlementXml(ISSUER, { ...doc, supplier: { ...doc.supplier, idType: 'tax_id', idNumber: '0912345678001' } }, KEY, N)).toThrow(/sin RUC/);
  });

  it('comprobante de retención 2.0.0', async () => {
    const xml = buildWithholdingXml(ISSUER, {
      number: '001-001-000000001', date: '2026-12-09', fiscalPeriod: '12/2026', branch: { address: null },
      supplier: { idType: 'tax_id', idNumber: '1790012345001', legalName: 'Proveedor S.A.', email: null, address: null },
      supportDocument: { number: '001-002-000004567', date: '2026-12-08', authorization: '0812202601179001234500120010020000045671234567810', subtotal: '100', total: '115', taxes: [IVA15] },
      withholdings: [
        { code: 'RF312', kind: 'withholding_income', rate: '1.75', base: '100', amount: '1.75', locData: { sri: { codigo: '1', codigoRetencion: '312' } } },
        { code: 'RIVA30', kind: 'withholding_vat', rate: '30', base: '15', amount: '4.5', locData: { sri: { codigo: '2', codigoRetencion: '1' } } },
      ],
    }, KEY, N);
    expect(await xsdErrors(xml, 'comprobanteRetencion_V2.0.0')).toEqual([]);
  });
});
