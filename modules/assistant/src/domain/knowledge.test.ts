import { describe, expect, it } from 'vitest';
import { chunkMarkdown, cosine, fuseRankings } from './knowledge.js';
import { conversationTitle, looksLikeDataQuestion, manualContext, systemPrompt } from './prompt.js';
import { historyForModel } from '../application/assistant.service.js';

describe('assistant knowledge', () => {
  it('splits a manual by sections, keeping the document title on every chunk', () => {
    const md = '# 4. Ventas\n\nIntro.\n\n## Notas de débito\n\nUse el botón.\n\n## Guía de remisión\n\n1. Paso uno\n2. Paso dos\n';
    const c = chunkMarkdown(md, 'x');
    expect(c.map((x) => [x.title, x.heading])).toEqual([['4. Ventas', null], ['4. Ventas', 'Notas de débito'], ['4. Ventas', 'Guía de remisión']]);
    expect(c[2]!.content).toBe('1. Paso uno\n2. Paso dos');
    expect(new Set(c.map((x) => x.hash)).size).toBe(3);
  });

  it('splits long sections by paragraphs', () => {
    const md = `## Larga\n\n${Array.from({ length: 6 }, (_, i) => `Párrafo ${i} `.repeat(40)).join('\n\n')}`;
    const c = chunkMarkdown(md, 'Manual', 800);
    expect(c.length).toBeGreaterThan(2);
    expect(c.every((x) => x.content.length <= 1100)).toBe(true);
  });

  it('cosine similarity and reciprocal-rank fusion', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' };
    expect(fuseRankings([a, b], [b, c]).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(fuseRankings([a, b], []).map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('prompt and titles', () => {
    expect(systemPrompt({ companyName: 'ACME', userName: 'Ana', today: '2026-12-11', modules: ['ventas'] })).toContain('Nunca calcules');
    expect(conversationTitle('  ¿Cuánto   vendí este mes? ')).toBe('¿Cuánto vendí este mes?');
  });

  it('tells data questions (must use tools) from how-to questions (answered with the manual)', () => {
    for (const q of ['¿Cuánto le vendí a cada cliente este año?', 'cuánto me debe López', 'qué facturas están vencidas', 'stock de látex']) expect(looksLikeDataQuestion(q), q).toBe(true);
    for (const q of ['¿Cómo emito una nota de débito?', '¿Qué es una liquidación de compra?', '¿Dónde configuro la firma?']) expect(looksLikeDataQuestion(q), q).toBe(false);
    expect(manualContext([{ title: 'Ventas', heading: 'Notas', content: 'Paso 1' }])).toContain('### Ventas › Notas');
  });

  it('history keeps the data of the latest exchange for follow-ups and drops failed answers', () => {
    const h = historyForModel([
      { role: 'user', content: 'antes', toolName: null }, { role: 'tool', content: '{"viejo":1}', toolName: 'x' }, { role: 'assistant', content: 'No pude completar la respuesta: caído', toolName: null },
      { role: 'user', content: '¿cuánto debe López?', toolName: null }, { role: 'tool', content: '{"saldo":"423.97","vence":"2026-12-26"}', toolName: 'sales__customer_balance' },
      { role: 'assistant', content: 'Debe 423,97', toolName: null },
    ]);
    expect(h.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'assistant']);
    expect(h[2]!.content).toContain('2026-12-26');
  });
});
