import { dec, type Decimal } from '@erp/kernel';
import { clean, el, leaf } from './xml.js';

/**
 * Anexo Transaccional Simplificado (ATS) — XML per the official at.xsd and the ATS catalog (06/08/2026).
 * Pure function: the service gathers purchases (PurchasingPort) and the company's own electronic documents.
 *
 * Code tables used (catálogo ATS): Tabla 2 identification (purchases 01 RUC / 02 cédula / 03 pasaporte; sales 04 RUC /
 * 05 cédula / 06 pasaporte / 07 consumidor final), Tabla 4 voucher types (1 factura, 3 liquidación, 4 NC, 5 ND, 7 retención,
 * 18 ventas excepto NC/ND), Tabla 5 sustento tributario, Tabla 13 formas de pago, Tabla 14 persona natural/sociedad.
 */

export interface AtsTax { kind: string; rate: string; base: string; amount: string; sriPct?: string | null; sriCode?: string | null }

export interface AtsPurchase {
  sustento: string;                 // Tabla 5 (01 crédito tributario IVA, 02 costo/gasto IR, …)
  supplier: { idType: string; idNumber: string; name: string; isCompany: boolean };
  docType: '01' | '03' | '04' | '05';
  number: string;                   // 001-001-000000123
  issueDate: string;
  registeredOn: string;
  authorization: string;
  taxes: AtsTax[];                  // VAT and excise of the document
  withholdings: AtsTax[];           // income (sriCode = concepto, e.g. 312) and VAT withholdings
  withholding: { number: string; date: string; authorization: string } | null;
  paymentMethods: string[];         // Tabla 13; required from USD 500
  total: string;
  modifies?: { docType: string; number: string; authorization: string } | null;
}

export interface AtsSale {
  customer: { idType: string; idNumber: string; name: string; isCompany: boolean };
  docType: '01' | '04' | '05';
  taxes: AtsTax[];
  paymentMethods: string[];
}

export interface AtsCancelled { docType: string; number: string; authorization: string }

export interface AtsInput {
  ruc: string; legalName: string; year: number; month: number;
  establishments: string[];         // codes of the establishments registered in the RUC ("001", "002"…)
  purchases: AtsPurchase[];
  sales: AtsSale[];
  /** electronic sales also listed in the sales module (tipoEmision E); they are never added to ventasEstablecimiento */
  includeElectronicSales: boolean;
  cancelled: AtsCancelled[];
}

