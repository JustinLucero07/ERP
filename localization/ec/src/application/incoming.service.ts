import { Injectable } from '@nestjs/common';
import { PortRegistryService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { type IncomingPurchaseDocument, type IncomingPurchaseReader, type PurchaseFiscalRecord, PurchasingDataPortToken } from '@erp/purchasing/contracts';
import { decodeAccessKey, DOC_TYPE_LABEL, findAccessKeys, type IncomingInvoice, parseInvoiceXml } from '../sri/incoming.js';
import { SriClient, SriUnavailableError } from '../sri/soap.js';
import { EcContext } from './ec-context.service.js';

const toDocument = (inv: IncomingInvoice, authorization: string | null): IncomingPurchaseDocument => ({
  accessKey: inv.accessKey, authorization,
  supplier: { idNumber: inv.supplier.ruc, legalName: inv.supplier.legalName, tradeName: inv.supplier.tradeName, address: inv.supplier.address },
  buyerId: inv.buyerId, number: inv.number, issueDate: inv.issueDate, subtotal: inv.subtotal, tax: inv.tax, total: inv.total,
  lines: inv.lines.map((l) => ({ code: l.code, auxCode: l.auxCode, description: l.description, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, subtotal: l.subtotal, vatRate: l.vatRate })),
});

/**
 * Ecuador's reader of received invoices: with the access key it asks the SRI authorization service (public, no
 * credentials) for the authorized XML; or it reads the XML file the supplier sent.
 */
@Injectable()
export class EcIncomingReader implements IncomingPurchaseReader {
  constructor(private readonly ec: EcContext) {}

  async read(input: { accessKey?: string | null; xml?: string | null }): Promise<IncomingPurchaseDocument> {
    if (input.xml?.trim()) {
      let inv: IncomingInvoice;
      try { inv = parseInvoiceXml(input.xml); } catch (e) { throw new DomainError('EDOC_INVALID', (e as Error).message, 'validation'); }
      return toDocument(inv, null);
    }
    const key = decodeAccessKey(input.accessKey ?? '');
    if (!key) throw new DomainError('VALIDATION', 'La clave de acceso tiene 49 dígitos', 'validation', { issues: [{ path: 'accessKey', message: 'Clave incompleta' }] });
    if (!key.valid) throw new DomainError('VALIDATION', 'La clave de acceso no es válida (el dígito verificador no coincide): revise los números', 'validation', { issues: [{ path: 'accessKey', message: 'Dígito verificador' }] });
    if (key.docType !== '01') throw new DomainError('EDOC_NOT_INVOICE', `La clave corresponde a un(a) ${(DOC_TYPE_LABEL[key.docType] ?? key.docType).toLowerCase()}; aquí se registran facturas`, 'business_rule');
    let auth;
    try {
      auth = await SriClient.forEnvironment(key.environment, this.ec.config.SRI_BASE_URL).authorization(key.accessKey);
    } catch (e) {
      if (e instanceof SriUnavailableError) throw new DomainError('SRI_UNAVAILABLE', 'El SRI no responde en este momento. Intente más tarde o suba el archivo XML que le envió el proveedor.', 'business_rule');
      throw e;
    }
    if (auth.estado === 'NO ENCONTRADO') throw new DomainError('EDOC_NOT_FOUND', 'El SRI no tiene un comprobante con esa clave de acceso', 'not_found');
    if (auth.estado !== 'AUTORIZADO') throw new DomainError('EDOC_NOT_AUTHORIZED', `El comprobante figura como «${auth.estado.toLowerCase()}» en el SRI: no lo registre como compra`, 'business_rule');
    if (!auth.comprobante) throw new DomainError('EDOC_INVALID', 'El SRI no devolvió el contenido del comprobante', 'business_rule');
    let inv: IncomingInvoice;
    try { inv = parseInvoiceXml(auth.comprobante); } catch (e) { throw new DomainError('EDOC_INVALID', (e as Error).message, 'validation'); }
    return toDocument(inv, auth.numeroAutorizacion ?? key.accessKey);
  }
}

export interface ReceivedRow {
  accessKey: string; docType: string; docTypeLabel: string; supplierRuc: string; supplierName: string | null; number: string; date: string; total: number | null;
  status: 'registered' | 'missing' | 'other' | 'invalid'; invoiceId: string | null; note: string | null;
}

const normHeader = (h: string) => h.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');

/**
 * "Comprobantes recibidos": the report the user downloads from SRI en Línea (or any text with access keys) compared
 * with the purchases registered, so no supplier invoice is forgotten in the declaration.
 */
@Injectable()
export class ReceivedDocumentsService {
  constructor(private readonly ports: PortRegistryService) {}

  /** Extra columns of the SRI report (name, total) when the text has a header row; keys are found anyway. */
  private columns(text: string): Map<string, { name: string | null; total: number | null }> {
    const out = new Map<string, { name: string | null; total: number | null }>();
    const lines = text.split(/\r?\n/).filter((l) => l.includes('\t') || l.includes(';'));
    const sep = lines[0]?.includes('\t') ? '\t' : ';';
    const header = lines.find((l) => /CLAVE/i.test(l) && !/\d{49}/.test(l));
    if (!header) return out;
    const h = header.split(sep).map(normHeader);
    const iName = h.findIndex((x) => x.includes('RAZONSOCIAL'));
    const iTotal = h.findIndex((x) => x.includes('IMPORTE') || x === 'TOTAL' || x.includes('VALORTOTAL'));
    for (const l of lines) {
      const key = /(?<!\d)\d{49}(?!\d)/.exec(l)?.[0];
      if (!key) continue;
      const cells = l.split(sep);
      const total = iTotal >= 0 ? Number((cells[iTotal] ?? '').replace(/[^\d.,-]/g, '').replace(',', '.')) : NaN;
      out.set(key, { name: iName >= 0 ? (cells[iName] ?? '').trim() || null : null, total: Number.isFinite(total) && cells[iTotal]?.trim() ? total : null });
    }
    return out;
  }

  async compare(text: string): Promise<{ rows: ReceivedRow[]; summary: { total: number; registered: number; missing: number; other: number; invalid: number } }> {
    const keys = findAccessKeys(text).slice(0, 2000);
    if (!keys.length) throw new DomainError('VALIDATION', 'No se encontró ninguna clave de acceso (49 dígitos) en el archivo o el texto', 'validation');
    const extra = this.columns(text);
    const decoded = keys.map((k) => decodeAccessKey(k)!);
    const dates = decoded.map((d) => d.date).sort();
    let purchases: PurchaseFiscalRecord[] = [];
    try {
      purchases = await (await this.ports.resolve(PurchasingDataPortToken)).fiscalRecords({ from: dates[0]!, to: dates.at(-1)! });
    } catch (e) { if (!(e as Error).message.includes('No implementation')) throw e; }
    const active = purchases.filter((p) => p.status !== 'voided');
    const rows = decoded.map((d): ReceivedRow => {
      const x = extra.get(d.accessKey);
      const base = { accessKey: d.accessKey, docType: d.docType, docTypeLabel: DOC_TYPE_LABEL[d.docType] ?? d.docType, supplierRuc: d.ruc, supplierName: x?.name ?? null, number: d.number, date: d.date, total: x?.total ?? null };
      if (!d.valid) return { ...base, status: 'invalid', invoiceId: null, note: 'Clave con dígito verificador incorrecto' };
      if (d.docType === '01' || d.docType === '05') {
        const hit = active.find((p) => p.authorization === d.accessKey || (p.supplier.idNumber === d.ruc && p.number === d.number));
        return { ...base, supplierName: base.supplierName ?? hit?.supplier.legalName ?? null, status: hit ? 'registered' : 'missing', invoiceId: hit?.invoiceId ?? null, note: hit ? null : 'No está contabilizada en Compras (o sigue en borrador)' };
      }
      const note = d.docType === '07' ? 'Retención que le hizo un cliente: regístrela como cobro con forma de pago «retención»'
        : d.docType === '04' ? 'Nota de crédito de un proveedor: aplíquela a la factura correspondiente' : null;
      return { ...base, status: 'other', invoiceId: null, note };
    }).sort((a, b) => (a.status === 'missing' ? 0 : 1) - (b.status === 'missing' ? 0 : 1) || a.date.localeCompare(b.date));
    return {
      rows,
      summary: { total: rows.length, registered: rows.filter((r) => r.status === 'registered').length, missing: rows.filter((r) => r.status === 'missing').length,
        other: rows.filter((r) => r.status === 'other').length, invalid: rows.filter((r) => r.status === 'invalid').length },
    };
  }
}
