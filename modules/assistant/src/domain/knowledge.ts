import { createHash } from 'node:crypto';

/** A searchable piece of the manuals or of a company note. */
export interface Chunk { title: string; heading: string | null; content: string; hash: string }

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);

/**
 * Splits a Markdown manual into sections (## headings), and long sections into paragraphs groups of ~maxChars, so each
 * chunk answers one task. The document title (# heading) is kept on every chunk to give the model context.
 */
export function chunkMarkdown(markdown: string, fallbackTitle: string, maxChars = 1400): Chunk[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let title = fallbackTitle;
  const sections: Array<{ heading: string | null; body: string[] }> = [{ heading: null, body: [] }];
  for (const line of lines) {
    const h1 = /^#\s+(.+)/.exec(line);
    const h2 = /^#{2,3}\s+(.+)/.exec(line);
    if (h1 && !line.startsWith('##')) { title = h1[1]!.trim(); continue; }
    if (h2) { sections.push({ heading: h2[1]!.trim(), body: [] }); continue; }
    sections.at(-1)!.body.push(line);
  }
  const out: Chunk[] = [];
  for (const s of sections) {
    const text = s.body.join('\n').trim();
    if (!text) continue;
    const paragraphs = text.split(/\n{2,}/);
    let buf = '';
    const flush = () => {
      const content = buf.trim();
      if (content) out.push({ title, heading: s.heading, content, hash: hash(`${title}|${s.heading}|${content}`) });
      buf = '';
    };
    for (const p of paragraphs) {
      if (buf && buf.length + p.length > maxChars) flush();
      buf += `${p}\n\n`;
    }
    flush();
  }
  return out;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Hybrid ranking: full-text rank (normalized to the best hit) and vector similarity, combined with reciprocal-rank
 * fusion so neither scale dominates. Works with full-text only when there are no embeddings.
 */
export function fuseRankings<T extends { id: string }>(textHits: T[], vectorHits: T[], k = 60, limit = 5): T[] {
  const score = new Map<string, { item: T; s: number }>();
  const add = (list: T[]) => list.forEach((item, i) => {
    const cur = score.get(item.id) ?? { item, s: 0 };
    cur.s += 1 / (k + i + 1);
    score.set(item.id, cur);
  });
  add(textHits);
  add(vectorHits);
  return [...score.values()].sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.item);
}
