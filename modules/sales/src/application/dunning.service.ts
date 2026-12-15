import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ScheduledTask } from '@erp/module-sdk';
import { companyToday, DbService, MailService, moneyText } from '@erp/core';
import { newId } from '@erp/kernel';

export interface DunningStep { days: number; subject: string; message: string }
export interface DunningPolicy { enabled: boolean; steps: DunningStep[]; excludedPartyIds: string[]; version: number }

export const DEFAULT_STEPS: DunningStep[] = [
  { days: -3, subject: 'Recordatorio: su factura {{factura}} vence el {{vence}}', message: 'Estimado(a) {{cliente}}:\n\nLe recordamos que la factura {{factura}} por {{saldo}} vence el {{vence}}. Si ya realizó el pago, por favor ignore este mensaje.' },
  { days: 0, subject: 'Su factura {{factura}} vence hoy', message: 'Estimado(a) {{cliente}}:\n\nHoy vence la factura {{factura}} con un saldo de {{saldo}}. Le agradecemos realizar el pago o enviarnos el comprobante.' },
  { days: 7, subject: 'Factura {{factura}} vencida hace {{dias}} días', message: 'Estimado(a) {{cliente}}:\n\nLa factura {{factura}} venció el {{vence}} y mantiene un saldo de {{saldo}}. Por favor regularice el pago o comuníquese con nosotros.' },
  { days: 15, subject: 'Segundo aviso: factura {{factura}} vencida', message: 'Estimado(a) {{cliente}}:\n\nNo hemos recibido el pago de la factura {{factura}} (saldo {{saldo}}, vencida desde el {{vence}}). Le pedimos comunicarse con nosotros a la brevedad.' },
];
/** A reminder whose day passed while the server was off is still sent within this many days, never later. */
const CATCH_UP_DAYS = 3;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ddmmyyyy = (d: string) => d.split('-').reverse().join('/');
export const fill = (text: string, vars: Record<string, string>) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => vars[k] ?? m);

interface Due { invoice_id: string; number: string; doc_date: string; due_date: string; balance: string; customer_id: string; customer: string; email: string | null }

/**
 * Automatic collection reminders: the company defines steps relative to the due date (3 days before, the day, 7 and 15
 * days after…); every open invoice gets each step once by e-mail, with the customer's open invoices listed.
 */
@Injectable()
export class DunningService {
  private readonly logger = new Logger('Cobranza');
  constructor(private readonly db: DbService, private readonly mail: MailService) {}

  async policy(): Promise<DunningPolicy> {
    const [r] = (await this.db.q.execute(sql`select enabled, steps, excluded_party_ids, version from sales.dunning_policy where company_id = ${this.db.companyId}`)).rows as Array<{ enabled: boolean; steps: DunningStep[]; excluded_party_ids: string[]; version: number }>;
    return r ? { enabled: r.enabled, steps: r.steps, excludedPartyIds: r.excluded_party_ids ?? [], version: r.version } : { enabled: false, steps: DEFAULT_STEPS, excludedPartyIds: [], version: 0 };
  }

  async savePolicy(p: Omit<DunningPolicy, 'version'>): Promise<DunningPolicy> {
    const steps = [...p.steps].sort((a, b) => a.days - b.days);
    const ids = sql`${`{${p.excludedPartyIds.join(',')}}`}::uuid[]`;
    await this.db.q.execute(sql`insert into sales.dunning_policy (company_id, enabled, steps, excluded_party_ids, updated_by)
      values (${this.db.companyId}, ${p.enabled}, ${JSON.stringify(steps)}::jsonb, ${ids}, ${this.db.ctx.userId})
      on conflict (company_id) do update set enabled = excluded.enabled, steps = excluded.steps, excluded_party_ids = excluded.excluded_party_ids,
        updated_at = now(), updated_by = excluded.updated_by, version = sales.dunning_policy.version + 1`);
    return this.policy();
  }

  log(limit = 100) {
    return this.db.q.execute(sql`select l.id, l.sent_at, l.step_days, l.email, l.status, l.message, i.id as invoice_id, i.number, c.legal_name as customer
      from sales.dunning_log l join sales.invoice i on i.id = l.invoice_id join core.party c on c.id = i.customer_id
      where l.company_id = ${this.db.companyId} order by l.sent_at desc limit ${limit}`).then((r) => r.rows);
  }

