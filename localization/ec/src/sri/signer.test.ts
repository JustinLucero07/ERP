import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildInvoiceXml, type Issuer } from './documents.js';
import { readP12, signXades, type Certificate } from './signer.js';
import { selfSignedP12 } from './testing/self-signed.js';

const issuer: Issuer = { ruc: '1792718309001', legalName: 'EMPRESA DE PRUEBA S.A.', tradeName: 'PRUEBA', headOfficeAddress: 'Av. Amazonas N24-03 & Colón, Quito', environment: '1',
  obligadoContabilidad: true, contribuyenteEspecial: null, rimpe: 'none', agenteRetencion: null, granContribuyente: null, softwareProviderRuc: null };
const iva = { code: 'IVA15', kind: 'vat', rate: '15', locData: { sri: { codigo: '2', codigoPorcentaje: '4' } } };

const sampleXml = () => buildInvoiceXml(issuer, {
  number: '001-001-000000045', date: '2026-11-28', subtotal: '100.00', discount: '0.00', total: '115.00', currency: 'USD', branch: { address: 'Matriz & Sucursal <Norte>' },
  customer: { idType: 'national_id', idNumber: '1715223481', legalName: 'María "Fer" Demo & Hijos', email: 'm@d.ec', address: 'Quito' },
  lines: [{ code: 'PT-001', description: 'Detergente líquido 1 L', qty: '40', unitPrice: '2.5', discount: '0', subtotal: '100', taxes: [{ ...iva, base: '100', amount: '15' }] }],
  taxes: [{ ...iva, base: '100', amount: '15' }], payments: [{ method: 'credit', amount: '115', termDays: 30 }], modifies: null, reason: null,
  additionalInfo: { Email: 'm@d.ec' },
}, '2811202601179271830900110010010000000451234567811', { establishment: '001', emissionPoint: '001', sequential: '000000045' });

describe('SRI XAdES-BES signature', () => {
  let cert: Certificate;
  beforeAll(() => { cert = readP12(selfSignedP12('clave-123'), 'clave-123'); });

  it('reads the key and certificate from a PKCS#12 and rejects a wrong password', () => {
    expect(cert.subject).toContain('CN=EMPRESA DE PRUEBA');
    expect(cert.serialNumber).toBe(String(0x0a1b2c3d));
    expect(() => readP12(selfSignedP12('x'), 'otra')).toThrow(/contraseña/);
  });

  it('builds well-formed canonical XML with escaped content and the SRI layout', () => {
    const xml = sampleXml();
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    expect(doc.documentElement!.getAttribute('id')).toBe('comprobante');
    expect(doc.getElementsByTagName('razonSocialComprador')[0]!.textContent).toBe('María "Fer" Demo & Hijos');
    expect(doc.getElementsByTagName('dirEstablecimiento')[0]!.textContent).toBe('Matriz & Sucursal <Norte>');
    expect(doc.getElementsByTagName('tipoIdentificacionComprador')[0]!.textContent).toBe('05');
    expect(doc.getElementsByTagName('codigoPorcentaje')[0]!.textContent).toBe('4');
    expect(doc.getElementsByTagName('formaPago')[0]!.textContent).toBe('01');
    expect(doc.getElementsByTagName('plazo')[0]!.textContent).toBe('30');
    expect(xml).not.toMatch(/\/>/); // C14N form: explicit end tags only
  });

  it('produces a signature that an independent XML-DSig implementation validates (all 3 references)', () => {
    const signed = signXades(sampleXml(), cert, { signingTime: new Date('2026-11-28T15:30:00Z') });
    expect(signed).toContain('<etsi:SigningTime>2026-11-28T10:30:00-05:00</etsi:SigningTime>');
    const doc = new DOMParser().parseFromString(signed, 'text/xml');
    const sigNode = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0]!;
    const verifier = new SignedXml({ publicCert: `-----BEGIN CERTIFICATE-----\n${cert.certDerBase64}\n-----END CERTIFICATE-----` });
    verifier.loadSignature(sigNode as never);
    const ok = verifier.checkSignature(signed);
    expect(ok).toBe(true);
  });

  it('detects tampering of the signed document', () => {
    const signed = signXades(sampleXml(), cert).replace('<importeTotal>115.00</importeTotal>', '<importeTotal>11.50</importeTotal>');
    const doc = new DOMParser().parseFromString(signed, 'text/xml');
    const verifier = new SignedXml({ publicCert: `-----BEGIN CERTIFICATE-----\n${cert.certDerBase64}\n-----END CERTIFICATE-----` });
    verifier.loadSignature(doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0] as never);
    let valid: boolean;
    try { valid = verifier.checkSignature(signed); } catch { valid = false; }
    expect(valid).toBe(false);
  });
});
