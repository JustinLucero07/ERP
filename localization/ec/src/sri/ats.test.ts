import { describe, expect, it } from 'vitest';
import { atsFileName, atsName, buildAtsXml, groupSales, type AtsInput } from './ats.js';
import { xsdErrors } from './xsd.testkit.js';

const IVA15 = { kind: 'vat', rate: '15', base: '1000', amount: '150', sriPct: '4' };
const IVA0 = { kind: 'vat', rate: '0', base: '200', amount: '0', sriPct: '0' };

const INPUT: AtsInput = {
  ruc: '0992547812001', legalName: 'Química Andina S.A.', year: 2026, month: 11, establishments: ['001', '002'],
  purchases: [
    {
      sustento: '01', supplier: { idType: 'tax_id', idNumber: '1790012345001', name: 'Proveedor S.A.', isCompany: true }, docType: '01',
      number: '001-002-000004567', issueDate: '2026-11-08', registeredOn: '2026-11-08', authorization: '0811202601179001234500120010020000045671234567810',
      taxes: [IVA15, IVA0],
      withholdings: [
        { kind: 'withholding_income', rate: '2', base: '1200', amount: '24', sriCode: '312' },
        { kind: 'withholding_vat', rate: '30', base: '150', amount: '45' },
      ],
      withholding: { number: '001-001-000000012', date: '2026-11-09', authorization: '0911202607099254781200110010010000000121234567812' },
      paymentMethods: ['20'], total: '1350',
    },
    {
      sustento: '02', supplier: { idType: 'national_id', idNumber: '0912345678', name: 'José Quinde', isCompany: false }, docType: '03',
      number: '001-001-000000003', issueDate: '2026-11-20', registeredOn: '2026-11-20', authorization: '2011202603099254781200110010010000000031234567813',
      taxes: [{ ...IVA0, base: '240' }], withholdings: [], withholding: null, paymentMethods: [], total: '240',
    },
  ],
  sales: [
    { customer: { idType: 'tax_id', idNumber: '1790012345001', name: 'Ferretería López', isCompany: true }, docType: '01', taxes: [IVA15], paymentMethods: ['20'] },
    { customer: { idType: 'tax_id', idNumber: '1790012345001', name: 'Ferretería López', isCompany: true }, docType: '01', taxes: [IVA15, IVA0], paymentMethods: ['01'] },
    { customer: { idType: 'tax_id', idNumber: '1790012345001', name: 'Ferretería López', isCompany: true }, docType: '04', taxes: [{ ...IVA15, base: '100', amount: '15' }], paymentMethods: [] },
    { customer: { idType: 'final_consumer', idNumber: '9999999999999', name: 'CONSUMIDOR FINAL', isCompany: false }, docType: '01', taxes: [{ ...IVA15, base: '20', amount: '3' }], paymentMethods: ['01'] },
    { customer: { idType: 'passport', idNumber: 'AB123456', name: 'John Smith', isCompany: false }, docType: '01', taxes: [IVA0], paymentMethods: ['19'] },
  ],
  includeElectronicSales: true,
  cancelled: [{ docType: '01', number: '001-001-000000150', authorization: '1511202601099254781200110010010000001501234567814' }],
};

describe('ATS (at.xsd, catálogo ATS 06/08/2026)', () => {
  it('purchases with withholdings and a purchase settlement, sales grouped by customer, cancelled vouchers', async () => {
    const xml = buildAtsXml(INPUT);
    expect(await xsdErrors(xml, 'ats')).toEqual([]);
    expect(xml).toContain('<codRetAir>312</codRetAir><baseImpAir>1200.00</baseImpAir><porcentajeAir>2.00</porcentajeAir><valRetAir>24.00</valRetAir>');
    expect(xml).toContain('<valorRetBienes>45.00</valorRetBienes>');
    expect(xml).toContain('<numEstabRuc>002</numEstabRuc>');
    expect(xml).toContain('<razonSocial>QUIMICA ANDINA S A</razonSocial>');
    expect(atsName('Compañía Peña & Asociados')).toBe('COMPAÑIA PEÑA ASOCIADOS');
  });

  it('groups sales by customer and voucher type (18 = factura)', () => {
    const groups = groupSales(INPUT.sales);
    expect(groups.map((g) => [g.sale.customer.idNumber, g.sale.docType, g.count])).toEqual([
      ['1790012345001', '01', 2], ['1790012345001', '04', 1], ['9999999999999', '01', 1], ['AB123456', '01', 1],
    ]);
    expect(buildAtsXml(INPUT)).toContain('<tpIdCliente>04</tpIdCliente><idCliente>1790012345001</idCliente><parteRelVtas>NO</parteRelVtas><tipoComprobante>18</tipoComprobante><tipoEmision>E</tipoEmision><numeroComprobantes>2</numeroComprobantes><baseNoGraIva>0.00</baseNoGraIva><baseImponible>200.00</baseImponible><baseImpGrav>2000.00</baseImpGrav><montoIva>300.00</montoIva>');
  });

  it('without the electronic sales module, and the SRI file name', async () => {
    const xml = buildAtsXml({ ...INPUT, includeElectronicSales: false, cancelled: [] });
    expect(await xsdErrors(xml, 'ats')).toEqual([]);
    expect(xml).not.toContain('<ventas>');
    expect(atsFileName(2026, 3)).toBe('AT032026');
  });
});