  /** Sends the reminders due today in the active company; returns what happened. */
  async runCompany(): Promise<{ sent: number; skipped: number; failed: number }> {
    const p = await this.policy();
    const out = { sent: 0, skipped: 0, failed: 0 };
    if (!p.enabled || !p.steps.length) return out;
    const today = await companyToday(this.db);
    const [co] = (await this.db.q.execute(sql`select coalesce(trade_name, legal_name) as name from core.company where id = ${this.db.companyId}`)).rows as Array<{ name: string }>;
    // latest step first: an invoice gets only the most recent reminder that applies (on its due day the customer must
    // not also receive "vence en 3 días"), and never an earlier one after a later one was sent
    const handled = new Set<string>();
    for (const step of [...p.steps].sort((a, b) => b.days - a.days)) {
      const due = (await this.db.q.execute(sql`select i.id as invoice_id, i.number, i.doc_date::text as doc_date, i.due_date::text as due_date, i.balance,
          c.id as customer_id, c.legal_name as customer, c.email
        from sales.invoice i join core.party c on c.id = i.customer_id
        where i.company_id = ${this.db.companyId} and i.status = 'posted' and i.balance > 0
          and i.due_date + ${step.days}::int between ${today}::date - ${CATCH_UP_DAYS}::int and ${today}::date
          and not exists (select 1 from sales.dunning_log l where l.invoice_id = i.id and l.step_days >= ${step.days})
        order by i.due_date limit 200`)).rows as unknown as Due[];
      for (const d of due) {
        if (handled.has(d.invoice_id)) continue;
        handled.add(d.invoice_id);
        const skip = p.excludedPartyIds.includes(d.customer_id) ? 'Cliente excluido de la cobranza automática' : !d.email ? 'El cliente no tiene correo' : null;
        // claim the step first: a second worker (or a retry) finds the row and does not send twice
        const claimed = (await this.db.q.execute(sql`insert into sales.dunning_log (id, company_id, invoice_id, step_days, email, status, message)
          values (${newId()}, ${this.db.companyId}, ${d.invoice_id}, ${step.days}, ${d.email}, ${skip ? 'skipped' : 'sent'}, ${skip})
          on conflict (invoice_id, step_days) do nothing returning id`)).rows as Array<{ id: string }>;
        if (!claimed.length) continue;
        if (skip) { out.skipped++; continue; }
        try {
          await this.send(d, step, co?.name ?? '', today);
          out.sent++;
        } catch (e) {
          out.failed++;
          await this.db.q.execute(sql`update sales.dunning_log set status = 'failed', message = ${(e as Error).message.slice(0, 300)} where id = ${claimed[0]!.id} and company_id = ${this.db.companyId}`);
        }
      }
    }
    return out;
  }

  private async send(d: Due, step: DunningStep, company: string, today: string) {
    const open = (await this.db.q.execute(sql`select number, doc_date::text as doc_date, due_date::text as due_date, balance from sales.invoice
      where company_id = ${this.db.companyId} and customer_id = ${d.customer_id} and status = 'posted' and balance > 0 order by due_date`)).rows as Array<{ number: string; doc_date: string; due_date: string; balance: string }>;
    const late = Math.max(0, Math.round((Date.parse(today) - Date.parse(d.due_date)) / 86_400_000));
    const vars = { cliente: d.customer, factura: d.number, vence: ddmmyyyy(d.due_date), saldo: moneyText(d.balance), dias: String(late), empresa: company };
    const total = open.reduce((a, r) => a + Number(r.balance), 0);
    const text = fill(step.message, vars);
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1d2733;max-width:600px">
      ${text.split('\n').map((l) => (l ? `<p style="margin:0 0 10px">${esc(l)}</p>` : '')).join('')}
      <p style="margin:16px 0 6px;font-weight:600">Estado de cuenta al ${esc(ddmmyyyy(today))}</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px"><tr style="background:#e6f0f2"><th style="text-align:left;padding:6px">Factura</th><th style="text-align:left;padding:6px">Emisión</th><th style="text-align:left;padding:6px">Vence</th><th style="text-align:right;padding:6px">Saldo</th></tr>
      ${open.map((r) => `<tr><td style="padding:6px;border-top:1px solid #dce2e8">${esc(r.number)}</td><td style="padding:6px;border-top:1px solid #dce2e8">${esc(ddmmyyyy(r.doc_date))}</td><td style="padding:6px;border-top:1px solid #dce2e8;${r.due_date < today ? 'color:#b42318;font-weight:600' : ''}">${esc(ddmmyyyy(r.due_date))}</td><td style="padding:6px;border-top:1px solid #dce2e8;text-align:right">${esc(moneyText(r.balance))}</td></tr>`).join('')}
      <tr><td colspan="3" style="padding:6px;border-top:2px solid #1d2733;font-weight:600">Total pendiente</td><td style="padding:6px;border-top:2px solid #1d2733;text-align:right;font-weight:600">${esc(moneyText(total))}</td></tr></table>
      <p style="margin:16px 0 0;color:#4a5868">${esc(company)}</p></div>`;
    await this.mail.send({ to: d.email!, subject: fill(step.subject, vars), text: `${text}\n\nTotal pendiente: ${moneyText(total)}\n\n${company}`, html });
  }

  /** Worker: every company with the policy enabled. */
  async runAll(): Promise<number> {
    const companies = await this.db.system(() => this.db.q.execute(sql`select p.company_id, c.tenant_id from sales.dunning_policy p join core.company c on c.id = p.company_id
      where p.enabled and c.status = 'active'`).then((r) => r.rows as Array<{ company_id: string; tenant_id: string }>));
    let sent = 0;
    for (const c of companies) {
      try {
        const r = await this.db.runIsolated({ tenantId: c.tenant_id, userId: null, companyId: c.company_id, isTenantAdmin: false, requestId: `dunning:${c.company_id}`, system: false }, () => this.runCompany());
        sent += r.sent;
      } catch (e) { this.logger.error(`Cobranza ${c.company_id}: ${(e as Error).message}`); }
    }
    return sent;
  }
}

/** Every 30 minutes: reminders whose day arrived. */
@Injectable()
export class DunningTask implements ScheduledTask {
  constructor(private readonly db: DbService, private readonly dunning: DunningService) {}
  async run() { await this.db.runIsolated({ tenantId: null, userId: null, companyId: null, isTenantAdmin: false, requestId: 'dunning:due', system: true }, () => this.dunning.runAll()); }
}
