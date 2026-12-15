import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, ownerQuery, startApi, VALID } from './helpers.js';
import { FakeLlm } from './fake-llm.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

type Ev = { type: string; [k: string]: any };

/** Posts a question and collects the server-sent events. */
async function ask(c: Client, baseUrl: string, message: string, conversationId?: string): Promise<Ev[]> {
  const res = await fetch(`${baseUrl}/assistant/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${c.token}` }, body: JSON.stringify({ message, conversationId }),
  });
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const text = await res.text();
  return text.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as Ev);
}
const answerOf = (evs: Ev[]) => evs.reduce((a, e) => (e.type === 'delta' ? a + e.text : e.type === 'replace' ? e.text : a), '');

describe('Fase 9c — asistente con IA: manual, datos con los permisos del usuario, historial', () => {
  const llm = new FakeLlm();
  let x: Phase2Ctx;
  let seller: Client;
  let viewer: Client;

  beforeAll(async () => {
    await llm.start();
    x = await phase2Company(VALID.rucFactory, 'Asistida S.A.', { AI_PROVIDER: 'ollama', AI_BASE_URL: llm.url, AI_EMBED_MODEL: 'fake-embed' });
    const cust = await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Ferretería López', roles: ['customer'] });
    const p = await x.admin.post('/inventory/products', { code: 'CEM', name: 'Cemento', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '10' });
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-01-02', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: p.body.id, uomId: x.uom.UND, qty: 100, unitCost: '6' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
    const inv = await x.admin.post('/sales/invoices', { customerId: cust.body.id, branchId: x.branch1, warehouseId: x.wh1, docDate: today, lines: [{ productId: p.body.id, qty: 12, unitPrice: '10' }] });
    expect((await x.admin.post(`/sales/invoices/${inv.body.id}/issue`)).status).toBe(200);

    const mk = async (code: string, permissions: string[]) => {
      const role = await x.admin.post('/roles', { code, name: code, permissions });
      const u = await x.admin.post('/users', { email: `${code}-${x.companyId.slice(-6)}@test.local`, fullName: `Usuario ${code}`, password: 'Clave12345' });
      await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.body.id, scopeType: 'company' });
      const c = new Client(x.api.baseUrl);
      await c.login(u.body.email, 'Clave12345', x.companyId);
      return c;
    };
    seller = await mk('vend_ia', ['assistant.chat.use', 'sales.invoice.read', 'reporting.report.read']);
    viewer = await mk('sin_ventas', ['assistant.chat.use', 'reporting.report.read']);
  }, 90_000);
  afterAll(async () => { await x?.api.close(); await llm.stop(); });

  it('indexes the user manuals with full text and embeddings', async () => {
    const r = await x.admin.post('/assistant/knowledge/reindex');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.files).toBeGreaterThan(10);
    expect(r.body.chunks).toBeGreaterThan(40);
    // the shared test database may already hold the manual (indexed by a worker without embeddings): what matters is the end state
    const st = (await x.admin.get('/assistant/status')).body;
    expect(st.knowledge.embedded).toBe(st.knowledge.chunks);
    const again = await x.admin.post('/assistant/knowledge/reindex');
    expect(again.body).toMatchObject({ added: 0, removed: 0, embedded: 0 }); // nothing changed
    expect((await seller.get('/assistant/status')).body).toMatchObject({ enabled: true, model: 'qwen3.5:4b', embedModel: 'fake-embed' });
  });

  it('answers how-to questions from the manual and cites the section', async () => {
    const evs = await ask(seller, x.api.baseUrl, '¿Cómo emito una nota de débito?');
    expect(evs[0]).toMatchObject({ type: 'start', title: '¿Cómo emito una nota de débito?' });
    expect(evs.find((e) => e.type === 'tool')).toMatchObject({ label: 'Manual' });
    expect(answerOf(evs)).toMatch(/^Según el manual: .*débito/i);
    const sources = evs.find((e) => e.type === 'sources')!.sources as Array<{ kind: string; label: string }>;
    expect(sources.some((s) => s.kind === 'manual' && /débito/i.test(s.label))).toBe(true);
    expect(evs.at(-1)).toMatchObject({ type: 'done', model: 'qwen3.5:4b' });
  });

  it('queries company data through the report datasets, with the user\'s permissions', async () => {
    const evs = await ask(seller, x.api.baseUrl, 'Cuánto le vendí a cada cliente este año');
    const answer = answerOf(evs);
    expect(answer).toContain('Ferretería López');
    expect(answer, answer).toContain('Ventas sin IVA: $120,00'); // 12 × 10, computed and labelled by the server
    expect(answer, answer).toContain('Total facturado con IVA: $138,00');
    expect(answer).toContain('1. Ferretería López');
    expect(evs.filter((e) => e.type === 'tool').map((e) => e.label)).toEqual(['Ventas (detalle por producto)']);
    // a role without sales permissions gets no sales data even if the model asks for it
    const denied = answerOf(await ask(viewer, x.api.baseUrl, 'Cuánto vendí este año'));
    expect(denied).toMatch(/no tiene (acceso|permiso)/i);
    expect(denied).not.toContain('Ferretería');
  });

  it('lists the product catalog (services included), and replaces an answer that explains internals with the computed one', async () => {
    const products = answerOf(await ask(x.admin, x.api.baseUrl, '¿Qué productos tengo?'));
    expect(products).toMatch(/Productos — al \d{2}\/\d{2}\/\d{4}/);
    expect(products).toContain('CEM · Cemento');
    const evs = await ask(x.admin, x.api.baseUrl, 'Explícame las ventas de este año');
    expect(evs.some((e) => e.type === 'replace')).toBe(true);
    const answer = answerOf(evs);
    expect(answer).not.toContain('sales.invoice_lines');
    expect(answer).toContain('Total facturado con IVA: $138,00');
    const conv = (await x.admin.get(`/assistant/conversations/${evs[0]!.conversationId}`)).body;
    expect(conv.messages.at(-1).content).toContain('Total facturado con IVA: $138,00'); // the stored answer is the corrected one
  });

  it('uses the tools modules declare in their manifest (sales: customer balance), only with their permission', async () => {
    const evs = await ask(x.admin, x.api.baseUrl, '¿Cuánto me debe Ferretería López?');
    expect(answerOf(evs)).toContain('"saldo_total":"138.00"');
    // the seller has no receivables permission: the tool is not even offered to the model
    const offered = async (c: typeof seller) => { await ask(c, x.api.baseUrl, '¿Cuánto me debe López?'); return llm.requests.filter((r) => r.path === '/api/chat').at(-1)!.body.tools.map((t: { function: { name: string } }) => t.function.name); };
    expect(await offered(seller)).not.toContain('sales__customer_balance');
  });

  it('keeps the conversation per user, with the tool calls audited', async () => {
    const list = (await seller.get('/assistant/conversations')).body as Array<{ id: string; title: string }>;
    expect(list.map((c) => c.title)).toEqual(['¿Cuánto me debe López?', 'Cuánto le vendí a cada cliente este año', '¿Cómo emito una nota de débito?']);
    const conv = (await seller.get(`/assistant/conversations/${list[1]!.id}`)).body;
    expect(conv.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(conv.messages[1].toolCalls.map((t: { name: string }) => t.name)).toEqual(['consultar_datos']);
    expect((await viewer.get(`/assistant/conversations/${list[1]!.id}`)).status).toBe(404); // not shared between users
    // a follow-up keeps the history: the model receives the previous question and answer
    await ask(seller, x.api.baseUrl, 'Y el mes pasado', list[1]!.id);
    const lastChat = llm.requests.filter((r) => r.path === '/api/chat').at(-2)!.body.messages as Array<{ role: string; content: string }>;
    expect(lastChat.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['Cuánto le vendí a cada cliente este año', 'Y el mes pasado']);
    const [row] = await ownerQuery<{ n: number }>("select count(*)::int n from assistant.message where conversation_id = $1 and role = 'tool'", [list[1]!.id]);
    expect(row!.n).toBe(2);
  });

  it('company notes become knowledge for that company only', async () => {
    const n = await x.admin.post('/assistant/notes', { title: 'Política de devoluciones', content: 'Las devoluciones se aceptan hasta 15 días con la factura original y el producto sellado.' });
    expect(n.status).toBe(201);
    const evs = await ask(seller, x.api.baseUrl, '¿Cómo funciona la política de devoluciones?');
    expect(answerOf(evs)).toContain('15 días');
  });

  it('without a model it still answers with the manual sections', async () => {
    const api = await startApi(undefined, { AI_PROVIDER: 'none' });
    try {
      const c = new Client(api.baseUrl);
      await c.login(x.adminEmail, x.adminPassword, x.companyId);
      expect((await c.get('/assistant/status')).body).toMatchObject({ enabled: false });
      const answer = answerOf(await ask(c, api.baseUrl, 'guía de remisión transportista placa'));
      expect(answer).toContain('no está conectado a un modelo');
      expect(answer).toMatch(/Guía de remisión/);
    } finally { await api.close(); }
  });
});
