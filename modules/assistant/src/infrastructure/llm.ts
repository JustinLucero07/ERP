import type { AppConfig } from '@erp/core';

/**
 * Minimal chat/embedding client for two wire formats:
 *  - ollama: native /api/chat (tools, streaming NDJSON, `think: false` so small models answer fast) and /api/embed;
 *  - openai: any OpenAI-compatible server (/v1/chat/completions with SSE, /v1/embeddings).
 * Only what the assistant needs: messages, tool calls, streaming text, embeddings.
 */
export interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; toolCalls?: ToolCall[]; toolName?: string; toolCallId?: string }
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface ToolSpec { name: string; description: string; parameters: { type: 'object'; properties: Record<string, unknown>; required: string[] } }
export type ChatEvent = { type: 'text'; delta: string } | { type: 'tool_calls'; calls: ToolCall[] } | { type: 'done' };

export class LlmUnavailableError extends Error {}

export interface LlmClient {
  readonly model: string;
  readonly embedModel: string | null;
  chat(messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal): AsyncGenerator<ChatEvent>;
  embed(texts: string[]): Promise<number[][]>;
}

export function llmFromConfig(c: AppConfig): LlmClient | null {
  if (c.AI_PROVIDER === 'none' || !c.AI_BASE_URL) return null;
  return c.AI_PROVIDER === 'ollama'
    ? new OllamaClient(c.AI_BASE_URL, c.AI_MODEL, c.AI_EMBED_MODEL ?? null, c.AI_API_KEY ?? null, c.AI_TIMEOUT_MS)
    : new OpenAiClient(c.AI_BASE_URL, c.AI_MODEL, c.AI_EMBED_MODEL ?? null, c.AI_API_KEY ?? null, c.AI_TIMEOUT_MS);
}

let seq = 0;
const callId = () => `call_${Date.now().toString(36)}_${(seq++).toString(36)}`;

abstract class BaseClient {
  constructor(protected readonly base: string, readonly model: string, readonly embedModel: string | null, protected readonly key: string | null, protected readonly timeoutMs: number) {
    this.base = base.replace(/\/+$/, '');
  }
  protected async post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
        body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (e) {
      throw new LlmUnavailableError(`No se pudo conectar con el servidor de IA (${(e as Error).message})`);
    }
    if (!res.ok) throw new LlmUnavailableError(`El servidor de IA respondió ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return res;
  }
  /** Splits a streamed body into lines (NDJSON or SSE). */
  protected async *lines(res: Response): AsyncGenerator<string> {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) yield line;
      }
    }
    if (buf.trim()) yield buf.trim();
  }
}

class OllamaClient extends BaseClient implements LlmClient {
  async *chat(messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const res = await this.post('/api/chat', {
      model: this.model, stream: true, think: false, options: { temperature: 0.2, num_ctx: 8192 },
      messages: messages.map((m) => ({ role: m.role, content: m.content, ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t) => ({ function: { name: t.name, arguments: t.args } })) } : {}),
        ...(m.role === 'tool' && m.toolName ? { tool_name: m.toolName } : {}) })),
      tools: tools.map((t) => ({ type: 'function', function: t })),
    }, signal);
    const calls: ToolCall[] = [];
    for await (const line of this.lines(res)) {
      const j = JSON.parse(line) as { message?: { content?: string; tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> | string } }> }; done?: boolean; error?: string };
      if (j.error) throw new LlmUnavailableError(j.error);
      if (j.message?.content) yield { type: 'text', delta: j.message.content };
      for (const tc of j.message?.tool_calls ?? []) {
        const args = typeof tc.function.arguments === 'string' ? safeJson(tc.function.arguments) : tc.function.arguments;
        calls.push({ id: callId(), name: tc.function.name, args: args ?? {} });
      }
    }
    if (calls.length) yield { type: 'tool_calls', calls };
    yield { type: 'done' };
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.embedModel || !texts.length) return [];
    const res = await this.post('/api/embed', { model: this.embedModel, input: texts });
    return ((await res.json()) as { embeddings: number[][] }).embeddings;
  }
}

class OpenAiClient extends BaseClient implements LlmClient {
  async *chat(messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const res = await this.post('/v1/chat/completions', {
      model: this.model, stream: true, temperature: 0.2,
      messages: messages.map((m) => (m.role === 'tool'
        ? { role: 'tool', content: m.content, tool_call_id: m.toolCallId }
        : { role: m.role, content: m.content, ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.args) } })) } : {}) })),
      ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: t })) } : {}),
    }, signal);
    const partial = new Map<number, { id: string; name: string; args: string }>();
    for await (const line of this.lines(res)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      const j = safeJson(data) as { choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> } }> } | null;
      const d = j?.choices?.[0]?.delta;
      if (d?.content) yield { type: 'text', delta: d.content };
      for (const tc of d?.tool_calls ?? []) {
        const cur = partial.get(tc.index) ?? { id: tc.id ?? callId(), name: '', args: '' };
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        partial.set(tc.index, cur);
      }
    }
    if (partial.size) yield { type: 'tool_calls', calls: [...partial.values()].map((p) => ({ id: p.id, name: p.name, args: (safeJson(p.args) as Record<string, unknown>) ?? {} })) };
    yield { type: 'done' };
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.embedModel || !texts.length) return [];
    const res = await this.post('/v1/embeddings', { model: this.embedModel, input: texts });
    return ((await res.json()) as { data: Array<{ embedding: number[] }> }).data.map((d) => d.embedding);
  }
}

function safeJson(s: string): Record<string, unknown> | null {
  try { return JSON.parse(s) as Record<string, unknown>; } catch { return null; }
}
