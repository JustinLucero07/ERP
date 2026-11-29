import { dec } from '@erp/kernel';
import { clean, el, leaf } from './xml.js';

/**
 * Builders of the SRI electronic documents (ficha técnica de comprobantes electrónicos, esquema offline):
 * factura v1.1.0, nota de crédito v1.1.0 and comprobante de retención v2.0.0.
 * Input are the fiscal snapshots published by sales / purchasing; output is the unsigned XML in canonical form.
 */

export interface Issuer {
  ruc: string;
  legalName: string;
  tradeName: string | null;
  headOfficeAddress: string;
  environment: '1' | '2';
  obligadoContabilidad: boolean;
  contribuyenteEspecial: string | null;
  rimpe: 'none' | 'emprendedor' | 'negocio_popular';
  agenteRetencion: string | null;
}

export interface SnapshotTax { code: string; kind: string; rate: string; base: string; amount: string; locData: Record<string, unknown> }
interface Party { idType: string; idNumber: string; legalName: string; email: string | null; address: string | null; phone?: string | null }

const ID_TYPE: Record<string, string> = { tax_id: '04', national_id: '05', passport: '06', final_consumer: '07', foreign_id: '08' };
/** Ecuadorian SRI "formas de pago" (tabla 24). */
const PAYMENT: Record<string, string> = { cash: '01', credit: '01', transfer: '20', check: '20', card: '19', other: '20' };

export const m2 = (v: string | number) => dec(v).toFixed(2);
const q6 = (v: string | number) => dec(v).toDecimalPlaces(6).toString();
const date = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const sri = (t: SnapshotTax) => (t.locData.sri ?? {}) as { codigo?: string; codigoPorcentaje?: string; codigoRetencion?: string };

function sriTaxCode(t: SnapshotTax): { codigo: string; codigoPorcentaje: string } {
  const s = sri(t);
  if (!s.codigo || !s.codigoPorcentaje) throw new Error(`El impuesto ${t.code} no tiene códigos del SRI (loc_data.sri.codigo / codigoPorcentaje)`);
  return { codigo: s.codigo, codigoPorcentaje: s.codigoPorcentaje };
}

const idType = (p: Party) => {
  const t = ID_TYPE[p.idType];
  if (!t) throw new Error(`Tipo de identificación no soportado por el SRI: ${p.idType}`);
  return t;
};

