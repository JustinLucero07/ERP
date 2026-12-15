import { describe, expect, it } from 'vitest';
import { buildAccessKey } from './access-key.js';
import { buildInvoiceXml } from './documents.js';
import { ISSUER, N, SALE } from './documents.test.js';
import { decodeAccessKey, findAccessKeys, parseInvoiceXml } from './incoming.js';

const KEY = buildAccessKey({ date: '2026-12-09', docType: '01', ruc: '0992547812001', environment: '1', establishment: '001', emissionPoint: '001', sequential: '1', numericCode: '12345678' });

describe('received electronic documents', () => {
  it('decodes the access key: date, type, supplier RUC, environment, number, check digit', () => {
    expect(decodeAccessKey(KEY)).toEqual({ accessKey: KEY, date: '2026-12-09', docType: '01', ruc: '0992547812001', environment: '1', number: '001-001-000000001', valid: true });
    const typo = `${KEY.slice(0, 40)}${KEY[40] === '9' ? '8' : '9'}${KEY.slice(41)}`;
    expect(decodeAccessKey(typo)!.valid).toBe(false);
    expect(decodeAccessKey('123')).toBeNull();
    const k2 = buildAccessKey({ date: '2026-11-30', docType: '07', ruc: '1790012345001', environment: '2', establishment: '002', emissionPoint: '003', sequential: '45', numericCode: '12345678' });
    expect(decodeAccessKey(` ${k2.slice(0, 20)} ${k2.slice(20)} `)).toMatchObject({ docType: '07', environment: '2', number: '002-003-000000045', valid: true });
  });

  it('finds every key in a report or a pasted text, once', () => {
    const text = `COMPROBANTE\tSERIE\tCLAVE_ACCESO\nFactura\t001-001-000000001\t${KEY}\nFactura\t001-001-000000001\t${KEY}\notro 12345 ${KEY.replace('09', '10')}`;
    expect(findAccessKeys(text)).toEqual([KEY, KEY.replace('09', '10')]);
  });

  it('reads the invoice our own generator produces (same schema the suppliers use)', () => {
    const xml = buildInvoiceXml(ISSUER, SALE, KEY, N);
    const inv = parseInvoiceXml(xml);
    expect(inv).toMatchObject({
      accessKey: KEY, docType: '01', number: '001-001-000000001', issueDate: '2026-12-09',
      supplier: { ruc: '0992547812001', legalName: 'Química Andina S.A.', tradeName: 'QuimAndina' },
      buyerId: '1790012345001', subtotal: 100, tax: 15, total: 115,
    });
    expect(inv.lines).toEqual([{ code: 'P-001', auxCode: 'F010401', description: 'Cemento <tipo I>', qty: 2, unitPrice: 50, discount: 0, subtotal: 100, vatRate: 15, vatAmount: 15 }]);
    // inside the SRI authorization answer, escaped
    const wrapped = `<autorizacion><estado>AUTORIZADO</estado><comprobante><![CDATA[${xml}]]></comprobante></autorizacion>`;
    expect(parseInvoiceXml(wrapped).total).toBe(115);
  });

  it('rejects what is not an invoice', () => {
    expect(() => parseInvoiceXml('<nada/>')).toThrow(/no es un comprobante/);
    const wh = '<comprobanteRetencion id="comprobante" version="2.0.0"><infoTributaria><codDoc>07</codDoc></infoTributaria></comprobanteRetencion>';
    expect(() => parseInvoiceXml(wh)).toThrow(/Solo se registran facturas/);
  });
});
