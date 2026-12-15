'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, BookOpen, Database, History, Loader2, MessageSquarePlus, Sparkles, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, get, streamEvents } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn, formatDateTime } from '@/lib/utils';
import { Markdown } from './markdown';

interface Source { kind: 'manual' | 'note' | 'data'; label: string; ref?: string }
interface Msg { id?: string; role: 'user' | 'assistant'; content: string; sources?: Source[] | null; tools?: string[]; pending?: boolean; error?: string }
type Ev =
  | { type: 'start'; conversationId: string; title: string } | { type: 'delta'; text: string } | { type: 'replace'; text: string } | { type: 'tool'; label: string }
  | { type: 'sources'; sources: Source[] } | { type: 'done'; messageId: string } | { type: 'error'; message: string };
interface Status { enabled: boolean; model: string | null }

const SUGGESTIONS = [
  '¿Cómo emito una nota de crédito?',
  '¿Cuánto vendí este mes por cliente?',
  '¿Qué clientes tienen facturas vencidas?',
  '¿Cómo registro una guía de remisión?',
];

/**
 * AI assistant side panel. Non-modal: the user keeps working while it answers. The answer streams in; the tools the
 * assistant used (manual, data sources) are shown as it works, and the sources are listed under the answer.
 */
export function AssistantPanel({ open, onClose, initialQuestion, onConsumed }: { open: boolean; onClose(): void; initialQuestion?: string | null; onConsumed?(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const status = useQuery({ queryKey: ['assistant-status'], queryFn: () => get<Status>('/assistant/status'), enabled: open && can('assistant.chat.use'), staleTime: 60_000 });
  const history = useQuery({ queryKey: ['assistant-conversations'], queryFn: () => get<Array<{ id: string; title: string; updatedAt: string }>>('/assistant/conversations'), enabled: open && showHistory });

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); }, [msgs]);
  useEffect(() => { if (open) setTimeout(() => field.current?.focus(), 50); }, [open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, busy, onClose]);

  const patchLast = (fn: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), fn(all.at(-1)!)]);
  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setInput('');
    setShowHistory(false);
    setMsgs((m) => [...m, { role: 'user', content: q }, { role: 'assistant', content: '', pending: true, tools: [] }]);
    setBusy(true);
    abort.current = new AbortController();
    try {
      await streamEvents<Ev>('/assistant/chat', { conversationId, message: q }, (e) => {
        if (e.type === 'start') setConversationId(e.conversationId);
        else if (e.type === 'delta') patchLast((m) => ({ ...m, content: m.content + e.text }));
        else if (e.type === 'replace') patchLast((m) => ({ ...m, content: e.text }));
        else if (e.type === 'tool') patchLast((m) => ({ ...m, tools: [...(m.tools ?? []), e.label] }));
        else if (e.type === 'sources') patchLast((m) => ({ ...m, sources: e.sources }));
        else if (e.type === 'error') patchLast((m) => ({ ...m, error: e.message }));
        else if (e.type === 'done') patchLast((m) => ({ ...m, id: e.messageId, pending: false }));
      }, abort.current.signal);
    } catch (e) {
      patchLast((m) => ({ ...m, error: e instanceof ApiError ? e.message : 'No se pudo contactar al asistente' }));
    } finally {
      patchLast((m) => ({ ...m, pending: false }));
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['assistant-conversations'] });
    }
  };
  const load = async (id: string) => {
    const c = await get<{ id: string; messages: Array<{ id: string; role: 'user' | 'assistant'; content: string; sources: Source[] | null }> }>(`/assistant/conversations/${id}`);
    setConversationId(c.id);
    setMsgs(c.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, sources: m.sources })));
    setShowHistory(false);
  };
  useEffect(() => {
    if (open && initialQuestion && !busy) { onConsumed?.(); void send(initialQuestion); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialQuestion]);
  const reset = () => { abort.current?.abort(); setConversationId(null); setMsgs([]); setShowHistory(false); field.current?.focus(); };

  if (!open) return null;
  return (
    <aside aria-label="Asistente" className="assistant-panel fixed inset-y-0 right-0 z-40 flex w-full max-w-[440px] flex-col border-l border-line bg-surface shadow-2xl">
      <header className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-white"><Sparkles className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold leading-tight">Asistente</p>
          <p className="truncate text-xs text-ink-faint">{status.data?.enabled ? `Modelo ${status.data.model} · solo consulta, con sus permisos` : 'Sin modelo conectado: responde con el manual'}</p>
        </div>
        <button type="button" onClick={() => setShowHistory((v) => !v)} aria-pressed={showHistory} title="Conversaciones anteriores" className={cn('rounded-md p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink', showHistory && 'bg-ink/5 text-ink')}><History className="size-4" /></button>
        <button type="button" onClick={reset} title="Nueva conversación" className="rounded-md p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink"><MessageSquarePlus className="size-4" /></button>
        <button type="button" onClick={onClose} aria-label="Cerrar asistente" className="rounded-md p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink"><X className="size-4" /></button>
      </header>

      <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4">
        {showHistory ? (
          <div>
            <p className="mb-2 text-sm font-medium text-ink-soft">Conversaciones anteriores</p>
            {history.isLoading && <p className="text-sm text-ink-faint">Cargando…</p>}
            {history.data?.length === 0 && <p className="text-sm text-ink-faint">Todavía no hay conversaciones.</p>}
            <ul className="flex flex-col gap-1">
              {history.data?.map((c) => (
                <li key={c.id}><button type="button" onClick={() => void load(c.id)} className="w-full rounded-md px-3 py-2 text-left hover:bg-paper">
                  <span className="block truncate text-base">{c.title}</span><span className="num block text-xs text-ink-faint">{formatDateTime(c.updatedAt)}</span>
                </button></li>
              ))}
            </ul>
          </div>
        ) : msgs.length === 0 ? (
          <div className="flex h-full flex-col justify-end gap-4 pb-2">
            <div>
              <p className="text-lg font-semibold">¿En qué le ayudo?</p>
              <p className="mt-1 text-base text-ink-soft">Pregunte cómo hacer algo en el sistema o consulte cifras de su empresa. Solo veo lo que su usuario puede ver y nunca modifico datos.</p>
            </div>
            <div className="grid gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => void send(s)} className="rounded-lg border border-line px-3 py-2 text-left text-base text-ink-soft transition-colors hover:border-primary/40 hover:bg-primary-wash/50 hover:text-ink">{s}</button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="flex flex-col gap-4">
            {msgs.map((m, i) => (
              <li key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                {m.role === 'user' ? (
                  <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-base text-white">{m.content}</p>
                ) : (
                  <div className="w-full max-w-[95%]">
                    {(m.tools?.length ?? 0) > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {m.tools!.map((t, k) => <span key={k} className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-0.5 text-xs text-ink-soft">{t === 'Manual' ? <BookOpen className="size-3" /> : <Database className="size-3" />}{t === 'Manual' ? 'Consultó el manual' : `Consultó: ${t}`}</span>)}
                      </div>
                    )}
                    {m.content ? <Markdown text={m.content} /> : m.pending && (
                      <p className="flex items-center gap-2 text-base text-ink-faint"><Loader2 className="size-4 animate-spin" />{m.tools?.length ? 'Preparando la respuesta…' : 'Pensando…'}</p>
                    )}
                    {m.error && <p className="mt-2 rounded-md bg-danger-wash px-3 py-2 text-sm text-danger">{m.error}</p>}
                    {m.sources && m.sources.length > 0 && (
                      <div className="mt-2 border-t border-line pt-2">
                        <p className="mb-1 text-xs font-medium text-ink-faint">Fuentes</p>
                        <ul className="flex flex-col gap-0.5">{m.sources.map((s, k) => <li key={k} className="flex items-center gap-1.5 text-xs text-ink-soft">{s.kind === 'data' ? <Database className="size-3" /> : <BookOpen className="size-3" />}{s.label}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      <form className="border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        <div className="flex items-end gap-2 rounded-xl border border-line-strong bg-surface px-3 py-2 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
          <textarea ref={field} rows={1} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escriba su pregunta…" aria-label="Pregunta para el asistente" maxLength={2000}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); } }}
            className="max-h-36 min-h-6 flex-1 resize-none bg-transparent text-base outline-none placeholder:text-ink-faint" style={{ fieldSizing: 'content' } as React.CSSProperties} />
          {busy
            ? <button type="button" onClick={() => abort.current?.abort()} aria-label="Detener" className="grid size-8 place-items-center rounded-lg bg-ink/10 text-ink hover:bg-ink/15"><Square className="size-3.5 fill-current" /></button>
            : <button type="submit" disabled={!input.trim()} aria-label="Enviar" className="grid size-8 place-items-center rounded-lg bg-primary text-white transition-opacity disabled:opacity-40"><ArrowUp className="size-4" /></button>}
        </div>
        <p className="mt-1.5 px-1 text-xs text-ink-faint">Enter para enviar · Mayús + Enter para nueva línea. Verifique las cifras importantes en sus reportes.</p>
      </form>
    </aside>
  );
}
