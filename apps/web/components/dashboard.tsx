'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, Check, CheckCircle2, Circle, EyeOff, GripVertical, Info, LayoutGrid, OctagonAlert, Plus, RefreshCw, RotateCcw, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { BarChart, formatValue, Kpi } from '@/components/charts';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/misc';
import { get, post, put } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { cn } from '@/lib/utils';

type ColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';
type Size = 'sm' | 'md' | 'lg';
type WidgetData =
  | { kind: 'kpi'; value: number | null; format: 'money' | 'number' | 'pct'; previous?: number | null; caption?: string; link?: string }
  | { kind: 'series'; format: 'money' | 'number'; points: Array<{ label: string; value: number; link?: string }>; link?: string }
  | { kind: 'table'; columns: Array<{ key: string; label: string; type: ColumnType }>; rows: Array<Record<string, unknown>>; link?: string }
  | { kind: 'list'; items: Array<{ label: string; value?: string; tone?: 'neutral' | 'ok' | 'warn' | 'danger'; link?: string }>; empty?: string; link?: string };
interface Widget { code: string; module: string; label: string; size: Size; data: WidgetData | null; error: string | null }
interface Layout { order: string[]; hidden: string[]; sizes: Record<string, Size> }
interface Checklist { items: Array<{ code: string; label: string; description: string | null; link: string; done: boolean }>; dismissed: boolean }

