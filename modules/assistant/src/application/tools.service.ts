import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DbService, ModuleActivationService, ModuleRegistry, PermissionService, PortRegistryService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import type { AssistantToolDef, AssistantToolHandler } from '@erp/module-sdk';
import { type ReportDatasetInfo, type ReportPeriod, type ReportQuery, ReportingPortToken } from '@erp/reporting/contracts';
import type { SourceRecord } from '../infrastructure/schema.js';
import type { ToolSpec } from '../infrastructure/llm.js';
import { KnowledgeService } from './knowledge.service.js';

const PERIODS: ReportPeriod[] = ['today', 'this_week', 'this_month', 'last_month', 'this_quarter', 'this_year', 'last_year', 'last_7_days', 'last_30_days'];
const MAX_RESULT = 6000;

export interface ToolOutcome { content: string; sources: SourceRecord[]; label: string }

/**
 * The tools the model may call. All are read-only and run with the chatting user's company and permissions:
 * manual search, the report datasets (through the reporting port, which enforces each dataset's permission) and the
 * tools declared by the modules in their manifests (`assistantTools`).
 */
@Injectable()
export class ToolsService {
  constructor(
    private readonly db: DbService, private readonly knowledge: KnowledgeService, private readonly ports: PortRegistryService,
    private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService, private readonly permissions: PermissionService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private async moduleTools(): Promise<AssistantToolDef[]> {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const out: AssistantToolDef[] = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const t of m.assistantTools ?? []) if (await this.permissions.can(t.permission)) out.push(t);
    }
    return out;
  }

  private async reporting() {
    try { return await this.ports.resolve(ReportingPortToken); } catch { return null; }
  }

  /** Tool specs offered to the model for this user (names use underscores: some runtimes reject dots). */
  async specs(): Promise<ToolSpec[]> {
    const specs: ToolSpec[] = [{
      name: 'buscar_en_manual', description: 'Busca en el manual del sistema cómo hacer una tarea o qué significa una opción. Úsala para cualquier pregunta de uso del ERP.',
      parameters: { type: 'object', properties: { pregunta: { type: 'string', description: 'Lo que se quiere saber, en pocas palabras' } }, required: ['pregunta'] },
    }];
    if (await this.reporting()) {
      specs.push({
        name: 'fuentes_de_datos', description: 'Lista las fuentes de datos de la empresa que el usuario puede consultar, con sus campos. Úsala antes de consultar_datos.',
        parameters: { type: 'object', properties: {}, required: [] },
      }, {
        name: 'consultar_datos',
        description: 'Consulta una fuente de datos: totales agrupados (por cliente, producto, mes…) o el detalle de registros. Devuelve filas reales de la empresa.',
        parameters: {
          type: 'object', required: ['fuente'],
          properties: {
            fuente: { type: 'string', description: 'Código de la fuente (de fuentes_de_datos)' },
            periodo: { type: 'string', enum: PERIODS, description: 'Período relativo a hoy sobre la fecha principal de la fuente' },
            agrupar_por: { type: 'string', description: 'Campo por el que agrupar (opcional)' },
            por_mes: { type: 'boolean', description: 'Agrupar además por mes de la fecha principal' },
            medida: { type: 'string', enum: ['sum', 'count', 'avg', 'max', 'min'], description: 'Cálculo sobre campo_medida (por defecto sum)' },
            campo_medida: { type: 'string', description: 'Campo numérico a sumar. Para «cuántos/unidades» use el campo de cantidad (qty); para dinero, el total o valor. Si se omite se devuelven cantidad y valor' },
            filtro_campo: { type: 'string', description: 'Campo a filtrar (opcional)' },
            filtro_valor: { type: 'string', description: 'Valor del filtro; en textos busca coincidencias parciales' },
            limite: { type: 'number', description: 'Máximo de filas (por defecto 15, máximo 50)' },
          },
        },
      });
    }
    for (const t of await this.moduleTools()) {
      specs.push({
        name: t.code.replace('.', '__'), description: t.description,
        parameters: {
          type: 'object', required: Object.entries(t.parameters).filter(([, p]) => p.required).map(([k]) => k),
          properties: Object.fromEntries(Object.entries(t.parameters).map(([k, p]) => [k, { type: p.type, description: p.description, ...(p.enum ? { enum: p.enum } : {}) }])),
        },
      });
    }
    return specs;
  }

  async run(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    try {
      switch (name) {
        case 'buscar_en_manual': return await this.searchManual(String(args.pregunta ?? args.query ?? ''));
        case 'fuentes_de_datos': return await this.datasets();
        case 'consultar_datos': return await this.query(args);
        default: return await this.moduleTool(name, args);
      }
    } catch (e) {
      const message = e instanceof DomainError ? e.message : 'La herramienta falló';
      return { content: JSON.stringify({ error: message }), sources: [], label: name };
    }
  }

  private async searchManual(q: string): Promise<ToolOutcome> {
    const hits = await this.knowledge.search(q, 4);
    if (!hits.length) return { content: JSON.stringify({ resultado: 'No hay secciones del manual sobre eso.' }), sources: [], label: 'Manual' };
    const sections = hits.map((h) => ({ seccion: [h.title, h.heading].filter(Boolean).join(' › '), texto: h.content.slice(0, 1500) }));
    return {
      content: clip(JSON.stringify(sections)), label: 'Manual',
      sources: hits.slice(0, 2).map((h) => ({ kind: h.source.startsWith('note:') ? 'note' as const : 'manual' as const, label: [h.title, h.heading].filter(Boolean).join(' › '), ref: h.source })),
    };
  }

  private async datasets(): Promise<ToolOutcome> {
    const rep = await this.reporting();
    if (!rep) return { content: JSON.stringify({ error: 'El módulo de reportes no está disponible' }), sources: [], label: 'Fuentes de datos' };
    const list = (await rep.datasets()).map((d) => ({
      fuente: d.code, nombre: d.label, descripcion: d.description, fecha: d.dateField ?? null,
      campos: d.fields.map((f) => `${f.key} (${f.label}, ${f.type})`).join('; '),
    }));
    return { content: clip(JSON.stringify(list)), sources: [], label: 'Fuentes de datos' };
  }

  private async query(a: Record<string, unknown>): Promise<ToolOutcome> {
    const rep = await this.reporting();
    if (!rep) return { content: JSON.stringify({ error: 'El módulo de reportes no está disponible' }), sources: [], label: 'Datos' };
    const ds = (await rep.datasets()).find((d) => d.code === a.fuente);
    if (!ds) return { content: JSON.stringify({ error: `La fuente ${String(a.fuente)} no existe o no tiene permiso; use fuentes_de_datos` }), sources: [], label: 'Datos' };
    const q = buildQuery(ds, a);
    const r = await rep.run(q, 50);
    return {
      content: clip(JSON.stringify({ fuente: ds.label, columnas: r.columns.map((c) => c.label), filas: r.rows, totales: r.totals, truncado: r.truncated })),
      sources: [{ kind: 'data', label: ds.label, ref: ds.code }], label: ds.label,
    };
  }

  private async moduleTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const def = (await this.moduleTools()).find((t) => t.code.replace('.', '__') === name);
    if (!def) return { content: JSON.stringify({ error: `Herramienta desconocida o sin permiso: ${name}` }), sources: [], label: name };
    const handler = this.moduleRef.get<AssistantToolHandler>(def.handler as never, { strict: false });
    const label = def.description.split(/[.:]/)[0]!.trim();
    return { content: clip(JSON.stringify(await handler.run(args))), sources: [{ kind: 'data', label, ref: def.code }], label };
  }
}

