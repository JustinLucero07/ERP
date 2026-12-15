import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { ScheduledTask, WidgetData } from '@erp/module-sdk';
import { DomainError } from '@erp/kernel';
import { MailService } from '../metadata/mail.service.js';
import { DashboardService, type WidgetResult } from '../onboarding/dashboard.service.js';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import type { RequestContext } from '../platform/context.js';
import { DbService } from '../platform/db/db.service.js';
import { company, userAccount, userPreference } from '../platform/db/schema.js';
import { type Insight, InsightsService } from './insights.service.js';

export interface DigestPreference { enabled: boolean; hour: number; lastSent?: string | null }

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const money = new Intl.NumberFormat('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 2 });
const fmt = (v: unknown, kind: 'money' | 'number' | 'pct' | 'text' | 'date' | 'boolean' = 'text') => {
  if (v === null || v === undefined || v === '') return '—';
  if (kind === 'money') return `$ ${money.format(Number(v))}`;
  if (kind === 'number') return number.format(Number(v));
  if (kind === 'pct') return `${number.format(Number(v))} %`;
  return String(v);
};
const TONE = { neutral: '#7b8794', ok: '#1f7a4d', warn: '#8a5a00', danger: '#b42318', info: '#0e5a6b' } as const;

/** One indicator as e-mail HTML (inline styles: mail clients ignore style sheets). */
function widgetHtml(w: WidgetResult): string {
  const d = w.data as WidgetData | null;
  if (!d || w.error) return '';
  let body = '';
  if (d.kind === 'kpi') {
    body = `<div style="font-size:24px;font-weight:600;color:#1d2733">${esc(fmt(d.value, d.format))}</div>${d.caption ? `<div style="color:#4a5868;font-size:13px">${esc(d.caption)}</div>` : ''}`;
  } else if (d.kind === 'list') {
    if (!d.items.length) body = `<div style="color:#7b8794;font-size:13px">${esc(d.empty ?? 'Sin novedades')}</div>`;
    else body = `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px">${d.items.slice(0, 6).map((i) => `<tr><td style="padding:4px 0;border-top:1px solid #eef1f4"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${TONE[i.tone ?? 'neutral']};margin-right:6px"></span>${esc(i.label)}</td><td style="padding:4px 0;border-top:1px solid #eef1f4;text-align:right;color:#4a5868">${esc(i.value ?? '')}</td></tr>`).join('')}</table>`;
  } else if (d.kind === 'table') {
    if (!d.rows.length) return '';
    body = `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px">${d.rows.slice(0, 6).map((r) => `<tr>${d.columns.map((c) => `<td style="padding:4px 0;border-top:1px solid #eef1f4;${c.type === 'money' || c.type === 'number' ? 'text-align:right;' : ''}">${esc(fmt(r[c.key], c.type))}</td>`).join('')}</tr>`).join('')}</table>`;
  } else {
    const last = d.points.at(-1);
    if (!last) return '';
    body = `<div style="font-size:13px;color:#4a5868">${esc(last.label)}: <strong style="color:#1d2733">${esc(fmt(last.value, d.format))}</strong></div>`;
  }
  return `<div style="border:1px solid #dce2e8;border-radius:8px;padding:12px 14px;margin:0 0 10px"><div style="font-weight:600;font-size:14px;margin-bottom:6px;color:#1d2733">${esc(w.label)}</div>${body}</div>`;
}

export function digestHtml(input: { companyName: string; userName: string; date: string; widgets: WidgetResult[]; insights: Insight[]; link: string }): string {
  const alerts = input.insights.slice(0, 8);
  return `<!doctype html><html lang="es"><body style="margin:0;background:#f5f7f9;font-family:Arial,Helvetica,sans-serif;color:#1d2733">
<div style="max-width:620px;margin:0 auto;padding:24px 16px">
  <div style="font-size:12px;color:#7b8794">${esc(input.companyName)} · ${esc(input.date)}</div>
  <h1 style="font-size:20px;margin:4px 0 16px">Buenos días, ${esc(input.userName.split(' ')[0])}: así está su negocio hoy</h1>
  ${alerts.length ? `<div style="border:1px solid #f1d39a;background:#fdf3dc;border-radius:8px;padding:12px 14px;margin:0 0 12px"><div style="font-weight:600;font-size:14px;margin-bottom:6px">Atención</div>${alerts.map((a) => `<div style="font-size:13px;padding:3px 0"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${TONE[a.severity === 'danger' ? 'danger' : a.severity === 'warn' ? 'warn' : 'info']};margin-right:6px"></span><strong>${esc(a.title)}</strong>${a.body ? ` — ${esc(a.body)}` : ''}</div>`).join('')}</div>` : ''}
  ${input.widgets.map(widgetHtml).join('')}
  <p style="text-align:center;margin:20px 0"><a href="${esc(input.link)}" style="background:#0e5a6b;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600;font-size:14px">Abrir el sistema</a></p>
  <p style="font-size:11px;color:#7b8794;text-align:center">Recibe este resumen porque lo activó en Mi cuenta → Resumen diario. Desde ahí puede cambiar la hora o desactivarlo.</p>
</div></body></html>`;
}

/**
 * Daily summary by e-mail: the user's own home indicators (same permissions as on screen) and the smart alerts,
 * at the hour the user chose, in the company's time zone.
 */
@Injectable()
export class DigestService {
  private readonly logger = new Logger('Resumen diario');
  constructor(
    private readonly db: DbService, private readonly dashboard: DashboardService, private readonly insights: InsightsService,
    private readonly mail: MailService, @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Builds and sends the summary of the active company to the current user. */
  async sendToCurrentUser(): Promise<{ to: string }> {
    const userId = this.db.ctx.userId;
    if (!userId) throw new DomainError('FORBIDDEN', 'Solo para usuarios', 'forbidden');
    const [u] = await this.db.system(() => this.db.q.select({ email: userAccount.email, name: userAccount.fullName }).from(userAccount).where(eq(userAccount.id, userId)));
    const [c] = await this.db.q.select({ legal: company.legalName, trade: company.tradeName, tz: company.timezone }).from(company).where(eq(company.id, this.db.companyId));
    const date = new Date().toLocaleDateString('es-EC', { timeZone: c?.tz ?? 'America/Guayaquil', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const html = digestHtml({
      companyName: c?.trade ?? c?.legal ?? '', userName: u?.name ?? '', date, widgets: await this.dashboard.all(), insights: await this.insights.list(),
      link: this.config.CORS_ORIGIN.split(',')[0]!.trim().replace(/\/+$/, ''),
    });
    await this.mail.send({ to: u!.email, subject: `Resumen de ${c?.trade ?? c?.legal ?? 'su empresa'} — ${date}`, html });
    return { to: u!.email };
  }

  /** Worker: sends every summary whose hour arrived today and was not sent yet (claimed first, so never twice). */
  async sendDue(now = new Date()): Promise<number> {
    const subs = await this.db.system(() => this.db.q.select({
      id: userPreference.id, value: userPreference.value, userId: userPreference.userId, companyId: userPreference.companyId,
      tenantId: userAccount.tenantId, isTenantAdmin: userAccount.isTenantAdmin, tz: company.timezone,
    }).from(userPreference).innerJoin(userAccount, eq(userAccount.id, userPreference.userId)).innerJoin(company, eq(company.id, userPreference.companyId))
      .where(and(eq(userPreference.key, 'digest'), sql`${userPreference.value}->>'enabled' = 'true'`, eq(userAccount.status, 'active'), eq(company.status, 'active'))));
    let sent = 0;
    for (const s of subs) {
      const tz = s.tz ?? 'America/Guayaquil';
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
      const pref = s.value as DigestPreference;
      if (pref.lastSent === today || hour < Number(pref.hour ?? 7)) continue;
      const claimed = await this.db.system(() => this.db.q.update(userPreference).set({ value: { ...pref, lastSent: today } })
        .where(and(eq(userPreference.id, s.id), sql`coalesce(${userPreference.value}->>'lastSent', '') <> ${today}`)).returning({ id: userPreference.id }));
      if (!claimed.length) continue;
      const ctx: RequestContext = { tenantId: s.tenantId, userId: s.userId, companyId: s.companyId, isTenantAdmin: s.isTenantAdmin, requestId: `digest:${s.id}`, system: false };
      try { await this.db.runIsolated(ctx, () => this.sendToCurrentUser()); sent++; } catch (e) { this.logger.error(`Resumen ${s.id}: ${(e as Error).message}`); }
    }
    return sent;
  }
}

/** Every 10 minutes: daily summaries whose hour arrived. */
@Injectable()
export class DigestTask implements ScheduledTask {
  constructor(private readonly db: DbService, private readonly digest: DigestService) {}
  async run() { await this.db.runIsolated({ tenantId: null, userId: null, companyId: null, isTenantAdmin: false, requestId: 'digest:due', system: true }, () => this.digest.sendDue()); }
}