const cell = (v: unknown, t: ColumnType) => (t === 'money' ? fmtMoney(v as string) : t === 'number' ? fmtQty(v as string) : String(v ?? '—'));
const TONE = { neutral: 'bg-ink/30', ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger' } as const;
const TONE_WORD = { neutral: '', ok: 'Bien', warn: 'Atención', danger: 'Urgente' } as const;
const SPAN: Record<Size, string> = { sm: '', md: 'xl:col-span-2', lg: 'md:col-span-2 xl:col-span-4' };
const SIZE_LABEL: Record<Size, string> = { sm: 'Pequeño', md: 'Mediano', lg: 'Ancho' };
const EMPTY: Layout = { order: [], hidden: [], sizes: {} };

function Body({ w, size }: { w: Widget; size: Size }) {
  const d = w.data;
  if (w.error || !d) return <p className="text-sm text-danger">{w.error ?? 'Sin datos'}</p>;
  if (d.kind === 'kpi') return <Kpi value={d.value} previous={d.previous} format={d.format} caption={d.caption} />;
  if (d.kind === 'series') return <BarChart points={d.points} format={d.format} title={w.label} width={size === 'lg' ? 1100 : 560} height={size === 'lg' ? 220 : 180} />;
  if (d.kind === 'table') return d.rows.length === 0 ? <p className="text-sm text-ink-faint">Sin datos</p> : (
    <table className="w-full text-base">
      <thead><tr>{d.columns.map((c) => <th key={c.key} className={cn('pb-1 text-left text-sm font-medium text-ink-soft', (c.type === 'money' || c.type === 'number') && 'text-right')}>{c.label}</th>)}</tr></thead>
      <tbody>{d.rows.map((r, i) => <tr key={i} className="border-t border-line">{d.columns.map((c) => <td key={c.key} className={cn('py-1.5', (c.type === 'money' || c.type === 'number') && 'num text-right')}>{cell(r[c.key], c.type)}</td>)}</tr>)}</tbody>
    </table>
  );
  return d.items.length === 0 ? <p className="text-sm text-ink-faint">{d.empty ?? 'Sin datos'}</p> : (
    <ul className="flex flex-col divide-y divide-line">
      {d.items.map((it, i) => {
        const content = <>
          <span className="flex items-center gap-2"><span className={cn('size-2 shrink-0 rounded-full', TONE[it.tone ?? 'neutral'])} aria-hidden />{it.label}
            {it.tone && it.tone !== 'neutral' && <span className="sr-only">({TONE_WORD[it.tone]})</span>}</span>
          {it.value && <span className="num shrink-0 text-ink-soft">{it.value}</span>}
        </>;
        return <li key={i}>{it.link ? <Link href={it.link} className="flex justify-between gap-3 py-1.5 hover:text-primary">{content}</Link> : <div className="flex justify-between gap-3 py-1.5">{content}</div>}</li>;
      })}
    </ul>
  );
}

interface Insight { rule: string; ruleLabel: string; key: string; severity: 'info' | 'warn' | 'danger'; title: string; body?: string | null; link?: string | null }
const SEVERITY = {
  danger: { icon: OctagonAlert, color: 'text-danger', wash: 'bg-danger-wash' },
  warn: { icon: AlertTriangle, color: 'text-warn', wash: 'bg-warn-wash' },
  info: { icon: Info, color: 'text-primary', wash: 'bg-primary-wash' },
} as const;

/** "Atención": what the modules' rules found in the data (selling below cost, running out, late payers…). */
function Insights() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['insights'], queryFn: () => get<Insight[]>('/insights'), staleTime: 120_000 });
  const [all, setAll] = useState(false);
  if (!q.data?.length) return null;
  const dismiss = async (i: Insight) => {
    qc.setQueryData<Insight[]>(['insights'], (l) => (l ?? []).filter((x) => !(x.rule === i.rule && x.key === i.key)));
    await post('/insights/dismiss', { rule: i.rule, key: i.key });
  };
  const shown = all ? q.data : q.data.slice(0, 4);
  return (
    <section className="page-enter mb-4 rounded-lg border border-line bg-surface p-4" aria-labelledby="insights-title">
      <header className="mb-3 flex items-center gap-2">
        <AlertTriangle className="size-4 text-warn" />
        <h2 id="insights-title" className="text-base font-semibold">Atención</h2>
        <span className="num rounded-full bg-paper px-2 text-sm text-ink-soft">{q.data.length}</span>
      </header>
      <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {shown.map((i) => {
          const s = SEVERITY[i.severity];
          const Icon = s.icon;
          const body = (
            <>
              <Icon className={cn('mt-0.5 size-4 shrink-0', s.color)} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{i.title}</span>
                {i.body && <span className="block text-sm text-ink-soft">{i.body}</span>}
              </span>
            </>
          );
          return (
            <li key={`${i.rule}|${i.key}`} className={cn('group relative flex items-start gap-2.5 rounded-md p-3 pr-9', s.wash)}>
              {i.link ? <Link href={i.link} className="flex flex-1 items-start gap-2.5 hover:underline">{body}</Link> : body}
              <button type="button" onClick={() => void dismiss(i)} aria-label={`Descartar: ${i.title}`} title="Descartar"
                className="absolute top-2 right-2 rounded p-1 text-ink-faint opacity-60 hover:bg-surface hover:text-ink group-hover:opacity-100 focus:opacity-100"><X className="size-3.5" /></button>
            </li>
          );
        })}
      </ul>
      {q.data.length > 4 && <button type="button" className="mt-2 text-sm text-primary hover:underline" onClick={() => setAll((v) => !v)}>{all ? 'Ver menos' : `Ver las ${q.data.length}`}</button>}
    </section>
  );
}