const m2 = (v: Decimal | string | number) => dec(v).toFixed(2);
/** Legal name in the ATS character set: upper case, accents removed (Ñ kept), no punctuation. */
export const atsName = (v: string) => clean(v, 500).toUpperCase().replace(/Ñ/g, '\u0000').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\u0000/g, 'Ñ').replace(/[^A-Z0-9Ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const split = (n: string) => {
  const m = /^(\d{3})-(\d{3})-(\d{1,9})$/.exec(n.trim());
  if (!m) throw new Error(`Número de comprobante inválido para el ATS: ${n} (formato 001-001-000000001)`);
  return { estab: m[1]!, pto: m[2]!, seq: String(Number(m[3])) };
};
const PURCHASE_ID: Record<string, string> = { tax_id: '01', national_id: '02', passport: '03', foreign_id: '03' };
const SALE_ID: Record<string, string> = { tax_id: '04', national_id: '05', passport: '06', foreign_id: '06', final_consumer: '07' };
const SALE_DOC: Record<string, string> = { '01': '18', '04': '04', '05': '05' };

/** VAT bases by SRI rate code (tabla 17 de la ficha: 0 → 0 %, 6 → no objeto, 7 → exento, otros → gravado). */
export function vatBases(taxes: AtsTax[]) {
  const vat = taxes.filter((t) => t.kind === 'vat');
  const sum = (f: (t: AtsTax) => boolean, k: 'base' | 'amount') => vat.filter(f).reduce((a, t) => a.plus(t[k]), dec(0));
  return {
    noGra: sum((t) => t.sriPct === '6', 'base'),
    zero: sum((t) => t.sriPct === '0' || (!t.sriPct && dec(t.rate).isZero()), 'base'),
    exempt: sum((t) => t.sriPct === '7', 'base'),
    taxed: sum((t) => dec(t.rate).gt(0), 'base'),
    vat: sum(() => true, 'amount'),
    ice: taxes.filter((t) => t.kind === 'excise').reduce((a, t) => a.plus(t.amount), dec(0)),
  };
}

/** VAT withheld by rate, in the fields of the purchases module. */
function vatWithheld(withholdings: AtsTax[]) {
  const by = (rate: number) => withholdings.filter((w) => w.kind === 'withholding_vat' && dec(w.rate).eq(rate)).reduce((a, w) => a.plus(w.amount), dec(0));
  return { r10: by(10), r20: by(20), r30: by(30), r50: by(50), r70: by(70), r100: by(100) };
}

function purchaseXml(p: AtsPurchase) {
  const n = split(p.number);
  const b = vatBases(p.taxes);
  const w = vatWithheld(p.withholdings);
  const idType = PURCHASE_ID[p.supplier.idType] ?? '03';
  const income = p.withholdings.filter((x) => x.kind === 'withholding_income');
  const wn = p.withholding ? split(p.withholding.number) : null;
  return el('detalleCompras', null,
    leaf('codSustento', p.sustento), leaf('tpIdProv', idType), leaf('idProv', p.supplier.idNumber), leaf('tipoComprobante', p.docType),
    idType === '03' ? leaf('tipoProv', p.supplier.isCompany ? '02' : '01') : '', idType === '03' ? leaf('denoProv', clean(p.supplier.name, 150)) : '',
    leaf('parteRel', 'NO'), leaf('fechaRegistro', ddmmyyyy(p.registeredOn)), leaf('establecimiento', n.estab), leaf('puntoEmision', n.pto), leaf('secuencial', n.seq),
    leaf('fechaEmision', ddmmyyyy(p.issueDate)), leaf('autorizacion', p.authorization || '9999999999'),
    leaf('baseNoGraIva', m2(b.noGra)), leaf('baseImponible', m2(b.zero)), leaf('baseImpGrav', m2(b.taxed)), leaf('baseImpExe', m2(b.exempt)),
    leaf('montoIce', m2(b.ice)), leaf('montoIva', m2(b.vat)),
    leaf('valRetBien10', m2(w.r10)), leaf('valRetServ20', m2(w.r20)), leaf('valorRetBienes', m2(w.r30)), leaf('valRetServ50', m2(w.r50)),
    leaf('valorRetServicios', m2(w.r70)), leaf('valRetServ100', m2(w.r100)), leaf('totbasesImpReemb', '0.00'),
    el('pagoExterior', null, leaf('pagoLocExt', '01'), leaf('paisEfecPago', 'NA'), leaf('aplicConvDobTrib', 'NA'), leaf('pagExtSujRetNorLeg', 'NA')),
    dec(p.total).gte(500) ? el('formasDePago', null, ...(p.paymentMethods.length ? p.paymentMethods : ['20']).map((f) => leaf('formaPago', f))) : '',
    income.length ? el('air', null, ...income.map((x) => el('detalleAir', null,
      leaf('codRetAir', x.sriCode ?? ''), leaf('baseImpAir', m2(x.base)), leaf('porcentajeAir', dec(x.rate).toFixed(2)), leaf('valRetAir', m2(x.amount))))) : '',
    wn ? leaf('estabRetencion1', wn.estab) : '', wn ? leaf('ptoEmiRetencion1', wn.pto) : '', wn ? leaf('secRetencion1', wn.seq) : '',
    wn ? leaf('autRetencion1', p.withholding!.authorization) : '', wn ? leaf('fechaEmiRet1', ddmmyyyy(p.withholding!.date)) : '',
    ...(p.modifies ? (() => {
      const mn = split(p.modifies.number);
      return [leaf('docModificado', p.modifies.docType), leaf('estabModificado', mn.estab), leaf('ptoEmiModificado', mn.pto), leaf('secModificado', mn.seq), leaf('autModificado', p.modifies.authorization)];
    })() : []),
  );
}

/** Sales grouped by customer and voucher type, as the sales module requires. */
export function groupSales(sales: AtsSale[]) {
  const groups = new Map<string, { sale: AtsSale; count: number; taxes: AtsTax[]; payments: Set<string> }>();
  for (const s of sales) {
    const key = `${SALE_ID[s.customer.idType] ?? '06'}|${s.customer.idNumber}|${SALE_DOC[s.docType]}`;
    const g = groups.get(key) ?? { sale: s, count: 0, taxes: [], payments: new Set<string>() };
    g.count += 1;
    g.taxes.push(...s.taxes);
    for (const p of s.paymentMethods) g.payments.add(p);
    groups.set(key, g);
  }
  return [...groups.values()];
}

function saleXml(g: ReturnType<typeof groupSales>[number]) {
  const c = g.sale.customer;
  const idType = SALE_ID[c.idType] ?? '06';
  const b = vatBases(g.taxes);
  const docType = SALE_DOC[g.sale.docType]!;
  return el('detalleVentas', null,
    leaf('tpIdCliente', idType), leaf('idCliente', c.idNumber), idType !== '07' ? leaf('parteRelVtas', 'NO') : '',
    idType === '06' ? leaf('tipoCliente', c.isCompany ? '02' : '01') : '', idType === '06' ? leaf('denoCli', clean(c.name, 150)) : '',
    leaf('tipoComprobante', docType), leaf('tipoEmision', 'E'), leaf('numeroComprobantes', g.count),
    leaf('baseNoGraIva', m2(b.noGra)), leaf('baseImponible', m2(b.zero)), leaf('baseImpGrav', m2(b.taxed)), leaf('montoIva', m2(b.vat)),
    leaf('montoIce', m2(b.ice)),
    // withholdings received on electronic vouchers are not reported here (ficha ATS, "Registro de comprobantes electrónicos")
    leaf('valorRetIva', '0.00'), leaf('valorRetRenta', '0.00'),
    docType === '18' ? el('formasDePago', null, ...(g.payments.size ? [...g.payments] : ['01']).map((f) => leaf('formaPago', f))) : '',
  );
}

export function buildAtsXml(input: AtsInput): string {
  const sales = input.includeElectronicSales ? groupSales(input.sales) : [];
  const establishments = input.establishments.length ? input.establishments : ['001'];
  const body = el('iva', null,
    leaf('TipoIDInformante', 'R'), leaf('IdInformante', input.ruc), leaf('razonSocial', atsName(input.legalName)),
    leaf('Anio', input.year), leaf('Mes', String(input.month).padStart(2, '0')),
    leaf('numEstabRuc', String(establishments.length).padStart(3, '0')),
    // electronic sales are not added to the establishment summary (ficha ATS, "Tipo de emisión")
    leaf('totalVentas', '0.00'), leaf('codigoOperativo', 'IVA'),
    input.purchases.length ? el('compras', null, ...input.purchases.map(purchaseXml)) : '',
    sales.length ? el('ventas', null, ...sales.map(saleXml)) : '',
    sales.length ? el('ventasEstablecimiento', null, ...establishments.map((e) => el('ventaEst', null, leaf('codEstab', e), leaf('ventasEstab', '0.00'), leaf('ivaComp', '0.00')))) : '',
    input.cancelled.length ? el('anulados', null, ...input.cancelled.map((a) => {
      const n = split(a.number);
      return el('detalleAnulados', null, leaf('tipoComprobante', a.docType), leaf('establecimiento', n.estab), leaf('puntoEmision', n.pto),
        leaf('secuencialInicio', n.seq), leaf('secuencialFin', n.seq), leaf('autorizacion', a.authorization));
    })) : '',
  );
  return `<?xml version="1.0" encoding="UTF-8"?>${body}`;
}

/** File name required by the SRI: ATmmaaaa (zip containing the XML). */
export const atsFileName = (year: number, month: number) => `AT${String(month).padStart(2, '0')}${year}`;