/** Turns the model's simple arguments into a report query (whitelisted fields only; reporting validates again). */
export function buildQuery(ds: ReportDatasetInfo, a: Record<string, unknown>): ReportQuery {
  const field = (k: unknown) => (typeof k === 'string' ? ds.fields.find((f) => f.key === k || f.label.toLowerCase() === k.toLowerCase()) : undefined);
  const numeric = ds.fields.filter((f) => f.type === 'money' || f.type === 'number');
  const limit = Math.min(Math.max(Number(a.limite) || 15, 1), 50);
  const filters: ReportQuery['filters'] = [];
  if (typeof a.periodo === 'string' && PERIODS.includes(a.periodo as ReportPeriod) && ds.dateField) filters.push({ field: ds.dateField, op: 'period', value: a.periodo });
  const ff = field(a.filtro_campo);
  if (ff && a.filtro_valor !== undefined && a.filtro_valor !== '') filters.push({ field: ff.key, op: ff.type === 'text' ? 'contains' : 'eq', value: a.filtro_valor });
  const group = field(a.agrupar_por);
  const byMonth = a.por_mes === true && ds.dateField;
  if (group || byMonth) {
    const fn = (['sum', 'count', 'avg', 'max', 'min'] as const).find((x) => x === a.medida) ?? 'sum';
    // without an explicit field: the document amount (never a per-unit price or average cost) plus the quantity, if any
    const perUnit = (k: string) => /price|avg|unit|rate|pct/i.test(k);
    const money = ['total', 'value', 'subtotal', 'amount', 'balance', 'net'].map((k) => numeric.find((f) => f.key === k)).find(Boolean)
      ?? numeric.find((f) => f.type === 'money' && !perUnit(f.key));
    const quantity = numeric.find((f) => f.type === 'number' && /^(qty|quantity|cantidad)$/i.test(f.key));
    const explicit = field(a.campo_medida);
    let measures: ReportQuery['measures'];
    if (fn === 'count') measures = [{ field: (group ?? ds.fields[0]!).key, fn: 'count' }];
    else if (explicit) measures = [{ field: explicit.key, fn }];
    else measures = [money, quantity].filter((f): f is NonNullable<typeof f> => Boolean(f)).map((f) => ({ field: f.key, fn }));
    if (!measures.length) measures = [{ field: (group ?? ds.fields[0]!).key, fn: 'count' }];
    const groupBy = [...(byMonth ? [{ field: ds.dateField!, bucket: 'month' as const }] : []), ...(group ? [{ field: group.key }] : [])];
    const sortKey = measures[0]!.fn === 'count' ? 'count' : `${measures[0]!.fn}_${measures[0]!.field}`;
    return { dataset: ds.code, columns: [], filters, groupBy, measures, sort: byMonth && !group ? undefined : [{ key: sortKey, dir: 'desc' }], limit };
  }
  return { dataset: ds.code, columns: ds.fields.slice(0, 8).map((f) => f.key), filters, groupBy: [], measures: [], limit };
}

const clip = (s: string) => (s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}… (resultado recortado)` : s);
