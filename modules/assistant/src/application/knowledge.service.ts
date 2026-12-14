import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig, DbService, type RequestContext } from '@erp/core';
import { DomainError, newId, notFound } from '@erp/kernel';
import { chunkMarkdown, cosine, fuseRankings } from '../domain/knowledge.js';
import { knowledgeChunk, note } from '../infrastructure/schema.js';
import { type LlmClient, llmFromConfig } from '../infrastructure/llm.js';

/** docs/manual of the repository (also copied into the server image). */
export const DEFAULT_DOCS_DIR = fileURLToPath(new URL('../../../../docs/manual/', import.meta.url));
const SYSTEM: RequestContext = { tenantId: null, userId: null, companyId: null, isTenantAdmin: false, requestId: 'assistant:index', system: true };

export interface KnowledgeHit { id: string; source: string; title: string; heading: string | null; content: string }

/**
 * What the assistant knows: the user manuals (shared) and each company's notes (policies, FAQs). Indexed as chunks with
 * Spanish full-text search and, when an embedding model is configured, vectors for semantic search.
 */
@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger('Asistente');
  readonly llm: LlmClient | null;
  docsDir = process.env.AI_DOCS_DIR || DEFAULT_DOCS_DIR;

  constructor(private readonly db: DbService, @Inject(APP_CONFIG) config: AppConfig) {
    this.llm = llmFromConfig(config);
  }

  private async manualFiles(dir = this.docsDir): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const out: string[] = [];
    for (const e of entries) {
      if (e.isDirectory()) out.push(...(await this.manualFiles(join(dir, e.name))));
      else if (e.name.endsWith('.md')) out.push(join(dir, e.name));
    }
    return out.sort();
  }

  /** Re-indexes the manuals: only changed chunks are replaced; embeddings are computed for chunks that lack them. */
  async indexManuals(): Promise<{ files: number; chunks: number; added: number; removed: number; embedded: number }> {
    const files = await this.manualFiles();
    const wanted: Array<{ source: string; title: string; heading: string | null; content: string; hash: string }> = [];
    for (const f of files) {
      const rel = relative(this.docsDir, f);
      const label = rel.includes('usuario') ? 'Manual de usuario' : 'Manual de instalación';
      for (const c of chunkMarkdown(await readFile(f, 'utf8'), label)) wanted.push({ source: `manual:${rel}`, ...c });
    }
    return this.db.runIsolated(SYSTEM, async () => {
      const existing = await this.db.q.select({ id: knowledgeChunk.id, hash: knowledgeChunk.contentHash }).from(knowledgeChunk)
        .where(and(isNull(knowledgeChunk.companyId), like(knowledgeChunk.source, 'manual:%')));
      const keep = new Set(wanted.map((w) => w.hash));
      const have = new Set(existing.map((e) => e.hash));
      const stale = existing.filter((e) => !keep.has(e.hash)).map((e) => e.id);
      if (stale.length) await this.db.q.delete(knowledgeChunk).where(inArray(knowledgeChunk.id, stale));
      const fresh = wanted.filter((w) => !have.has(w.hash));
      if (fresh.length) {
        await this.db.q.insert(knowledgeChunk).values(fresh.map((w) => ({ id: newId(), companyId: null, source: w.source, title: w.title, heading: w.heading, content: w.content, contentHash: w.hash })));
      }
      const embedded = await this.embedMissing(null);
      return { files: files.length, chunks: wanted.length, added: fresh.length, removed: stale.length, embedded };
    });
  }

  /** Embeds chunks without a vector for the current embedding model (best effort: a failure leaves full-text search). */
  private async embedMissing(companyId: string | null): Promise<number> {
    if (!this.llm?.embedModel) return 0;
    const model = this.llm.embedModel;
    const rows = await this.db.q.select({ id: knowledgeChunk.id, title: knowledgeChunk.title, heading: knowledgeChunk.heading, content: knowledgeChunk.content })
      .from(knowledgeChunk).where(and(companyId ? eq(knowledgeChunk.companyId, companyId) : isNull(knowledgeChunk.companyId),
        sql`(${knowledgeChunk.embedding} is null or ${knowledgeChunk.embedModel} is distinct from ${model})`)).limit(2000);
    let done = 0;
    for (let i = 0; i < rows.length; i += 16) {
      const batch = rows.slice(i, i + 16);
      try {
        const vectors = await this.llm.embed(batch.map((r) => `${r.title} › ${r.heading ?? ''}\n${r.content}`));
        for (const [j, r] of batch.entries()) {
          if (!vectors[j]) continue;
          await this.db.q.update(knowledgeChunk).set({ embedding: vectors[j], embedModel: model }).where(eq(knowledgeChunk.id, r.id));
          done += 1;
        }
      } catch (e) {
        this.logger.warn(`No se pudieron calcular embeddings: ${(e as Error).message}`);
        break;
      }
    }
    return done;
  }

  /** Hybrid search (full text + vectors) over the manuals and the current company's notes. */
  async search(query: string, limit = 5): Promise<KnowledgeHit[]> {
    const words = query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9ñ]{3,}/g) ?? [];
    const cols = { id: knowledgeChunk.id, source: knowledgeChunk.source, title: knowledgeChunk.title, heading: knowledgeChunk.heading, content: knowledgeChunk.content };
    let text: KnowledgeHit[] = [];
    if (words.length) {
      const tsq = sql`to_tsquery('spanish', ${words.map((w) => `${w}:*`).join(' | ')})`;
      text = await this.db.q.select(cols).from(knowledgeChunk).where(sql`${sql.raw('tsv')} @@ ${tsq}`)
        .orderBy(sql`ts_rank_cd(${sql.raw('tsv')}, ${tsq}) desc`).limit(20) as KnowledgeHit[];
    }
    let vector: KnowledgeHit[] = [];
    if (this.llm?.embedModel) {
      try {
        const [q] = await this.llm.embed([query]);
        if (q) {
          const rows = await this.db.q.select({ ...cols, embedding: knowledgeChunk.embedding }).from(knowledgeChunk).where(eq(knowledgeChunk.embedModel, this.llm.embedModel));
          vector = rows.map((r) => ({ r, s: cosine(q, r.embedding ?? []) })).filter((x) => x.s > 0.3).sort((a, b) => b.s - a.s).slice(0, 20)
            .map(({ r: { embedding: _e, ...rest } }) => rest);
        }
      } catch { /* the model is down: full text only */ }
    }
    return fuseRankings(text, vector, 60, limit);
  }

  async stats() {
    const [r] = await this.db.q.select({ chunks: sql<number>`count(*)::int`, embedded: sql<number>`count(${knowledgeChunk.embedding})::int` }).from(knowledgeChunk);
    return r ?? { chunks: 0, embedded: 0 };
  }

  // ---------- company notes ----------
  listNotes() { return this.db.q.select().from(note).where(eq(note.companyId, this.db.companyId)).orderBy(note.title); }

  async saveNote(id: string | null, input: { title: string; content: string; isActive?: boolean }) {
    const values = { title: input.title.trim(), content: input.content.trim(), isActive: input.isActive ?? true, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId };
    let noteId = id;
    if (id) {
      const [cur] = await this.db.q.select().from(note).where(and(eq(note.id, id), eq(note.companyId, this.db.companyId)));
      if (!cur) throw notFound('Nota', id);
      await this.db.q.update(note).set({ ...values, version: sql`${note.version} + 1` }).where(eq(note.id, id));
    } else {
      noteId = newId();
      await this.db.q.insert(note).values({ id: noteId, companyId: this.db.companyId, ...values, createdBy: this.db.ctx.userId });
    }
    await this.indexNote(noteId!, values.isActive ? values : null);
    return (await this.db.q.select().from(note).where(eq(note.id, noteId!)))[0]!;
  }

  private async indexNote(id: string, n: { title: string; content: string } | null) {
    await this.db.q.delete(knowledgeChunk).where(and(eq(knowledgeChunk.companyId, this.db.companyId), eq(knowledgeChunk.source, `note:${id}`)));
    if (!n) return;
    if (n.content.length > 20_000) throw new DomainError('VALIDATION', 'La nota es demasiado larga (máximo 20 000 caracteres)', 'validation');
    const chunks = chunkMarkdown(`# ${n.title}\n\n${n.content}`, n.title);
    if (chunks.length) {
      await this.db.q.insert(knowledgeChunk).values(chunks.map((c) => ({ id: newId(), companyId: this.db.companyId, source: `note:${id}`, title: c.title, heading: c.heading, content: c.content, contentHash: c.hash })));
    }
    await this.embedMissing(this.db.companyId);
  }
}
