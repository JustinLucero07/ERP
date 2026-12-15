import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { companyToday, DbService, ModuleActivationService, ModuleRegistry, PermissionService, PortRegistryService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import type { AssistantToolDef, AssistantToolHandler } from '@erp/module-sdk';
import { type ReportQuery, ReportingPortToken } from '@erp/reporting/contracts';
import { documentsKey, norm, PERIODS, resolveGroup, resolvePeriod, resolveTopic, summarize, type Topic, topicMeasures, topicsFrom } from '../domain/data-topics.js';
import type { SourceRecord } from '../infrastructure/schema.js';
import type { ToolSpec } from '../infrastructure/llm.js';
import { KnowledgeService } from './knowledge.service.js';

const MAX_RESULT = 6000;

/** `answer`: the summary written by the server for data tools; the assistant falls back to it if the model garbles it. */
export interface ToolOutcome { content: string; sources: SourceRecord[]; label: string; answer?: string }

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
    const topics = await this.topics();
    if (topics.length) {
      specs.push({
        name: 'consultar_datos',
        description: `Consulta cifras reales de la empresa y devuelve un resumen ya calculado. Temas: ${topics.map((t) => `«${t.name}»: ${t.description}`).join(' ')}`,
        parameters: {
          type: 'object', required: ['tema'],
          properties: {
            tema: { type: 'string', enum: topics.map((t) => t.name), description: 'Tema a consultar' },
            periodo: { type: 'string', enum: [...PERIODS], description: 'Período relativo a hoy. Por defecto: este_anio (los saldos, existencias y productos son al día de hoy)' },
            mes: { type: 'string', description: 'Un mes concreto, por ejemplo «noviembre» o «2026-11» (en lugar de periodo)' },
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD (opcional)' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (opcional)' },
            agrupar_por: { type: 'string', description: `Desglose opcional. Opciones por tema: ${topics.filter((t) => Object.keys(t.groups).length).map((t) => `${t.name}: ${Object.keys(t.groups).join(', ')}`).join('; ')}` },
            buscar: { type: 'string', description: 'Texto para filtrar: nombre de cliente, proveedor, producto, empleado, número de factura…' },
            limite: { type: 'number', description: 'Máximo de filas del desglose o la lista (por defecto 15, máximo 40)' },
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
        case 'consultar_datos': return await this.consult(args);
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

  private async topics(): Promise<Topic[]> {
    const rep = await this.reporting();
    return rep ? topicsFrom(await rep.datasets()) : [];
  }

  /**
   * The data tool: the model picks topic, period, grouping and search text; the figures and the written summary are
   * computed here through the reporting port (which checks the dataset's permission and the company's row security).
   */
  private async consult(a: Record<string, unknown>): Promise<ToolOutcome> {
    const rep = await this.reporting();
    const topics = await this.topics();
    const fail = (error: string) => ({ content: JSON.stringify({ error }), sources: [], label: 'Datos' });
    if (!rep || !topics.length) return fail('No tiene permiso para consultar datos de la empresa.');
    const t = resolveTopic(topics, a.tema);
    if (!t) return fail(`No tiene acceso al tema «${String(a.tema ?? '')}» o no existe. Temas disponibles: ${topics.map((x) => x.name).join(', ')}.`);
    const today = await companyToday(this.db);
    const period = resolvePeriod(a, today, t.snapshot);
    if (period && 'error' in period) return fail(period.error);
    const filters: ReportQuery['filters'] = period && t.dateField ? [{ field: t.dateField, op: 'between', value: period.from, value2: period.to }] : [];
    const measures = topicMeasures(t);
    const totalsOf = async (extra: ReportQuery['filters']) => (await rep.run({ dataset: t.dataset, columns: [], filters: [...filters, ...extra], groupBy: [], measures, totalsOnly: true }, 1)).rows[0] ?? {};

    // search text: the first searchable field with matches (customer before product before number…)
    let search: { text: string; field: string } | null = null;
    let totals: Record<string, unknown> | undefined;
    const text = typeof a.buscar === 'string' ? a.buscar.trim() : '';
    if (text && !(t.name.includes(norm(text)) || norm(text) === 'todos' || norm(text) === 'todo')) {
      for (const field of t.search) {
        const r = await totalsOf([{ field, op: 'contains', value: text }]);
        if (Number(r.count ?? 0) > 0) { search = { text, field }; totals = r; filters.push({ field, op: 'contains', value: text }); break; }
      }
      if (!search) {
        const answer = summarize({ topic: t, period, today, search: { text, field: t.search[0] ?? '' }, totals: { count: 0 } });
        return this.dataOutcome(t, answer);
      }
    }
    totals ??= await totalsOf([]);
    const limit = Math.min(Math.max(Number(a.limite) || 15, 1), 40);
    let group: Parameters<typeof summarize>[0]['group'] = null;
    let list: Parameters<typeof summarize>[0]['list'] = null;
    const groupBy = a.agrupar_por !== undefined && a.agrupar_por !== null && a.agrupar_por !== '' ? a.agrupar_por : t.defaultGroup;
    if (groupBy && Number(totals.count ?? 0) > 0) {
      const g = resolveGroup(t, groupBy);
      if (!g && norm(groupBy) !== 'nada' && norm(groupBy) !== 'ninguno') {
        return fail(`No se puede desglosar ${t.name} por «${String(groupBy)}». Opciones: ${Object.keys(t.groups).join(', ') || 'ninguna'}.`);
      }
      if (g) {
        const date = t.fields.find((f) => f.key === g.field)?.type === 'date';
        const main = t.measures[0];
        const sortKey = date ? `${g.field}_month` : main ? `sum_${main.field}` : documentsKey(t);
        const r = await rep.run({ dataset: t.dataset, columns: [], filters, groupBy: [{ field: g.field, ...(date ? { bucket: 'month' as const } : {}) }], measures, sort: [{ key: sortKey, dir: date ? 'asc' : 'desc' }], limit: limit + 1 }, limit + 1);
        group = { name: g.name, field: g.field, date, rows: r.rows.slice(0, limit), more: r.rows.length > limit };
      }
    }
    if (!group && t.list.length && Number(totals.count ?? 0) > 0) {
      const r = await rep.run({ dataset: t.dataset, columns: t.list, filters, groupBy: [], measures: [], sort: [{ key: t.list[0]!, dir: 'asc' }], limit: limit + 1 }, limit + 1);
      list = { rows: r.rows.slice(0, limit), more: r.rows.length > limit };
    }
    return this.dataOutcome(t, summarize({ topic: t, period, today, search, totals, group, list }));
  }

  private dataOutcome(t: Topic, answer: string): ToolOutcome {
    return {
      content: clip(JSON.stringify({ respuesta: answer, instrucciones: 'Responde al usuario con este resumen tal cual (puedes añadir una frase breve). No cambies, sumes ni recalcules las cifras.' })),
      sources: [{ kind: 'data', label: t.label, ref: t.dataset }], label: t.label, answer,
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

const clip = (s: string) => (s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}… (resultado recortado)` : s);
