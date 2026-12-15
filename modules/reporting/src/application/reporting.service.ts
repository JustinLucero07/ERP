import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, lte, or, sql } from 'drizzle-orm';
import type { DatasetDef } from '@erp/module-sdk';
import { coreTables, DbService, MailService, ModuleActivationService, ModuleRegistry, PdfService, PermissionService, type RequestContext, SpreadsheetService } from '@erp/core';
import { DomainError, forbidden, newId, notFound, todayIn } from '@erp/kernel';
import { buildQuery, ReportError, type ReportDefinition, totals } from '../domain/query.js';
import { nextRun } from '../domain/schedule.js';
import type { ReportingQueries, ReportQuery } from '../contracts/index.js';
import { delivery, report, schedule } from '../infrastructure.js';

export const VIEW_LIMIT = 5000;
export const EXPORT_LIMIT = 50_000;
export interface ReportInput { name: string; description?: string | null; definition: ReportDefinition; chart?: 'none' | 'bar' | 'line'; shared?: boolean }
export interface ScheduleInput { reportId: string; frequency: 'daily' | 'weekly' | 'monthly'; time: string; weekday?: number | null; monthDay?: number | null; recipients: string[];
  format: 'xlsx' | 'pdf'; subject?: string | null; active?: boolean }

const normalize = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
const invalid = (e: unknown) => (e instanceof ReportError ? new DomainError('VALIDATION', e.message, 'validation') : e);

/** Report builder over module datasets, saved reports, exports and e-mail schedules. */
@Injectable()
export class ReportingService implements ReportingQueries {
  private readonly logger = new Logger('Reporting');
  constructor(
    private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService, private readonly sheets: SpreadsheetService, private readonly pdf: PdfService, private readonly mail: MailService,
  ) {}

  private async company() {
    return this.db.memo(`rep:company:${this.db.companyId}`, async () => {
      const [c] = await this.db.q.select({ legalName: coreTables.company.legalName, tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
      return { legalName: c?.legalName ?? '', tz: c?.tz ?? 'America/Guayaquil' };
    });
  }

  // ---------- datasets and ad-hoc runs ----------
  async datasets() {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const out: Array<Omit<DatasetDef, 'sql'> & { module: string }> = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const d of m.datasets ?? []) if (await this.permissions.can(d.permission)) out.push({ code: d.code, label: d.label, description: d.description, permission: d.permission, fields: d.fields, dateField: d.dateField, assistant: d.assistant, module: m.code });
    }
    return out;
  }
  private async dataset(code: string): Promise<DatasetDef> {
    const m = this.registry.all.find((x) => x.datasets?.some((d) => d.code === code));
    const d = m?.datasets?.find((x) => x.code === code);
    if (!m || !d) throw notFound('Fuente de datos', code);
    if (!(await this.activation.isEnabled(this.db.companyId, m.code))) throw new DomainError('MODULE_DISABLED', `El módulo de la fuente ${d.label} no está activo`, 'business_rule');
    await this.permissions.assertCan(d.permission);
    return d;
  }

