'use client';
import { Loader2, Mic, MicOff, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { ApiError, get, post } from '@/lib/api';
import { today, useWarehouses } from '@/lib/inventory';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';
import { useQuery } from '@tanstack/react-query';

interface Candidate { id: string; title: string; subtitle?: string | null }
interface Proposal {
  source: 'ia' | 'reglas'; text: string; paymentTermsDays: number | null; warnings: string[];
  customer: { query: string | null; match: Candidate | null; candidates: Candidate[] };
  lines: Array<{ query: string; qty: number; unitPrice: number | null; match: Candidate | null; candidates: Candidate[] }>;
}
interface Line { productId: string; qty: string; unitPrice: string; query: string; candidates: Candidate[] }

// Web Speech API (Chrome, Edge, Safari); not in the TypeScript DOM library under these names
interface Recognition { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null }
type RecognitionCtor = new () => Recognition;
const speechApi = (): RecognitionCtor | null => (typeof window === 'undefined' ? null : ((window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition ?? null));

const EXAMPLES = ['Factúrale a Distribuidora Andes 10 detergentes a 5 dólares y 3 ácido cítrico, a 30 días', 'Para María Fernanda dos cajas de guantes de contado'];

/**
 * Dictated invoice: the user speaks (or types) the sale, the assistant proposes customer, products, quantities and
 * terms, the user corrects what is needed and the system creates the DRAFT invoice. Nothing is issued here.
 */
export function DictationSheet({ open, onClose, onCreated }: { open: boolean; onClose(): void; onCreated(id: string): void }) {
  const errorText = useErrorText();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches'), enabled: open });
  const warehouses = useWarehouses();
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [terms, setTerms] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const rec = useRef<Recognition | null>(null);
  const Api = speechApi();
  useEffect(() => { if (open) { setText(''); setProposal(null); setError(null); setLines([]); } else rec.current?.stop(); }, [open]);

  const listen = () => {
    if (!Api) return;
    if (listening) { rec.current?.stop(); return; }
    const r = new Api();
    r.lang = 'es-EC'; r.interimResults = true; r.continuous = false;
    const base = text ? `${text.trim()} ` : '';
    r.onresult = (e) => setText(base + Array.from(e.results).map((x) => x[0]!.transcript).join(' '));
    r.onend = () => setListening(false);
    r.onerror = (e) => { setListening(false); if (e.error !== 'no-speech' && e.error !== 'aborted') setError('No se pudo usar el micrófono. Revise el permiso del navegador o escriba el pedido.'); };
    rec.current = r; setListening(true); setError(null); r.start();
  };

  const interpret = async () => {
    setBusy(true); setError(null);
    try {
      const p = await post<Proposal>('/assistant/draft', { text, kind: 'invoice' });
      setProposal(p);
      setCustomerId(p.customer.match?.id ?? '');
      setTerms(p.paymentTermsDays === null ? '' : String(p.paymentTermsDays));
      setLines(p.lines.map((l) => ({ productId: l.match?.id ?? '', qty: String(l.qty), unitPrice: l.unitPrice === null ? '' : String(l.unitPrice), query: l.query, candidates: l.candidates })));
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'No se pudo interpretar el pedido'); } finally { setBusy(false); }
  };

  const create = async () => {
    setBusy(true); setError(null);
    try {
      const branchId = branches.data?.[0]?.id;
      const warehouseId = warehouses.data?.find((w) => w.branchId === branchId)?.id ?? warehouses.data?.[0]?.id ?? null;
      // prices not dictated: the product's sale price
      const priced = await Promise.all(lines.filter((l) => l.productId).map(async (l) => {
        const unitPrice = l.unitPrice || (await get<{ salePrice: string | null }>(`/inventory/products/${l.productId}`)).salePrice || '0';
        return { productId: l.productId, qty: Number(l.qty.replace(',', '.')), unitPrice: String(unitPrice).replace(',', '.') };
      }));
      const inv = await post<{ id: string }>('/sales/invoices', {
        customerId, branchId, warehouseId, docDate: today(), paymentMethod: terms === '0' ? 'cash' : 'credit',
        ...(terms !== '' ? { paymentTermsDays: Number(terms) } : {}), lines: priced, notes: `Dictada: «${text.slice(0, 300)}»`,
      });
      onCreated(inv.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'No se pudo crear el borrador'); } finally { setBusy(false); }
  };

  const valid = Boolean(customerId) && lines.some((l) => l.productId) && lines.every((l) => !l.productId || Number(l.qty.replace(',', '.')) > 0);
  return (
    <Sheet open={open} onClose={onClose} wide title="Dictar una factura" description="Diga o escriba la venta; el asistente arma la factura en borrador para que la revise antes de emitirla."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        {proposal ? <Button onClick={() => void create()} disabled={busy || !valid}>{busy && <Loader2 className="size-4 animate-spin" />}Crear borrador</Button>
          : <Button onClick={() => void interpret()} disabled={busy || text.trim().length < 3}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}Interpretar</Button>}
      </>}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <button type="button" onClick={listen} disabled={!Api} aria-pressed={listening} aria-label={listening ? 'Detener el dictado' : 'Dictar con el micrófono'}
            title={Api ? undefined : 'Este navegador no permite dictar: escriba el pedido'}
            className={cn('relative grid size-14 shrink-0 place-items-center rounded-full text-white transition-colors disabled:bg-ink-faint', listening ? 'bg-danger' : 'bg-primary hover:bg-primary-strong')}>
            {listening && <span className="absolute inset-0 animate-ping rounded-full bg-danger/40" aria-hidden />}
            {listening ? <MicOff className="relative size-6" /> : <Mic className="size-6" />}
          </button>
          <Field label={listening ? 'Escuchando…' : 'Pedido'} className="flex-1" hint={`Ejemplo: «${EXAMPLES[0]}»`}>
            {(p) => <Textarea {...p} rows={3} value={text} onChange={(e) => { setText(e.target.value); setProposal(null); }} placeholder="Factúrale a… 10 detergentes a 5 dólares, a 30 días" />}
          </Field>
        </div>
        {!Api && <p className="text-sm text-ink-faint">Para dictar con la voz use Chrome, Edge o Safari. El audio lo transcribe el navegador; al sistema solo llega el texto.</p>}
        {error && <Alert>{error}</Alert>}
        {proposal && (
          <section className="pop flex flex-col gap-3 rounded-lg border border-line p-4">
            <p className="flex items-center gap-2 text-sm text-ink-soft"><Sparkles className="size-4 text-primary" />Propuesta {proposal.source === 'ia' ? 'del asistente' : 'por reglas (sin modelo de IA)'} · revise antes de crear</p>
            {proposal.warnings.length > 0 && <Alert tone="warn">{proposal.warnings.join(' ')}</Alert>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_12rem]">
              <Field label={`Cliente${proposal.customer.query ? ` («${proposal.customer.query}»)` : ''}`}>{(p) => (
                <Select {...p} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Elija el cliente…</option>
                  {proposal.customer.candidates.map((c) => <option key={c.id} value={c.id}>{c.title}{c.subtitle ? ` · ${c.subtitle}` : ''}</option>)}
                </Select>
              )}</Field>
              <Field label="Plazo">{(p) => (
                <Select {...p} value={terms} onChange={(e) => setTerms(e.target.value)}>
                  <option value="">El del cliente</option><option value="0">De contado</option>
                  {[8, 15, 30, 45, 60, 90].concat(terms && !['0', '8', '15', '30', '45', '60', '90'].includes(terms) ? [Number(terms)] : []).map((d) => <option key={d} value={d}>{d} días</option>)}
                </Select>
              )}</Field>
            </div>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-ink-faint uppercase"><th className="pb-1">Producto</th><th className="w-24 pb-1">Cantidad</th><th className="w-28 pb-1">Precio</th><th className="w-8" /></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="py-1.5 pr-2">
                      <Select aria-label={`Producto para «${l.query}»`} value={l.productId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
                        <option value="">«{l.query}»: elija…</option>
                        {l.candidates.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                      </Select>
                    </td>
                    <td className="py-1.5 pr-2"><Input aria-label="Cantidad" className="num" inputMode="decimal" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} /></td>
                    <td className="py-1.5 pr-2"><Input aria-label="Precio unitario" className="num" inputMode="decimal" placeholder="De lista" value={l.unitPrice} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value } : x)))} /></td>
                    <td><button type="button" aria-label="Quitar línea" onClick={() => setLines(lines.filter((_, j) => j !== i))} className="rounded p-1 text-ink-faint hover:text-danger"><Trash2 className="size-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm text-ink-faint">Se crea en <Badge>borrador</Badge>: no se emite ni se envía al SRI hasta que usted la revise y pulse Emitir.</p>
          </section>
        )}
      </div>
    </Sheet>
  );
}
