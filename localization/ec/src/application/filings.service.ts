import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { zipSync, strToU8 } from 'fflate';
import { coreTables, DbService, ParametersService, PdfService, PortRegistryService } from '@erp/core';
import { dec, DomainError } from '@erp/kernel';
import { PayrollDataPortToken } from '@erp/payroll/contracts';
import { PurchasingDataPortToken, type PurchaseFiscalRecord } from '@erp/purchasing/contracts';
import type { FiscalDocumentSnapshot } from '@erp/sales/contracts';
import { atsFileName, buildAtsXml, type AtsPurchase, type AtsSale, type AtsTax } from '../sri/ats.js';
import { buildRdepXml, rdepFigures, splitName, type Bracket, type RdepEmployee } from '../sri/rdep.js';
import { edocument } from '../infrastructure/schema.js';
import { EcContext } from './ec-context.service.js';
import { SOURCE } from './edocuments.service.js';

type Tax = { kind: string; rate: string; base: string; amount: string; locData: Record<string, unknown>; code?: string };
const sri = (t: Tax) => (t.locData.sri ?? {}) as { codigoPorcentaje?: string; codigoRetencion?: string };
const atsTax = (t: Tax): AtsTax => ({ kind: t.kind, rate: t.rate, base: t.base, amount: t.amount, sriPct: sri(t).codigoPorcentaje ?? null, sriCode: sri(t).codigoRetencion ?? null });
/** Payment methods of the ERP → Tabla 13 del catálogo ATS. */
const PAYMENT: Record<string, string> = { cash: '01', credit: '01', check: '20', transfer: '20', card: '19', other: '20' };
const monthRange = (year: number, month: number) => {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${String(month).padStart(2, '0')}-01`, to: `${year}-${String(month).padStart(2, '0')}-${last}` };
};

/**
 * Annual and monthly returns of Ecuador generated from the ERP's own data: ATS (XML zipped as ATmmaaaa.zip), RDEP,
 * Formulario 107 and the figures that support formularios 103 and 104. They are files to upload in the SRI's
 * DIMM / SRI en Línea: the ERP prepares them, the company reviews and files them.
 */
@Injectable()
export class FilingsService {
  constructor(
    private readonly db: DbService,
    private readonly ec: EcContext,
    private readonly ports: PortRegistryService,
    private readonly params: ParametersService,
    private readonly pdf: PdfService,
  ) {}

  private async purchases(from: string, to: string): Promise<PurchaseFiscalRecord[]> {
    try {
      return await (await this.ports.resolve(PurchasingDataPortToken)).fiscalRecords({ from, to });
    } catch (e) {
      if ((e as Error).message.includes('No implementation')) return [];
      throw e;
    }
  }

  /** Supplier invoices of the month posted without any withholding ("número · proveedor"), for the tax calendar alerts. */
  async purchasesWithoutWithholding(year: number, month: number): Promise<string[]> {
    const { from, to } = monthRange(year, month);
    return (await this.purchases(from, to))
      .filter((r) => r.status === 'posted' && r.docKind === 'invoice' && !r.withholdings.length && Number(r.subtotal) > 0)
      .map((r) => `${r.number} de ${r.supplier.legalName}`);
  }

  /** The company's own sales documents (factura, NC, ND) of the period that exist for the SRI (voided before sending excluded). */
  private async salesDocs(from: string, to: string) {
    const rows = await this.db.q.select().from(edocument).where(and(eq(edocument.companyId, this.db.companyId),
      inArray(edocument.sourceEntity, [SOURCE.invoice, SOURCE.creditNote, SOURCE.debitNote]), gte(edocument.issueDate, from), lte(edocument.issueDate, to)))
      .orderBy(asc(edocument.issueDate));
    return rows.filter((r) => !(r.sourceVoidedAt && r.status !== 'authorized'));
  }

  private async establishments() {
    const rows = await this.db.q.select({ code: coreTables.branch.code }).from(coreTables.branch)
      .where(and(eq(coreTables.branch.companyId, this.db.companyId), isNull(coreTables.branch.deletedAt))).orderBy(asc(coreTables.branch.code));
    return rows.map((r) => r.code).filter((c) => /^\d{3}$/.test(c));
  }

  // ---------------- ATS ----------------

  async atsData(year: number, month: number, opts: { includeElectronicSales?: boolean } = {}) {
    const issuer = await this.ec.issuer();
    const { from, to } = monthRange(year, month);
    const recs = (await this.purchases(from, to)).filter((r) => r.status === 'posted');
    const own = await this.db.q.select({ sourceId: edocument.sourceId, sourceEntity: edocument.sourceEntity, accessKey: edocument.accessKey, number: edocument.number, issueDate: edocument.issueDate })
      .from(edocument).where(and(eq(edocument.companyId, this.db.companyId), inArray(edocument.sourceEntity, [SOURCE.withholding, SOURCE.purchaseSettlement]),
        inArray(edocument.sourceId, recs.length ? recs.map((r) => r.invoiceId) : ['00000000-0000-0000-0000-000000000000'])));
    const purchases: AtsPurchase[] = recs.map((r) => {
      const wh = own.find((x) => x.sourceId === r.invoiceId && x.sourceEntity === SOURCE.withholding);
      const lc = own.find((x) => x.sourceId === r.invoiceId && x.sourceEntity === SOURCE.purchaseSettlement);
      const hasVat = r.taxes.some((t) => t.kind === 'vat' && dec(t.amount).gt(0));
      return {
        sustento: hasVat ? '01' : '02',
        supplier: { idType: r.supplier.idType, idNumber: r.supplier.idNumber, name: r.supplier.legalName, isCompany: r.supplier.kind === 'organization' },
        docType: r.docKind === 'purchase_settlement' ? '03' : '01', number: r.number, issueDate: r.docDate, registeredOn: r.postedOn,
        authorization: lc?.accessKey ?? r.authorization ?? '', taxes: r.taxes.map(atsTax), withholdings: r.withholdings.map(atsTax),
        withholding: wh ? { number: wh.number, date: wh.issueDate, authorization: wh.accessKey } : null,
        paymentMethods: [...new Set(r.paymentMethods.map((m) => PAYMENT[m] ?? '20'))], total: r.total,
      };
    });
    const docs = await this.salesDocs(from, to);
    const sales: AtsSale[] = docs.filter((d) => !d.annulmentStatus || d.annulmentStatus !== 'annulled').map((d) => {
      const s = d.snapshot as unknown as FiscalDocumentSnapshot;
      return {
        customer: { idType: s.customer.idType, idNumber: s.customer.idNumber, name: s.customer.legalName, isCompany: s.customer.idType === 'tax_id' },
        docType: d.docType as '01' | '04' | '05', taxes: s.taxes.map((t) => atsTax({ ...t, locData: t.locData })),
        paymentMethods: [...new Set(s.payments.map((p) => PAYMENT[p.method] ?? '20'))],
      };
    });
    const cancelled = docs.filter((d) => d.annulmentStatus === 'annulled').map((d) => ({ docType: d.docType, number: d.number, authorization: d.accessKey }));
    const input = {
      ruc: issuer.ruc, legalName: issuer.legalName, year, month, establishments: await this.establishments(), purchases, sales,
      includeElectronicSales: opts.includeElectronicSales ?? true, cancelled,
    };
    const xml = buildAtsXml(input);
    const sum = (xs: AtsTax[][], f: (t: AtsTax) => boolean, k: 'base' | 'amount') => xs.flat().filter(f).reduce((a, t) => a.plus(t[k]), dec(0)).toFixed(2);
    return {
      xml, fileName: atsFileName(year, month),
      summary: {
        purchases: purchases.length, sales: sales.length, cancelled: cancelled.length,
        purchasesTaxed: sum(purchases.map((p) => p.taxes), (t) => t.kind === 'vat' && dec(t.rate).gt(0), 'base'),
        purchasesVat: sum(purchases.map((p) => p.taxes), (t) => t.kind === 'vat', 'amount'),
        incomeWithheld: sum(purchases.map((p) => p.withholdings), (t) => t.kind === 'withholding_income', 'amount'),
        vatWithheld: sum(purchases.map((p) => p.withholdings), (t) => t.kind === 'withholding_vat', 'amount'),
        salesTaxed: sum(sales.filter((s) => s.docType !== '04').map((s) => s.taxes), (t) => t.kind === 'vat' && dec(t.rate).gt(0), 'base'),
        salesVat: sum(sales.filter((s) => s.docType !== '04').map((s) => s.taxes), (t) => t.kind === 'vat', 'amount'),
      },
    };
  }

  async atsZip(year: number, month: number, opts: { includeElectronicSales?: boolean } = {}) {
    const { xml, fileName } = await this.atsData(year, month, opts);
    return { fileName: `${fileName}.zip`, body: Buffer.from(zipSync({ [`${fileName}.xml`]: strToU8(xml) }, { level: 9 })) };
  }

  // ---------------- RDEP and Formulario 107 ----------------

  private async payrollYear(year: number) {
    let rows;
    try {
      rows = await (await this.ports.resolve(PayrollDataPortToken)).yearSummary(year);
    } catch (e) {
      if ((e as Error).message.includes('No implementation')) throw new DomainError('PAYROLL_REQUIRED', 'Active el módulo de nómina para generar el RDEP', 'business_rule');
      throw e;
    }
    const table = (await this.params.get<Bracket[]>('ec.payroll', 'income_tax_table', `${year}-12-31`)) ?? [];
    const employees: Array<RdepEmployee & { employeeId: string; email: string | null }> = rows.map((r) => ({
      employeeId: r.employeeId, email: r.party.email, idType: r.party.idType, idNumber: r.party.idNumber, legalName: r.party.legalName, establishment: r.branchCode,
      familyBurdens: Number(r.custom.cargas_familiares ?? r.custom.family_burdens ?? 0) || 0, disability: null, totals: r.totals,
      personalExpenseRebate: r.lastVariables.REBAJA_GASTOS_PERSONALES ?? '0',
    }));
    return { employees, table };
  }

  async rdep(year: number) {
    const issuer = await this.ec.issuer();
    const { employees, table } = await this.payrollYear(year);
    const xml = buildRdepXml({ ruc: issuer.ruc, year, employees, table });
    return { fileName: `RDEP${year}.xml`, body: Buffer.from(xml, 'utf8'), employees: employees.length };
  }

  async rdepPreview(year: number) {
    const { employees, table } = await this.payrollYear(year);
    return employees.map((e) => {
      const f = rdepFigures(e, table);
      return { employeeId: e.employeeId, idNumber: e.idNumber, name: e.legalName, taxable: f.taxable.toFixed(2), iess: f.iess.toFixed(2), base: f.base.toFixed(2),
        caused: f.caused.toFixed(2), rebate: f.rebate.toFixed(2), afterRebate: f.afterRebate.toFixed(2), withheld: f.withheld.toFixed(2),
        difference: f.afterRebate.minus(f.withheld).toFixed(2) };
    });
  }

  /** Formulario 107 (comprobante de retenciones en relación de dependencia) for one employee, as PDF. */
  async form107(year: number, employeeId: string): Promise<Buffer> {
    const issuer = await this.ec.issuer();
    const { employees, table } = await this.payrollYear(year);
    const e = employees.find((x) => x.employeeId === employeeId);
    if (!e) throw new DomainError('NOT_FOUND', 'El empleado no tiene roles de pago aprobados en ese año', 'not_found');
    const f = rdepFigures(e, table);
    const n = splitName(e.legalName);
    const row = (label: string, v: { toFixed(n: number): string }) => `<tr><td>${label}</td><td class="r">${v.toFixed(2)}</td></tr>`;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Helvetica,Arial,sans-serif;font-size:9.5pt;color:#111;margin:24px}h1{font-size:12pt;margin:0}h2{font-size:10pt;margin:14px 0 4px;background:#e9eef1;padding:4px 6px}
      table{width:100%;border-collapse:collapse}td,th{border:1px solid #999;padding:4px 6px}.c{width:48px;text-align:center}.r{text-align:right;width:110px}.muted{color:#555;font-size:8pt}
    </style></head><body>
      <h1>FORMULARIO 107 — COMPROBANTE DE RETENCIONES EN LA FUENTE DEL IMPUESTO A LA RENTA POR INGRESOS DEL TRABAJO EN RELACIÓN DE DEPENDENCIA</h1>
      <p class="muted">Ejercicio fiscal ${year} · Generado por el ERP a partir de los roles de pago aprobados</p>
      <h2>Empleador / agente de retención</h2>
      <table><tr><th>RUC</th><td>${issuer.ruc}</td><th>Razón social</th><td>${esc(issuer.legalName)}</td></tr></table>
      <h2>Trabajador</h2>
      <table><tr><th>Cédula / pasaporte</th><td>${esc(e.idNumber)}</td><th>Apellidos y nombres</th><td>${esc(`${n.surnames} ${n.names}`)}</td></tr></table>
      <h2>Liquidación del impuesto</h2>
      <table>
        ${row('Sueldos y salarios', f.salary)}${row('Sobresueldos, comisiones, bonos y otras remuneraciones gravadas', f.other)}
        ${row('Décimo tercer sueldo', f.d13)}${row('Décimo cuarto sueldo', f.d14)}${row('Fondo de reserva', f.reserveFund)}
        ${row('(-) Aporte personal IESS con este empleador', f.iess)}${row('Base imponible gravada', f.base)}
        ${row('Impuesto a la renta causado', f.caused)}${row('(-) Rebaja por gastos personales', f.rebate)}
        ${row('Impuesto a la renta causado después de la rebaja', f.afterRebate)}${row('Valor del impuesto retenido por este empleador', f.withheld)}
      </table>
      <p class="muted">Valores para el formulario 107 del ejercicio; transcríbalos en el formato vigente publicado por el SRI.</p>
      <br><br><table style="border:0"><tr><td style="border:0;border-top:1px solid #000;width:45%;text-align:center">Firma del agente de retención</td><td style="border:0"></td>
      <td style="border:0;border-top:1px solid #000;width:45%;text-align:center">Firma del trabajador</td></tr></table>
    </body></html>`;
    return this.pdf.fromHtml(html);
  }

  // ---------------- 103 / 104 ----------------

  /**
   * Figures that support formularios 103 (withholdings) and 104 (VAT) for a month, grouped by SRI code and rate. They
   * come from posted documents; the declaration itself is filed in SRI en Línea.
   */
  async declarations(year: number, month: number) {
    const { from, to } = monthRange(year, month);
    const recs = (await this.purchases(from, to)).filter((r) => r.status === 'posted');
    const group = <T>(items: T[], key: (t: T) => string) => {
      const m = new Map<string, T[]>();
      for (const i of items) m.set(key(i), [...(m.get(key(i)) ?? []), i]);
      return [...m.entries()];
    };
    const income = recs.flatMap((r) => r.withholdings.filter((w) => w.kind === 'withholding_income'));
    const vatWh = recs.flatMap((r) => r.withholdings.filter((w) => w.kind === 'withholding_vat'));
    const form103 = group(income, (w) => sri(w).codigoRetencion ?? w.code).map(([code, ws]) => ({
      code, name: ws[0]!.name, rate: ws[0]!.rate, base: ws.reduce((a, w) => a.plus(w.base), dec(0)).toFixed(2), withheld: ws.reduce((a, w) => a.plus(w.amount), dec(0)).toFixed(2),
    })).sort((a, b) => a.code.localeCompare(b.code));
    const docs = (await this.salesDocs(from, to)).filter((d) => d.annulmentStatus !== 'annulled');
    const salesTaxes = docs.flatMap((d) => ((d.snapshot as unknown as FiscalDocumentSnapshot).taxes ?? []).map((t) => ({ ...t, sign: d.docType === '04' ? -1 : 1 })));
    const byRate = (taxes: Array<Tax & { sign?: number }>) => group(taxes.filter((t) => t.kind === 'vat'), (t) => `${sri(t).codigoPorcentaje ?? ''}|${dec(t.rate).toString()}`)
      .map(([k, ts]) => ({
        sriCode: k.split('|')[0], rate: k.split('|')[1],
        base: ts.reduce((a, t) => a.plus(dec(t.base).times(t.sign ?? 1)), dec(0)).toFixed(2), vat: ts.reduce((a, t) => a.plus(dec(t.amount).times(t.sign ?? 1)), dec(0)).toFixed(2),
      }));
    return {
      period: { year, month, from, to },
      form103: { lines: form103, total: form103.reduce((a, l) => a.plus(l.withheld), dec(0)).toFixed(2) },
      form104: {
        sales: byRate(salesTaxes), purchases: byRate(recs.flatMap((r) => r.taxes)),
        vatWithheldBySupplierRate: group(vatWh, (w) => dec(w.rate).toString()).map(([rate, ws]) => ({ rate, withheld: ws.reduce((a, w) => a.plus(w.amount), dec(0)).toFixed(2) })),
        salesVat: salesTaxes.filter((t) => t.kind === 'vat').reduce((a, t) => a.plus(dec(t.amount).times(t.sign)), dec(0)).toFixed(2),
        purchasesVat: recs.flatMap((r) => r.taxes).filter((t) => t.kind === 'vat').reduce((a, t) => a.plus(t.amount), dec(0)).toFixed(2),
      },
      note: 'Las retenciones que le hicieron sus clientes se registran como cobros con forma de pago "retención"; súmelas desde Ventas → Cobros.',
    };
  }
}
