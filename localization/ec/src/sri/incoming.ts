import { DOMParser, type Element } from '@xmldom/xmldom';
import { mod11CheckDigit } from './access-key.js';

/**
 * Electronic documents RECEIVED from suppliers: decoding of the access key (49 digits) and reading of the authorized
 * invoice XML ("factura" 1.0.0/1.1.0/2.x), to register the purchase without typing it.
 */
export const DOC_TYPE_LABEL: Record<string, string> = {
  '01': 'Factura', '03': 'Liquidación de compra', '04': 'Nota de crédito', '05': 'Nota de débito', '06': 'Guía de remisión', '07': 'Comprobante de retención',
};

export interface DecodedKey { accessKey: string; date: string; docType: string; ruc: string; environment: '1' | '2'; number: string; valid: boolean }

/** Decodes an access key; `valid` is false when the check digit does not match (a typo or a misread barcode). */
export function decodeAccessKey(raw: string): DecodedKey | null {
  const k = raw.replace(/\D/g, '');
  if (k.length !== 49) return null;
  const date = `${k.slice(4, 8)}-${k.slice(2, 4)}-${k.slice(0, 2)}`;
  const env = k.charAt(23);
  return {
    accessKey: k, date, docType: k.slice(8, 10), ruc: k.slice(10, 23), environment: env === '2' ? '2' : '1',
    number: `${k.slice(24, 27)}-${k.slice(27, 30)}-${k.slice(30, 39)}`, valid: mod11CheckDigit(k.slice(0, 48)) === Number(k.charAt(48)),
  };
}

/** Every access key found in any text (the SRI "comprobantes recibidos" report, a pasted list, a PDF's text). */
export function findAccessKeys(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<!\d)\d{49}(?!\d)/g)) out.add(m[0]);
  return [...out];
}

export interface IncomingLine {
  code: string | null; auxCode: string | null; description: string; qty: number; unitPrice: number; discount: number; subtotal: number;
  vatRate: number | null; vatAmount: number;
}
export interface IncomingInvoice {
  accessKey: string; docType: string; environment: string;
  supplier: { ruc: string; legalName: string; tradeName: string | null; address: string | null };
  buyerId: string | null; buyerName: string | null; number: string; issueDate: string;
  subtotal: number; discount: number; tax: number; total: number; lines: IncomingLine[];
}

const t = (el: Element | null | undefined, tag: string) => el?.getElementsByTagName(tag)[0]?.textContent?.trim() || null;
const n = (v: string | null) => (v === null || v === '' ? 0 : Number(v.replace(',', '.')));
const children = (el: Element | undefined, tag: string) => (el ? Array.from(el.getElementsByTagName(tag) as unknown as ArrayLike<Element>) : []);

/**
 * Reads the invoice inside the SRI authorization (the "comprobante" comes as escaped XML or CDATA). Accepts also the
 * bare invoice XML the supplier e-mails.
 */
export function parseInvoiceXml(xml: string): IncomingInvoice {
  let doc = new DOMParser().parseFromString(xml, 'text/xml');
  const inner = doc.getElementsByTagName('comprobante')[0]?.textContent;
  if (inner && inner.includes('<')) doc = new DOMParser().parseFromString(inner, 'text/xml');
  const root = doc.documentElement;
  if (!root) throw new Error('El archivo no es un XML válido');
  const it = root.getElementsByTagName('infoTributaria')[0];
  const docType = t(it, 'codDoc') ?? '';
  if (!it) throw new Error('El XML no es un comprobante electrónico del SRI');
  const info = root.getElementsByTagName('infoFactura')[0];
  if (docType !== '01' || !info) throw new Error(`Solo se registran facturas por este medio; el comprobante es «${DOC_TYPE_LABEL[docType] ?? docType}»`);
  const issue = (t(info, 'fechaEmision') ?? '').split('/');
  const lines = children(root.getElementsByTagName('detalles')[0], 'detalle').map((d): IncomingLine => {
    const vat = children(d.getElementsByTagName('impuestos')[0], 'impuesto').find((i) => t(i, 'codigo') === '2');
    return {
      code: t(d, 'codigoPrincipal') ?? t(d, 'codigoInterno'), auxCode: t(d, 'codigoAuxiliar') ?? t(d, 'codigoAdicional'),
      description: t(d, 'descripcion') ?? 'Sin descripción', qty: n(t(d, 'cantidad')), unitPrice: n(t(d, 'precioUnitario')), discount: n(t(d, 'descuento')),
      subtotal: n(t(d, 'precioTotalSinImpuesto')), vatRate: vat ? n(t(vat, 'tarifa')) : null, vatAmount: vat ? n(t(vat, 'valor')) : 0,
    };
  });
  const totalTaxes = children(info.getElementsByTagName('totalConImpuestos')[0], 'totalImpuesto');
  return {
    accessKey: t(it, 'claveAcceso') ?? '', docType, environment: t(it, 'ambiente') ?? '',
    supplier: { ruc: t(it, 'ruc') ?? '', legalName: t(it, 'razonSocial') ?? '', tradeName: t(it, 'nombreComercial'), address: t(it, 'dirMatriz') },
    buyerId: t(info, 'identificacionComprador'), buyerName: t(info, 'razonSocialComprador'),
    number: `${t(it, 'estab') ?? '000'}-${t(it, 'ptoEmi') ?? '000'}-${(t(it, 'secuencial') ?? '').padStart(9, '0')}`,
    issueDate: issue.length === 3 ? `${issue[2]}-${issue[1]}-${issue[0]}` : '',
    subtotal: n(t(info, 'totalSinImpuestos')), discount: n(t(info, 'totalDescuento')),
    tax: totalTaxes.filter((x) => t(x, 'codigo') === '2').reduce((a, x) => a + n(t(x, 'valor')), 0),
    total: n(t(info, 'importeTotal')), lines,
  };
}

/** The authorized document returned by the SRI ("comprobante" inside the authorization) as text, if any. */
export function authorizedXml(responseXml: string): string | null {
  const doc = new DOMParser().parseFromString(responseXml, 'text/xml');
  return doc.getElementsByTagName('comprobante')[0]?.textContent?.trim() || null;
}
