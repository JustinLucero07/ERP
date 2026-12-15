import { Injectable, Logger } from '@nestjs/common';
import { DbService, ExperienceService, PermissionService, type RequestContext } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { type Dictation, parseDictation } from '../domain/dictation.js';
import type { ToolSpec } from '../infrastructure/llm.js';
import { KnowledgeService } from './knowledge.service.js';

export interface Candidate { id: string; title: string; subtitle?: string | null }
export interface DraftProposal {
  kind: 'invoice' | 'quotation'; source: 'ia' | 'reglas'; text: string;
  customer: { query: string | null; match: Candidate | null; candidates: Candidate[] };
  lines: Array<{ query: string; qty: number; unitPrice: number | null; match: Candidate | null; candidates: Candidate[] }>;
  paymentTermsDays: number | null; warnings: string[];
}

const TOOL: ToolSpec = {
  name: 'proponer_documento',
  description: 'Devuelve los datos del documento de venta dictado por el usuario.',
  parameters: {
    type: 'object', required: ['items'],
    properties: {
      cliente: { type: 'string', description: 'Nombre del cliente tal como lo dijo el usuario' },
      items: {
        type: 'array', description: 'Productos o servicios',
        items: { type: 'object', required: ['producto', 'cantidad'], properties: { producto: { type: 'string' }, cantidad: { type: 'number' }, precio: { type: 'number', description: 'Precio unitario si lo dijo' } } },
      },
      plazo_dias: { type: 'number', description: 'Días de crédito; 0 si es de contado' },
    },
  },
};
const PROMPT = 'Extrae los datos del documento de venta que dicta el usuario y llama a proponer_documento. No inventes productos, cantidades ni precios: usa solo lo dicho. Responde únicamente con la llamada a la herramienta.';

const fromTool = (a: Record<string, unknown>): Dictation => ({
  customer: typeof a.cliente === 'string' && a.cliente.trim() ? a.cliente.trim() : null,
  items: (Array.isArray(a.items) ? a.items : []).map((i: Record<string, unknown>) => ({
    product: String(i.producto ?? '').trim(), qty: Number(i.cantidad) || 1, unitPrice: i.precio === undefined || i.precio === null || i.precio === '' ? null : Number(i.precio),
  })).filter((i) => i.product),
  paymentTermsDays: a.plazo_dias === undefined || a.plazo_dias === null ? null : Number(a.plazo_dias), notes: null,
});

/**
 * Sales document from a dictated (or typed) sentence: the AI model — or deterministic rules without it — extracts
 * customer, items and terms; then the global search resolves them to real records the user may see. Nothing is
 * created here: the screen shows the proposal and the user creates the draft.
 */
@Injectable()
export class DraftService {
  private readonly logger = new Logger('Dictado');
  constructor(private readonly db: DbService, private readonly knowledge: KnowledgeService, private readonly search: ExperienceService, private readonly permissions: PermissionService) {}

  private async interpret(text: string): Promise<{ d: Dictation; source: 'ia' | 'reglas' }> {
    const llm = this.knowledge.llm;
    if (llm) {
      try {
        let args: Record<string, unknown> | null = null; let out = '';
        for await (const ev of llm.chat([{ role: 'system', content: PROMPT }, { role: 'user', content: text }], [TOOL], AbortSignal.timeout(60_000))) {
          if (ev.type === 'tool_calls') args = ev.calls.find((c) => c.name === TOOL.name)?.args ?? args;
          if (ev.type === 'text') out += ev.delta;
        }
        if (!args) { const m = /\{[\s\S]*\}/.exec(out); if (m) args = JSON.parse(m[0]) as Record<string, unknown>; }
        const d = args ? fromTool(args) : null;
        if (d && d.items.length) return { d, source: 'ia' };
      } catch (e) { this.logger.warn(`Modelo: ${(e as Error).message}`); }
    }
    return { d: parseDictation(text), source: 'reglas' };
  }

  async propose(ctx: RequestContext, text: string, kind: 'invoice' | 'quotation'): Promise<DraftProposal> {
    // the model may take seconds: no transaction is held meanwhile
    const { d, source } = await this.interpret(text);
    return this.db.runIsolated(ctx, async () => {
      if (!(await this.permissions.can(kind === 'invoice' ? 'sales.invoice.write' : 'sales.order.write'))) {
        throw new DomainError('FORBIDDEN', 'No tiene permiso para crear ese documento', 'forbidden');
      }
      const warnings: string[] = [];
      const find = async (q: string, group: string): Promise<Candidate[]> =>
        ((await this.search.search(q, 5)).find((g) => g.code === group)?.hits ?? []).map((h) => ({ id: h.id, title: h.title, subtitle: h.subtitle ?? null }));
      // the whole phrase, then in singular ("envases PET" → "envase PET"), then its longest words one by one
      const singular = (w: string) => (w.length > 4 && /[aeiou]s$/i.test(w) ? w.slice(0, -1) : w);
      const resolve = async (q: string, group: string) => {
        const words = q.split(/\s+/).filter(Boolean);
        const tries = [q, words.map(singular).join(' '), ...words.filter((w) => w.length > 3).sort((a, b) => b.length - a.length).map(singular)];
        for (const t of [...new Set(tries)]) { const c = await find(t, group); if (c.length) return c; }
        return [];
      };
      const customers = d.customer ? await resolve(d.customer, 'core.parties') : [];
      if (!d.customer) warnings.push('No se entendió a qué cliente: elíjalo en el borrador.');
      else if (!customers.length) warnings.push(`No se encontró el cliente «${d.customer}».`);
      const lines = [];
      for (const i of d.items) {
        const c = await resolve(i.product, 'inventory.products');
        if (!c.length) warnings.push(`No se encontró el producto «${i.product}».`);
        lines.push({ query: i.product, qty: i.qty, unitPrice: i.unitPrice, match: c[0] ?? null, candidates: c });
      }
      if (!d.items.length) warnings.push('No se entendieron productos ni cantidades. Ejemplo: «factúrale a Andes 10 detergentes a 5 dólares, a 30 días».');
      return { kind, source, text, customer: { query: d.customer, match: customers[0] ?? null, candidates: customers }, lines, paymentTermsDays: d.paymentTermsDays, warnings };
    });
  }
}