  async run(def: ReportDefinition | ReportQuery, limit = VIEW_LIMIT) {
    const ds = await this.dataset(def.dataset);
    const { tz } = await this.company();
    let built;
    try { built = buildQuery(ds, { ...def, limit: Math.min(def.limit ?? limit, limit) }, { today: todayIn(tz), maxLimit: limit }); } catch (e) { throw invalid(e); }
    const res = await this.db.q.execute(built.query);
    const rows = (res.rows as Array<Record<string, unknown>>).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, normalize(v)])));
    const cap = Math.min(def.limit ?? limit, limit);
    return { dataset: { code: ds.code, label: ds.label }, columns: built.columns, rows, totals: totals(built.columns, rows, def), truncated: rows.length >= cap };
  }

  async exportFile(def: ReportDefinition, format: 'xlsx' | 'pdf', title?: string | null) {
    const r = await this.run(def, EXPORT_LIMIT);
    const c = await this.company();
    const name = title || r.dataset.label;
    const subtitle = `${c.legalName} · generado el ${todayIn(c.tz)}${r.truncated ? ` · primeras ${EXPORT_LIMIT} filas` : ''}`;
    const rows = r.totals ? [...r.rows, { ...Object.fromEntries(r.columns.map((col, i) => [col.key, i === 0 ? 'Total' : ''])), ...r.totals, _bold: true }] : r.rows;
    const spec = [{ name: name.slice(0, 31), title: name, subtitle, rows, columns: r.columns.map((col) => ({ key: col.key, header: col.label, type: col.type === 'boolean' ? 'text' as const : col.type })) }];
    const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().slice(0, 60) || 'reporte';
    if (format === 'pdf') {
      return { filename: `${slug}.pdf`, mime: 'application/pdf', body: await this.pdf.fromHtml(this.sheets.toHtml(spec, { companyName: c.legalName }), { landscape: r.columns.length > 6 }), rows: r.rows.length };
    }
    return { filename: `${slug}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: await this.sheets.toXlsx(spec), rows: r.rows.length };
  }

  // ---------- saved reports ----------
  async listReports() {
    const uid = this.db.ctx.userId!;
    const rows = await this.db.q.select({ r: report, ownerName: coreTables.userAccount.fullName }).from(report).innerJoin(coreTables.userAccount, eq(coreTables.userAccount.id, report.ownerId))
      .where(and(eq(report.companyId, this.db.companyId), or(eq(report.ownerId, uid), eq(report.shared, true)))).orderBy(report.name);
    const visible = new Set((await this.datasets()).map((d) => d.code));
    return rows.filter((x) => visible.has(x.r.dataset)).map((x) => ({ ...x.r, ownerName: x.ownerName, mine: x.r.ownerId === uid }));
  }
  async getReport(id: string) {
    const [r] = await this.db.q.select().from(report).where(and(eq(report.id, id), eq(report.companyId, this.db.companyId)));
    if (!r || (r.ownerId !== this.db.ctx.userId && !r.shared)) throw notFound('Reporte', id);
    return r;
  }
  private async assertOwner(r: { ownerId: string }) {
    if (r.ownerId !== this.db.ctx.userId && !(await this.permissions.can('reporting.report.manage'))) throw forbidden('Solo quien creó el reporte puede modificarlo');
  }
  async saveReport(id: string | null, input: ReportInput) {
    await this.run({ ...input.definition, limit: 1 });   // validates dataset, permission and every field
    if (input.shared && !(await this.permissions.can('reporting.report.share'))) throw forbidden('No tiene permiso para compartir reportes con la empresa');
    const values = { name: input.name, description: input.description ?? null, dataset: input.definition.dataset, definition: input.definition, chart: input.chart ?? 'none',
      shared: input.shared ?? false, updatedAt: new Date().toISOString() };
    if (id) {
      await this.assertOwner(await this.getReport(id));
      await this.db.q.update(report).set({ ...values, version: sql`${report.version} + 1` }).where(eq(report.id, id));
      return this.getReport(id);
    }
    const rid = newId();
    await this.db.q.insert(report).values({ id: rid, companyId: this.db.companyId, ownerId: this.db.ctx.userId!, ...values });
    return this.getReport(rid);
  }
  async deleteReport(id: string) {
    const r = await this.getReport(id);
    await this.assertOwner(r);
    const [used] = await this.db.q.select({ id: schedule.id }).from(schedule).where(and(eq(schedule.reportId, id), eq(schedule.active, true)));
    if (used) throw new DomainError('REPORT_SCHEDULED', 'El reporte tiene envíos programados activos: desactívelos primero', 'business_rule');
    // the delivery log is a record: a report that was already e-mailed is kept (it can be renamed or unshared)
    const [sentOnce] = await this.db.q.select({ id: delivery.id }).from(delivery).where(eq(delivery.reportId, id)).limit(1);
    if (sentOnce) throw new DomainError('REPORT_HAS_DELIVERIES', 'El reporte ya se envió por correo y su historial se conserva: déjelo de compartir o cámbiele el nombre', 'business_rule');
    await this.db.q.delete(schedule).where(eq(schedule.reportId, id));
    await this.db.q.delete(report).where(eq(report.id, id));
  }

  // ---------- schedules ----------
  async listSchedules() {
    const rows = await this.db.q.select({ s: schedule, reportName: report.name }).from(schedule).innerJoin(report, eq(report.id, schedule.reportId))
      .where(eq(schedule.companyId, this.db.companyId)).orderBy(report.name);
    const all = await this.permissions.can('reporting.schedule.manage');
    return rows.filter((x) => all || x.s.ownerId === this.db.ctx.userId).map((x) => ({ ...x.s, reportName: x.reportName }));
  }
  private async getSchedule(id: string) {
    const [s] = await this.db.q.select().from(schedule).where(and(eq(schedule.id, id), eq(schedule.companyId, this.db.companyId)));
    if (!s || (s.ownerId !== this.db.ctx.userId && !(await this.permissions.can('reporting.schedule.manage')))) throw notFound('Envío programado', id);
    return s;
  }
  async saveSchedule(id: string | null, input: ScheduleInput) {
    await this.getReport(input.reportId);
    const emails = [...new Set(input.recipients.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const bad = emails.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (bad || !emails.length) throw new DomainError('VALIDATION', bad ? `Correo inválido: ${bad}` : 'Indique al menos un destinatario', 'validation', { issues: [{ path: 'recipients', message: 'Inválido' }] });
    if (input.format === 'pdf' && !this.pdf.enabled) throw new DomainError('PDF_UNAVAILABLE', 'El servicio de PDF no está configurado: use Excel', 'business_rule');
    const { tz } = await this.company();
    const rule = { frequency: input.frequency, time: input.time, weekday: input.frequency === 'weekly' ? input.weekday ?? 1 : null, monthDay: input.frequency === 'monthly' ? input.monthDay ?? 1 : null };
    const values = { reportId: input.reportId, ...rule, recipients: emails, format: input.format, subject: input.subject ?? null, active: input.active ?? true,
      nextRunAt: nextRun(rule, new Date(), tz).toISOString(), updatedAt: new Date().toISOString() };
    if (id) {
      await this.getSchedule(id);
      await this.db.q.update(schedule).set(values).where(eq(schedule.id, id));
      return this.getSchedule(id);
    }
    const sid = newId();
    await this.db.q.insert(schedule).values({ id: sid, companyId: this.db.companyId, ownerId: this.db.ctx.userId!, ...values });
    return this.getSchedule(sid);
  }
  async deleteSchedule(id: string) {
    await this.getSchedule(id);
    // keep the delivery log: a schedule that already sent something is deactivated instead of deleted
    const [sentOnce] = await this.db.q.select({ id: delivery.id }).from(delivery).where(eq(delivery.scheduleId, id)).limit(1);
    if (sentOnce) await this.db.q.update(schedule).set({ active: false, updatedAt: new Date().toISOString() }).where(eq(schedule.id, id));
    else await this.db.q.delete(schedule).where(eq(schedule.id, id));
  }
  async deliveries(limit = 100) {
    const rows = await this.db.q.select({ d: delivery, reportName: report.name }).from(delivery).innerJoin(report, eq(report.id, delivery.reportId))
      .where(eq(delivery.companyId, this.db.companyId)).orderBy(desc(delivery.sentAt)).limit(limit);
    return rows.map((x) => ({ ...x.d, reportName: x.reportName }));
  }

  /** Runs the report with the current user's permissions and e-mails it; every attempt is logged. */
  private async deliver(s: typeof schedule.$inferSelect, manual: boolean) {
    const r = await this.getReport(s.reportId).catch(() => null) ?? (await this.db.q.select().from(report).where(eq(report.id, s.reportId)))[0]!;
    try {
      const f = await this.exportFile(r.definition, s.format, r.name);
      await this.mail.send({ to: s.recipients, subject: s.subject || `Reporte: ${r.name}`, attachments: [{ filename: f.filename, content: f.body, contentType: f.mime }],
        text: `Adjunto el reporte "${r.name}" (${f.rows} fila(s)).\nEnviado automáticamente por el ERP.` });
      await this.db.q.insert(delivery).values({ id: newId(), companyId: s.companyId, scheduleId: s.id, reportId: r.id, status: 'sent', recipients: s.recipients, rows: f.rows, manual });
      return { status: 'sent' as const, rows: f.rows, error: null };
    } catch (e) {
      const error = e instanceof DomainError ? e.message : (e as Error).message;
      await this.db.q.insert(delivery).values({ id: newId(), companyId: s.companyId, scheduleId: s.id, reportId: r.id, status: 'failed', recipients: s.recipients, error, manual });
      return { status: 'failed' as const, rows: null, error };
    }
  }
  async sendNow(id: string) {
    const s = await this.getSchedule(id);
    const out = await this.deliver(s, true);
    await this.db.q.update(schedule).set({ lastRunAt: new Date().toISOString(), lastStatus: out.status }).where(eq(schedule.id, id));
    return out;
  }

  /**
   * Scheduled task: claims each due schedule (moving its next run first, so two workers never send it twice) and delivers it
   * in its own transaction as the schedule's owner, so the report only contains what that user may see.
   */
  async sendDue(now = new Date()) {
    const due = await this.db.system(() => this.db.q.select({ s: schedule, tz: coreTables.company.timezone, tenantId: coreTables.userAccount.tenantId, isTenantAdmin: coreTables.userAccount.isTenantAdmin,
      userStatus: coreTables.userAccount.status }).from(schedule).innerJoin(coreTables.company, eq(coreTables.company.id, schedule.companyId))
      .innerJoin(coreTables.userAccount, eq(coreTables.userAccount.id, schedule.ownerId)).where(and(eq(schedule.active, true), lte(schedule.nextRunAt, now.toISOString()))).limit(100));
    let sent = 0;
    for (const d of due) {
      const next = nextRun(d.s, now, d.tz ?? 'America/Guayaquil').toISOString();
      const claimed = await this.db.system(() => this.db.q.update(schedule).set({ nextRunAt: next }).where(and(eq(schedule.id, d.s.id), eq(schedule.nextRunAt, d.s.nextRunAt))).returning({ id: schedule.id }));
      if (!claimed.length) continue;
      if (d.userStatus !== 'active') {
        await this.db.system(() => this.db.q.update(schedule).set({ active: false, lastStatus: 'failed' }).where(eq(schedule.id, d.s.id)));
        continue;
      }
      const ctx: RequestContext = { tenantId: d.tenantId, userId: d.s.ownerId, companyId: d.s.companyId, isTenantAdmin: d.isTenantAdmin, requestId: `schedule:${d.s.id}`, system: false };
      try {
        const out = await this.db.runIsolated(ctx, () => this.deliver(d.s, false));
        await this.db.system(() => this.db.q.update(schedule).set({ lastRunAt: now.toISOString(), lastStatus: out.status }).where(eq(schedule.id, d.s.id)));
        if (out.status === 'sent') sent++;
      } catch (e) {
        this.logger.error(`Envío programado ${d.s.id}: ${(e as Error).message}`);
      }
    }
    return sent;
  }
}
