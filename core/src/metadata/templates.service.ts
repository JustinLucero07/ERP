import { Inject, Injectable } from '@nestjs/common';
import Handlebars from 'handlebars';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import { DbService } from '../platform/db/db.service.js';
import { company, template, templateVersion } from '../platform/db/schema.js';
import { code128Svg } from './code128.js';
import { EntityRegistry } from './entity-registry.js';

export interface TemplateInput {
  entity: string;
  code: string;
  name: string;
  content: string;
  css?: string;
  paper?: { size: 'A4' | 'Letter' | 'A5'; orientation: 'portrait' | 'landscape' };
  documentTypeId?: string | null;
  isDefault?: boolean;
}

const PAPER: Record<string, [number, number]> = { A4: [8.27, 11.69], Letter: [8.5, 11], A5: [5.83, 8.27] };

/** Isolated Handlebars instance with a small set of safe helpers (no partials, no prototype access). */
function createEngine(locale: string) {
  const hb = Handlebars.create();
  const n = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));
  hb.registerHelper('money', (v: unknown, decimals: unknown) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: typeof decimals === 'number' ? decimals : 2, maximumFractionDigits: typeof decimals === 'number' ? decimals : 2 }).format(n(v)));
  hb.registerHelper('number', (v: unknown, decimals: unknown) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: typeof decimals === 'number' ? decimals : 6 }).format(n(v)));
  hb.registerHelper('date', (v: unknown) => {
    const s = String(v ?? '');
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
  });
  hb.registerHelper('upper', (v: unknown) => String(v ?? '').toUpperCase());
  hb.registerHelper('eq', (a: unknown, b: unknown) => a === b);
  hb.registerHelper('default', (v: unknown, fallback: unknown) => (v === null || v === undefined || v === '' ? fallback : v));
  hb.registerHelper('join', (v: unknown, sep: unknown) => (Array.isArray(v) ? v.join(typeof sep === 'string' ? sep : ', ') : ''));
  hb.registerHelper('barcode', (v: unknown) => new hb.SafeString(v ? code128Svg(String(v), { height: 36 }) : ''));
  hb.registerHelper('gt', (a: unknown, b: unknown) => Number(a) > Number(b));
  return hb;
}