/** Set-up steps declared by the modules, until all are done or the user hides the card. */
function SetupChecklist() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['checklist'], queryFn: () => get<Checklist>('/onboarding/checklist'), staleTime: 60_000 });
  if (!q.data || q.data.dismissed || !q.data.items.length) return null;
  const done = q.data.items.filter((i) => i.done).length;
  if (done === q.data.items.length) return null;
  const pct = Math.round((done / q.data.items.length) * 100);
  const hide = async () => { await put('/me/preferences/checklist', { value: 'dismissed' }); await qc.invalidateQueries({ queryKey: ['checklist'] }); };
  return (
    <section className="page-enter mb-4 rounded-lg border border-line bg-surface p-4" aria-labelledby="setup-title">
      <header className="mb-3 flex flex-wrap items-center gap-3">
        <h2 id="setup-title" className="text-base font-semibold">Primeros pasos</h2>
        <span className="num text-sm text-ink-soft">{done} de {q.data.items.length} listos</span>
        <div className="h-2 min-w-32 flex-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de la puesta en marcha">
          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
        <button type="button" onClick={() => void hide()} className="rounded p-1 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Ocultar los primeros pasos" title="Ocultar"><X className="size-4" /></button>
      </header>
      <ol className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
        {q.data.items.map((i) => (
          <li key={i.code}>
            <Link href={i.link} className={cn('flex h-full items-start gap-2.5 rounded-md border p-2.5 transition-colors', i.done ? 'border-transparent bg-paper text-ink-faint' : 'border-line hover:border-primary hover:bg-primary-wash/40')}>
              {i.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-label="Listo" /> : <Circle className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-label="Pendiente" />}
              <span className="min-w-0">
                <span className={cn('block text-base font-medium', i.done ? 'line-through' : 'text-ink')}>{i.label}</span>
                {i.description && !i.done && <span className="block text-sm text-ink-soft">{i.description}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Home dashboard: the indicators of the enabled modules the user may see. Each user arranges them (order, size,
 * hidden) per company; the layout is saved in their preferences.
 */
export function Dashboard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => get<Widget[]>('/dashboard'), staleTime: 60_000 });
  const pref = useQuery({ queryKey: ['pref', 'dashboard'], queryFn: () => get<{ value: Layout | null }>('/me/preferences/dashboard'), staleTime: 300_000 });
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const layout: Layout = { ...EMPTY, ...(pref.data?.value ?? {}) };
  const save = async (next: Layout | null) => {
    qc.setQueryData(['pref', 'dashboard'], { value: next });
    await (next ? put('/me/preferences/dashboard', { value: next }) : put('/me/preferences/dashboard', { value: null }));
  };
  if (q.isLoading || pref.isLoading) return <><SetupChecklist /><Insights /><Spinner /></>;
  const all = q.data ?? [];
  if (!all.length) return <><SetupChecklist /><Insights /><p className="text-ink-soft">No hay indicadores para sus permisos y módulos activos.</p></>;
  const rank = (code: string) => { const i = layout.order.indexOf(code); return i < 0 ? 1000 + all.findIndex((w) => w.code === code) : i; };
  const ordered = [...all].sort((a, b) => rank(a.code) - rank(b.code));
  const visible = ordered.filter((w) => !layout.hidden.includes(w.code));
  const hidden = ordered.filter((w) => layout.hidden.includes(w.code));
  const sizeOf = (w: Widget) => layout.sizes[w.code] ?? w.size;
  const codes = () => ordered.map((w) => w.code);
  const move = (code: string, delta: number) => {
    const list = visible.map((w) => w.code);
    const i = list.indexOf(code); const j = i + delta;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    void save({ ...layout, order: [...list, ...hidden.map((w) => w.code)] });
  };
  const dropOn = (target: string) => {
    if (!dragging || dragging === target) return;
    const list = codes().filter((c) => c !== dragging);
    list.splice(list.indexOf(target), 0, dragging);
    void save({ ...layout, order: list });
    setDragging(null);
  };
  return (
    <>
      <SetupChecklist /><Insights />
      <div className="mb-2 flex items-center justify-end gap-3">
        {editing ? (
          <>
            <span className="mr-auto text-sm text-ink-soft">Arrastre los indicadores para ordenarlos, cambie su tamaño u ocúltelos.</span>
            <Button size="sm" variant="ghost" onClick={() => void save(null)}><RotateCcw className="size-4" />Restablecer</Button>
            <Button size="sm" onClick={() => setEditing(false)}><Check className="size-4" />Listo</Button>
          </>
        ) : (
          <>
            <button type="button" className="inline-flex items-center gap-1 text-sm text-ink-soft hover:text-ink" onClick={() => setEditing(true)}><LayoutGrid className="size-3.5" />Personalizar</button>
            <button type="button" className="inline-flex items-center gap-1 text-sm text-ink-soft hover:text-ink" onClick={() => void qc.invalidateQueries({ queryKey: ['dashboard'] })}>
              <RefreshCw className={cn('size-3.5', q.isFetching && 'animate-spin')} />Actualizar
            </button>
          </>
        )}
      </div>
      <div className="stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {visible.map((w, idx) => {
          const size = sizeOf(w);
          return (
            <section key={w.code} aria-label={w.label}
              draggable={editing} onDragStart={() => setDragging(w.code)} onDragEnd={() => setDragging(null)}
              onDragOver={(e) => { if (editing) e.preventDefault(); }} onDrop={() => dropOn(w.code)}
              className={cn('flex flex-col gap-3 rounded-lg border bg-surface p-4 transition-shadow', SPAN[size],
                editing ? 'border-dashed border-line-strong' : 'border-line', dragging === w.code && 'opacity-50', editing && dragging && dragging !== w.code && 'hover:ring-2 hover:ring-primary/40')}>
              <header className="flex items-baseline justify-between gap-2">
                {editing && <GripVertical className="size-4 shrink-0 cursor-grab self-center text-ink-faint" aria-hidden />}
                <h2 className="flex-1 text-base font-semibold text-ink">{w.label}</h2>
                {!editing && w.data?.link && <Link href={w.data.link} className="text-sm text-primary hover:underline">Ver</Link>}
              </header>
              {editing && (
                <div className="-mt-1 flex items-center gap-0.5 border-b border-dashed border-line pb-2">
                  <button type="button" className="rounded p-1 text-ink-soft hover:bg-ink/5 disabled:opacity-30" disabled={idx === 0} onClick={() => move(w.code, -1)} aria-label={`Mover ${w.label} antes`}><ArrowUp className="size-3.5" /></button>
                  <button type="button" className="rounded p-1 text-ink-soft hover:bg-ink/5 disabled:opacity-30" disabled={idx === visible.length - 1} onClick={() => move(w.code, 1)} aria-label={`Mover ${w.label} después`}><ArrowDown className="size-3.5" /></button>
                  <span className="mx-1 flex overflow-hidden rounded border border-line" role="radiogroup" aria-label={`Tamaño de ${w.label}`}>
                    {(['sm', 'md', 'lg'] as const).map((s) => (
                      <button key={s} type="button" role="radio" aria-checked={size === s} title={SIZE_LABEL[s]} onClick={() => void save({ ...layout, sizes: { ...layout.sizes, [w.code]: s } })}
                        className={cn('px-1.5 text-xs font-medium uppercase', size === s ? 'bg-primary text-white' : 'text-ink-soft hover:bg-ink/5')}>{s === 'sm' ? 'S' : s === 'md' ? 'M' : 'L'}</button>
                    ))}
                  </span>
                  <button type="button" className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-ink-soft hover:bg-ink/5 hover:text-danger" onClick={() => void save({ ...layout, hidden: [...layout.hidden, w.code] })} aria-label={`Ocultar ${w.label}`}><EyeOff className="size-3.5" />Ocultar</button>
                </div>
              )}
              <Body w={w} size={size} />
            </section>
          );
        })}
      </div>
      {editing && hidden.length > 0 && (
        <div className="pop mt-4 rounded-lg border border-dashed border-line-strong p-3">
          <p className="mb-2 text-sm text-ink-soft">Indicadores ocultos</p>
          <div className="flex flex-wrap gap-2">
            {hidden.map((w) => (
              <button key={w.code} type="button" onClick={() => void save({ ...layout, hidden: layout.hidden.filter((c) => c !== w.code) })}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-sm hover:border-primary hover:text-primary">
                <Plus className="size-3.5" />{w.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
export { formatValue };
