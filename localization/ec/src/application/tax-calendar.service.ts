import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { CashflowItem, CashflowSource, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { coreTables, DbService, moneyText, ParametersService } from '@erp/core';
import { DomainError, newId } from '@erp/kernel';
import { daysBetween, dueDate, type DueTable, lightFor, monthName, shiftMonth } from '../domain/tax-calendar.js';
import { certificate } from '../infrastructure/schema.js';
import { EcContext } from './ec-context.service.js';
import { FilingsService } from './filings.service.js';

export type ObligationCode = '104' | '103' | 'ats';
export interface Obligation {
  code: ObligationCode; label: string; period: string; periodLabel: string; due: string; daysLeft: number;
  amount: string | null; detail: string | null; filed: { at: string; reference: string | null } | null; light: 'ok' | 'warn' | 'danger';
}
export interface TaxAlert { severity: 'info' | 'warn' | 'danger'; title: string; body: string; link: string | null }

const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
const dec2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
const UNAUTHORIZED = ['pending', 'signed', 'sent', 'rejected', 'error'];

/**
 * "Semáforo tributario": the SRI obligations due in a month (IVA 104 and withholdings 103 of the previous month, ATS of
 * the month set in the parameters), with their due date by the RUC, the estimated amount from the posted documents,
 * whether the user marked them as filed, and the alerts to fix before filing.
 */
@Injectable()
export class TaxCalendarService {
  constructor(private readonly db: DbService, private readonly ec: EcContext, private readonly filings: FilingsService, private readonly params: ParametersService) {}

  private async rules() {
    const [table, offset, holidays] = await Promise.all([
      this.params.get<DueTable>('ec.tax', 'due_day_by_ninth_digit'), this.params.get<number>('ec.tax', 'ats_month_offset'), this.params.get<string[]>('ec.tax', 'holidays'),
    ]);
    return { table, offset: Number(offset ?? 2), holidays: holidays ?? [] };
  }

  private async ruc() {
    const [c] = await this.db.q.select({ taxId: coreTables.company.taxId }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    if (!c || !/^\d{13}$/.test(c.taxId)) throw new DomainError('EC_ISSUER_RUC', 'La empresa necesita un RUC de 13 dígitos para calcular sus vencimientos', 'business_rule');
    return c.taxId;
  }

  private async filedMarks(periods: string[]) {
    const rows = (await this.db.q.execute(sql`select code, period, reference, filed_at::text as filed_at from loc_ec.tax_filing where period in ${periods.length ? sql`(${sql.join(periods.map((p) => sql`${p}`), sql`, `)})` : sql`('')`}`)).rows as Array<{ code: string; period: string; reference: string | null; filed_at: string }>;
    return new Map(rows.map((r) => [`${r.code}|${r.period}`, { at: r.filed_at, reference: r.reference }]));
  }

  /** Obligations due in the month (year, 1–12). */
  async obligations(year: number, month: number): Promise<Obligation[]> {
    const ruc = await this.ruc();
    const { table, offset, holidays } = await this.rules();
    const today = await this.ec.today();
    const prev = shiftMonth(year, month, -1);
    const ats = shiftMonth(year, month, -offset);
    const due = dueDate(year, month, ruc, table, holidays);
    const marks = await this.filedMarks([ym(prev.year, prev.month), ym(ats.year, ats.month)]);
    // amounts only once the declared month is over: before that they would change
    const closed = ym(prev.year, prev.month) < today.slice(0, 7);
    let vat: string | null = null; let vatDetail: string | null = null; let wh: string | null = null; let whDetail: string | null = null;
    if (closed) {
      const d = await this.filings.declarations(prev.year, prev.month);
      const vatWithheld = d.form104.vatWithheldBySupplierRate.reduce((a, r) => a + Number(r.withheld), 0);
      const net = Number(d.form104.salesVat) - Number(d.form104.purchasesVat);
      vat = dec2(Math.max(net, 0) + vatWithheld);
      vatDetail = `IVA en ventas ${moneyText(d.form104.salesVat)} − IVA en compras ${moneyText(d.form104.purchasesVat)}${net < 0 ? ` = crédito tributario de ${moneyText(-net)}` : ''}${vatWithheld ? ` + IVA retenido a proveedores ${moneyText(vatWithheld)}` : ''}. Las retenciones de IVA que le hicieron sus clientes reducen este valor.`;
      wh = dec2(Number(d.form103.total));
      whDetail = `${d.form103.lines.length} ${d.form103.lines.length === 1 ? 'código' : 'códigos'} de retención en compras del mes.`;
    }
    const make = (code: ObligationCode, label: string, p: { year: number; month: number }, amount: string | null, detail: string | null): Obligation => {
      const period = ym(p.year, p.month);
      const filed = marks.get(`${code}|${period}`) ?? null;
      const daysLeft = daysBetween(today, due);
      return { code, label, period, periodLabel: monthName(p.year, p.month), due, daysLeft, amount, detail, filed, light: lightFor(daysLeft, Boolean(filed)) };
    };
    return [
      make('104', 'Declaración de IVA (formulario 104)', prev, vat, vatDetail),
      make('103', 'Retenciones en la fuente (formulario 103)', prev, wh, whDetail),
      make('ats', 'Anexo transaccional simplificado (ATS)', ats, null, 'Se genera en Facturación electrónica → Anexos y declaraciones.'),
    ];
  }

  /** What to fix before filing. */
  async alerts(year: number, month: number): Promise<TaxAlert[]> {
    const out: TaxAlert[] = [];
    const today = await this.ec.today();
    const prev = shiftMonth(year, month, -1);
    const from = `${ym(prev.year, prev.month)}-01`;
    const [pending] = (await this.db.q.execute(sql`select count(*) filter (where status in ('rejected', 'error'))::int as bad, count(*)::int as n
      from loc_ec.edocument where status in (${sql.join(UNAUTHORIZED.map((s) => sql`${s}`), sql`, `)}) and issue_date >= ${from}::date and created_at < now() - interval '1 hour'`)).rows as Array<{ bad: number; n: number }>;
    if (pending && pending.n > 0) {
      out.push({ severity: pending.bad ? 'danger' : 'warn', title: `${pending.n} ${pending.n === 1 ? 'comprobante sin autorizar' : 'comprobantes sin autorizar'}`,
        body: pending.bad ? `${pending.bad} con rechazo o error del SRI: corríjalos y reenvíelos antes de declarar.` : 'Envíelos al SRI: un comprobante sin autorización no tiene validez.', link: '/ec/documents' });
    }
    const s = await this.ec.settings();
    if (s.obligadoContabilidad || s.agenteRetencion || s.contribuyenteEspecial) {
      const missing = await this.filings.purchasesWithoutWithholding(prev.year, prev.month);
      if (missing.length) {
        out.push({ severity: 'warn', title: `${missing.length} ${missing.length === 1 ? 'compra sin retención' : 'compras sin retención'} en ${monthName(prev.year, prev.month)}`,
          body: `Como ${s.agenteRetencion ? 'agente de retención' : 'obligado a llevar contabilidad'} debe retener en las compras que correspondan (por ejemplo ${missing.slice(0, 2).join(', ')}).`,
          link: `/purchasing/invoices?status=posted&from=${from}&to=${ym(prev.year, prev.month)}-${String(new Date(Date.UTC(prev.year, prev.month, 0)).getUTCDate()).padStart(2, '0')}` });
      }
    }
    if (Number(today.slice(8, 10)) <= 7 && today.slice(0, 7) === ym(year, month)) {
      out.push({ severity: 'info', title: `Hasta el 07/${today.slice(5, 7)} puede solicitar anulaciones de ${monthName(prev.year, prev.month)}`,
        body: 'En SRI en Línea → Anulación de comprobantes; luego registre el resultado en el comprobante. Las facturas a consumidor final no se anulan.', link: '/ec/documents' });
    }
    const [cert] = await this.db.q.select({ validTo: certificate.validTo }).from(certificate).where(eq(certificate.companyId, this.db.companyId));
    if (cert) {
      const left = daysBetween(today, cert.validTo.slice(0, 10));
      if (left < 0) out.push({ severity: 'danger', title: 'La firma electrónica está vencida', body: 'No se pueden firmar comprobantes: renuévela y súbala de nuevo.', link: '/ec/settings' });
      else if (left <= 30) out.push({ severity: 'warn', title: `La firma electrónica vence en ${left} ${left === 1 ? 'día' : 'días'}`, body: 'Renuévela a tiempo para no detener la facturación.', link: '/ec/settings' });
    }
    if (s.rimpe !== 'none') {
      out.push({ severity: 'info', title: 'Empresa en el régimen RIMPE', body: 'Los contribuyentes RIMPE declaran el IVA en forma semestral: confirme con su contador cuáles de estas obligaciones aplican.', link: null });
    }
    return out;
  }

  async month(year: number, month: number) {
    return { year, month, obligations: await this.obligations(year, month), alerts: await this.alerts(year, month),
      note: 'Valores estimados con los documentos contabilizados en el sistema; la declaración se presenta en SRI en Línea. Las fechas siguen la tabla del noveno dígito (Configuración → Parámetros).' };
  }

  async markFiled(code: ObligationCode, period: string, reference: string | null) {
    await this.db.q.execute(sql`insert into loc_ec.tax_filing (id, company_id, code, period, reference, filed_by)
      values (${newId()}, ${this.db.companyId}, ${code}, ${period}, ${reference}, ${this.db.ctx.userId}) on conflict (company_id, code, period) do update set reference = excluded.reference, filed_at = now(), filed_by = excluded.filed_by`);
  }

  async unmarkFiled(code: ObligationCode, period: string) {
    await this.db.q.execute(sql`delete from loc_ec.tax_filing where company_id = ${this.db.companyId} and code = ${code} and period = ${period}`);
  }
}

/** Home widget: this month's SRI obligations with their traffic light. */
@Injectable()
export class TaxObligationsWidget implements WidgetProvider {
  constructor(private readonly svc: TaxCalendarService, private readonly ec: EcContext) {}
  async load(): Promise<WidgetData> {
    const today = await this.ec.today();
    const list = await this.svc.obligations(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
    return {
      kind: 'list', link: '/ec/obligations',
      items: list.map((o) => ({
        label: `${o.code === 'ats' ? 'ATS' : `Formulario ${o.code}`} de ${o.periodLabel}`,
        value: o.filed ? 'Presentada' : `${o.daysLeft < 0 ? `Vencida hace ${-o.daysLeft} d` : o.daysLeft === 0 ? 'Vence hoy' : `Vence en ${o.daysLeft} d`}${o.amount ? ` · ${moneyText(o.amount)}` : ''}`,
        tone: o.filed ? 'ok' : o.light, link: '/ec/obligations',
      })),
    };
  }
}

/** Cash-flow forecast: the estimated taxes of the closed months, on their due date, unless already filed. */
@Injectable()
export class TaxCashflow implements CashflowSource {
  constructor(private readonly svc: TaxCalendarService) {}
  async flows(from: string, to: string): Promise<CashflowItem[]> {
    const out: CashflowItem[] = [];
    let { year, month } = { year: Number(from.slice(0, 4)), month: Number(from.slice(5, 7)) };
    for (let i = 0; i < 4 && ym(year, month) <= to.slice(0, 7); i++) {
      for (const o of await this.svc.obligations(year, month)) {
        if (o.filed || !o.amount || Number(o.amount) <= 0 || o.due > to) continue;
        out.push({ date: o.due < from ? from : o.due, amount: -Number(o.amount), kind: 'tax', overdue: o.due < from, label: `${o.label} de ${o.periodLabel}`, link: '/ec/obligations' });
      }
      ({ year, month } = shiftMonth(year, month, 1));
    }
    return out;
  }
}