/** Print templates (HTML + Handlebars) rendered to PDF by Gotenberg. Every save keeps a version. */
@Injectable()
export class TemplatesService {
  constructor(private readonly db: DbService, private readonly entities: EntityRegistry, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  list(entity?: string) {
    const conds = [eq(template.companyId, this.db.companyId), isNull(template.deletedAt)];
    if (entity) conds.push(eq(template.entity, entity));
    return this.db.q.select({
      id: template.id, entity: template.entity, code: template.code, name: template.name, isDefault: template.isDefault,
      documentTypeId: template.documentTypeId, version: template.version, updatedAt: template.updatedAt,
    }).from(template).where(and(...conds)).orderBy(asc(template.entity), asc(template.name));
  }

  async get(id: string) {
    const [row] = await this.db.q.select().from(template).where(and(eq(template.id, id), isNull(template.deletedAt)));
    if (!row) throw notFound('Plantilla', id);
    return row;
  }

  versions(id: string) {
    return this.db.q.select().from(templateVersion).where(eq(templateVersion.templateId, id)).orderBy(desc(templateVersion.version));
  }

  async create(input: TemplateInput) {
    this.entities.get(input.entity);
    this.compile(input.content);
    const id = newId();
    if (input.isDefault) await this.clearDefault(input.entity);
    await this.db.q.insert(template).values({
      id, companyId: this.db.companyId, entity: input.entity, code: input.code, name: input.name, content: input.content,
      css: input.css ?? '', paper: input.paper ?? { size: 'A4', orientation: 'portrait' }, documentTypeId: input.documentTypeId ?? null,
      isDefault: input.isDefault ?? false, createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId,
    });
    await this.snapshot(id, 1, input.content, input.css ?? '');
    return this.get(id);
  }

  async update(id: string, input: Partial<Omit<TemplateInput, 'entity' | 'code'>> & { version?: number }) {
    const current = await this.get(id);
    if (input.version !== undefined && input.version !== current.version) {
      throw new DomainError('VERSION_CONFLICT', 'La plantilla fue modificada por otro usuario', 'conflict');
    }
    if (input.content !== undefined) this.compile(input.content);
    if (input.isDefault) await this.clearDefault(current.entity);
    const { version: _, ...values } = input;
    const next = current.version + 1;
    await this.db.q.update(template).set({ ...values, version: next, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(template.id, id));
    await this.snapshot(id, next, input.content ?? current.content, input.css ?? current.css);
    return this.get(id);
  }

  async remove(id: string) {
    await this.get(id);
    await this.db.q.update(template).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(template.id, id));
  }

  async defaultFor(entity: string) {
    const [row] = await this.db.q.select().from(template)
      .where(and(eq(template.companyId, this.db.companyId), eq(template.entity, entity), isNull(template.deletedAt)))
      .orderBy(desc(template.isDefault), asc(template.name)).limit(1);
    return row ?? null;
  }

  /** Renders to a full HTML document. Without recordId, sample data built from the entity's fields is used. */
  async renderHtml(tpl: { entity: string; content: string; css: string; locale: string; name: string }, recordId?: string): Promise<string> {
    const def = this.entities.get(tpl.entity);
    const record = recordId
      ? await this.entities.loadOrFail(tpl.entity, recordId)
      : Object.fromEntries(def.fields.map((f) => [f.key, f.type === 'number' || f.type === 'money' ? 1234.5 : f.type === 'date' ? '2026-01-31' : `[${f.label}]`]));
    const [c] = await this.db.q.select().from(company).where(eq(company.id, this.db.companyId));
    const data = {
      record,
      company: c ? { legalName: c.legalName, tradeName: c.tradeName, taxId: c.taxId, countryCode: c.countryCode, baseCurrency: c.baseCurrency } : {},
      today: todayIn(c?.timezone ?? 'America/Guayaquil'),
    };
    let body: string;
    try {
      body = this.compile(tpl.content)(data);
    } catch (e) {
      throw new DomainError('TEMPLATE_ERROR', `Error al generar la plantilla: ${(e as Error).message}`, 'business_rule');
    }
    const css = tpl.css.replace(/<\/style/gi, '');
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${Handlebars.escapeExpression(tpl.name)}</title><style>${css}</style></head><body>${body}</body></html>`;
  }

  async renderPdf(tpl: { entity: string; content: string; css: string; locale: string; name: string; paper: { size: string; orientation: string } }, recordId?: string): Promise<Buffer> {
    if (!this.config.GOTENBERG_URL) throw new DomainError('PDF_UNAVAILABLE', 'El servicio de PDF (Gotenberg) no está configurado', 'business_rule');
    const html = await this.renderHtml(tpl, recordId);
    const [w, h] = PAPER[tpl.paper.size] ?? PAPER.A4!;
    const form = new FormData();
    form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
    form.append('paperWidth', String(w));
    form.append('paperHeight', String(h));
    form.append('landscape', String(tpl.paper.orientation === 'landscape'));
    form.append('marginTop', '0.4'); form.append('marginBottom', '0.4'); form.append('marginLeft', '0.4'); form.append('marginRight', '0.4');
    form.append('printBackground', 'true');
    let res: Response;
    try {
      res = await fetch(`${this.config.GOTENBERG_URL.replace(/\/$/, '')}/forms/chromium/convert/html`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new DomainError('PDF_UNAVAILABLE', `No se pudo contactar el servicio de PDF: ${(e as Error).message}`, 'business_rule');
    }
    if (!res.ok) throw new DomainError('PDF_FAILED', `El servicio de PDF respondió ${res.status}`, 'business_rule');
    return Buffer.from(await res.arrayBuffer());
  }

  private compile(content: string) {
    try {
      const fn = createEngine('es-EC').compile(content, { strict: false, knownHelpersOnly: false });
      fn({}); // surfaces syntax errors at save time
      return fn;
    } catch (e) {
      throw new DomainError('TEMPLATE_SYNTAX', `Error de sintaxis en la plantilla: ${(e as Error).message.split('\n')[0]}`, 'validation', { issues: [{ path: 'content', message: (e as Error).message.split('\n')[0] }] });
    }
  }

  private async snapshot(templateId: string, version: number, content: string, css: string) {
    await this.db.q.insert(templateVersion).values({ id: newId(), companyId: this.db.companyId, templateId, version, content, css, createdBy: this.db.ctx.userId });
  }

  private async clearDefault(entity: string) {
    await this.db.q.update(template).set({ isDefault: false }).where(and(eq(template.companyId, this.db.companyId), eq(template.entity, entity), eq(template.isDefault, true)));
  }
}
