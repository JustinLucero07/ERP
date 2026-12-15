import { createServer, type Server } from 'node:http';

/**
 * Deterministic stand-in for an Ollama server (native /api/chat with tools, /api/embed), so the assistant's whole
 * flow — tool calls, permissions, streaming, history — is tested without a real model:
 *   question with "cómo" → buscar_en_manual → answers from the manual;
 *   any other question → consultar_datos(ventas by customer, this year) → answers with the data.
 */
export class FakeLlm {
  private server?: Server;
  url = '';
  readonly requests: Array<{ path: string; body: any }> = [];

  async start() {
    this.server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        this.requests.push({ path: req.url ?? '', body });
        if (req.url === '/api/embed') {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ embeddings: (body.input as string[]).map(vector) }));
          return;
        }
        if (req.url !== '/api/chat') { res.statusCode = 404; res.end(); return; }
        res.setHeader('content-type', 'application/x-ndjson');
        const line = (o: unknown) => res.write(`${JSON.stringify(o)}\n`);
        const msgs = body.messages as Array<{ role: string; content: string; tool_name?: string }>;
        const last = msgs.at(-1)!;
        const call = (name: string, args: Record<string, unknown>) => line({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] }, done: false });
        const say = (text: string) => { line({ message: { role: 'assistant', content: text.slice(0, 20) }, done: false }); line({ message: { role: 'assistant', content: text.slice(20) }, done: false }); };
        if (last.role === 'user') {
          if (/c[oó]mo/i.test(last.content)) call('buscar_en_manual', { pregunta: last.content });
          else if (/debe/i.test(last.content) && (body.tools as Array<{ function: { name: string } }>).some((t) => t.function.name === 'sales__customer_balance')) call('sales__customer_balance', { cliente: 'lópez' });
          else if (/productos/i.test(last.content)) call('consultar_datos', { tema: 'productos' });
          else call('consultar_datos', { tema: 'ventas', periodo: 'este_anio', agrupar_por: 'cliente' });
        } else if (last.role === 'tool' && last.tool_name === 'buscar_en_manual') {
          say(`Según el manual: ${last.content.slice(0, 120)}`);
        } else if (/explícame/i.test(msgs.filter((m) => m.role === 'user').at(-1)!.content)) {
          // a small model sometimes explains the query instead of answering: the server must replace it
          say('Para obtener el total consulta la fuente `sales.invoice_lines` agrupando por mes y sumando el campo total.');
        } else {
          say(`Datos: ${last.content.slice(0, 700)}`);
        }
        line({ message: { role: 'assistant', content: '' }, done: true });
        res.end();
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', () => r()));
    const addr = this.server.address() as { port: number };
    this.url = `http://127.0.0.1:${addr.port}`;
  }

  async stop() { await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r())); }
}

/** Bag-of-words vector (32 dims) so related texts are similar. */
function vector(text: string): number[] {
  const v = new Array<number>(32).fill(0);
  for (const w of text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z]{3,}/g) ?? []) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 32]! += 1;
  }
  return v;
}