function infoTributaria(issuer: Issuer, codDoc: string, accessKey: string, number: { establishment: string; emissionPoint: string; sequential: string }) {
  return el('infoTributaria', null,
    leaf('ambiente', issuer.environment), leaf('tipoEmision', '1'), leaf('razonSocial', clean(issuer.legalName)), leaf('nombreComercial', clean(issuer.tradeName)),
    leaf('ruc', issuer.ruc), leaf('claveAcceso', accessKey), leaf('codDoc', codDoc), leaf('estab', number.establishment), leaf('ptoEmi', number.emissionPoint),
    leaf('secuencial', number.sequential), leaf('dirMatriz', clean(issuer.headOfficeAddress)),
    issuer.agenteRetencion ? leaf('agenteRetencion', issuer.agenteRetencion) : '',
    issuer.rimpe === 'emprendedor' ? leaf('contribuyenteRimpe', 'CONTRIBUYENTE RÉGIMEN RIMPE') : issuer.rimpe === 'negocio_popular' ? leaf('contribuyenteRimpe', 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE') : '',
  );
}

const totalTaxes = (taxes: SnapshotTax[], withRate: boolean) => el('totalConImpuestos', null, ...taxes.map((t) => {
  const c = sriTaxCode(t);
  return el('totalImpuesto', null, leaf('codigo', c.codigo), leaf('codigoPorcentaje', c.codigoPorcentaje), leaf('baseImponible', m2(t.base)), withRate ? leaf('tarifa', m2(t.rate)) : '', leaf('valor', m2(t.amount)));
}));

const lineTaxes = (taxes: SnapshotTax[]) => el('impuestos', null, ...taxes.map((t) => {
  const c = sriTaxCode(t);
  return el('impuesto', null, leaf('codigo', c.codigo), leaf('codigoPorcentaje', c.codigoPorcentaje), leaf('tarifa', m2(t.rate)), leaf('baseImponible', m2(t.base)), leaf('valor', m2(t.amount)));
}));

const additionalInfo = (info: Record<string, string>) => {
  const entries = Object.entries(info).filter(([, v]) => v).slice(0, 15);
  return entries.length ? el('infoAdicional', null, ...entries.map(([k, v]) => `<campoAdicional nombre="${k.replace(/[&<"]/g, '')}">${clean(v, 300).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</campoAdicional>`)) : '';
};

export interface SalesDocInput {
  number: string; date: string; total: string; subtotal: string; discount: string; currency: string;
  branch: { address: string | null };
  customer: Party;
  lines: Array<{ code: string; description: string; qty: string; unitPrice: string; discount: string; subtotal: string; taxes: SnapshotTax[] }>;
  taxes: SnapshotTax[];
  payments: Array<{ method: string; amount: string; termDays: number }>;
  modifies: { number: string; date: string } | null;
  reason: string | null;
  additionalInfo: Record<string, string>;
}

export function buildInvoiceXml(issuer: Issuer, doc: SalesDocInput, accessKey: string, number: { establishment: string; emissionPoint: string; sequential: string }): string {
  if (doc.currency !== 'USD') throw new Error('El SRI solo acepta comprobantes en dólares (USD)');
  return el('factura', { id: 'comprobante', version: '1.1.0' },
    infoTributaria(issuer, '01', accessKey, number),
    el('infoFactura', null,
      leaf('fechaEmision', date(doc.date)), leaf('dirEstablecimiento', clean(doc.branch.address ?? issuer.headOfficeAddress)),
      leaf('contribuyenteEspecial', issuer.contribuyenteEspecial), leaf('obligadoContabilidad', issuer.obligadoContabilidad ? 'SI' : 'NO'),
      leaf('tipoIdentificacionComprador', idType(doc.customer)), leaf('razonSocialComprador', clean(doc.customer.legalName)),
      leaf('identificacionComprador', doc.customer.idNumber), leaf('direccionComprador', clean(doc.customer.address)),
      leaf('totalSinImpuestos', m2(doc.subtotal)), leaf('totalDescuento', m2(doc.discount)), totalTaxes(doc.taxes, false),
      leaf('propina', '0.00'), leaf('importeTotal', m2(doc.total)), leaf('moneda', 'DOLAR'),
      el('pagos', null, ...doc.payments.map((p) => el('pago', null, leaf('formaPago', PAYMENT[p.method] ?? '20'), leaf('total', m2(p.amount)),
        p.termDays > 0 ? leaf('plazo', p.termDays) : '', p.termDays > 0 ? leaf('unidadTiempo', 'dias') : ''))),
    ),
    el('detalles', null, ...doc.lines.map((l) => el('detalle', null,
      leaf('codigoPrincipal', clean(l.code, 25)), leaf('descripcion', clean(l.description)), leaf('cantidad', q6(l.qty)), leaf('precioUnitario', q6(l.unitPrice)),
      leaf('descuento', m2(l.discount)), leaf('precioTotalSinImpuesto', m2(l.subtotal)), lineTaxes(l.taxes)))),
    additionalInfo(doc.additionalInfo),
  );
}

export function buildCreditNoteXml(issuer: Issuer, doc: SalesDocInput, accessKey: string, number: { establishment: string; emissionPoint: string; sequential: string }): string {
  if (!doc.modifies) throw new Error('La nota de crédito debe indicar el documento que modifica');
  return el('notaCredito', { id: 'comprobante', version: '1.1.0' },
    infoTributaria(issuer, '04', accessKey, number),
    el('infoNotaCredito', null,
      leaf('fechaEmision', date(doc.date)), leaf('dirEstablecimiento', clean(doc.branch.address ?? issuer.headOfficeAddress)),
      leaf('tipoIdentificacionComprador', idType(doc.customer)), leaf('razonSocialComprador', clean(doc.customer.legalName)),
      leaf('identificacionComprador', doc.customer.idNumber), leaf('contribuyenteEspecial', issuer.contribuyenteEspecial),
      leaf('obligadoContabilidad', issuer.obligadoContabilidad ? 'SI' : 'NO'), leaf('codDocModificado', '01'), leaf('numDocModificado', doc.modifies.number),
      leaf('fechaEmisionDocSustento', date(doc.modifies.date)), leaf('totalSinImpuestos', m2(doc.subtotal)), leaf('valorModificacion', m2(doc.total)),
      leaf('moneda', 'DOLAR'), totalTaxes(doc.taxes, false), leaf('motivo', clean(doc.reason, 300)),
    ),
    el('detalles', null, ...doc.lines.map((l) => el('detalle', null,
      leaf('codigoInterno', clean(l.code, 25)), leaf('descripcion', clean(l.description)), leaf('cantidad', q6(l.qty)), leaf('precioUnitario', q6(l.unitPrice)),
      leaf('descuento', m2(l.discount)), leaf('precioTotalSinImpuesto', m2(l.subtotal)), lineTaxes(l.taxes)))),
    additionalInfo(doc.additionalInfo),
  );
}

export interface WithholdingDocInput {
  number: string; date: string; fiscalPeriod: string;
  branch: { address: string | null };
  supplier: Party;
  supportDocument: { number: string; date: string; authorization: string | null; subtotal: string; total: string; taxes: SnapshotTax[] };
  withholdings: SnapshotTax[];
}

export function buildWithholdingXml(issuer: Issuer, doc: WithholdingDocInput, accessKey: string, number: { establishment: string; emissionPoint: string; sequential: string }): string {
  const t = idType(doc.supplier);
  return el('comprobanteRetencion', { id: 'comprobante', version: '2.0.0' },
    infoTributaria(issuer, '07', accessKey, number),
    el('infoCompRetencion', null,
      leaf('fechaEmision', date(doc.date)), leaf('dirEstablecimiento', clean(doc.branch.address ?? issuer.headOfficeAddress)),
      leaf('contribuyenteEspecial', issuer.contribuyenteEspecial), leaf('obligadoContabilidad', issuer.obligadoContabilidad ? 'SI' : 'NO'),
      leaf('tipoIdentificacionSujetoRetenido', t), t === '08' ? leaf('tipoSujetoRetenido', '01') : '', leaf('parteRel', 'NO'),
      leaf('razonSocialSujetoRetenido', clean(doc.supplier.legalName)), leaf('identificacionSujetoRetenido', doc.supplier.idNumber), leaf('periodoFiscal', doc.fiscalPeriod),
    ),
    el('docsSustento', null, el('docSustento', null,
      leaf('codSustento', '01'), leaf('codDocSustento', '01'), leaf('numDocSustento', doc.supportDocument.number.replace(/-/g, '')),
      leaf('fechaEmisionDocSustento', date(doc.supportDocument.date)), leaf('numAutDocSustento', doc.supportDocument.authorization),
      leaf('pagoLocExt', '01'), leaf('totalSinImpuestos', m2(doc.supportDocument.subtotal)), leaf('importeTotal', m2(doc.supportDocument.total)),
      el('impuestosDocSustento', null, ...doc.supportDocument.taxes.map((x) => {
        const c = sriTaxCode(x);
        return el('impuestoDocSustento', null, leaf('codImpuestoDocSustento', c.codigo), leaf('codigoPorcentaje', c.codigoPorcentaje),
          leaf('baseImponible', m2(x.base)), leaf('tarifa', m2(x.rate)), leaf('valorImpuesto', m2(x.amount)));
      })),
      el('retenciones', null, ...doc.withholdings.map((w) => {
        const s = sri(w);
        if (!s.codigo || !s.codigoRetencion) throw new Error(`La retención ${w.code} no tiene códigos del SRI (loc_data.sri.codigo / codigoRetencion)`);
        return el('retencion', null, leaf('codigo', s.codigo), leaf('codigoRetencion', s.codigoRetencion), leaf('baseImponible', m2(w.base)),
          leaf('porcentajeRetener', m2(w.rate)), leaf('valorRetenido', m2(w.amount)));
      })),
      el('pagos', null, el('pago', null, leaf('formaPago', '20'), leaf('total', m2(doc.supportDocument.total)))),
    )),
  );
}
