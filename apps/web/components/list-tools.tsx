'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Check, ChevronDown, Download, Search, Trash2, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Column } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, openFile, put } from '@/lib/api';
import { cn } from '@/lib/utils';

export type ListState = Record<string, string>;
interface SavedView { name: string; state: ListState }
export interface ListFilter { key: string; label: string; options: Array<{ value: string; label: string }> }

const norm = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Every word of the search appears in one of the texts (accents and case ignored). */
export const matchesText = (q: string, ...texts: unknown[]) => {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hay = texts.map(norm).join(' ');
  return words.every((w) => hay.includes(w));
};
/** Date (yyyy-mm-dd) within an optional range. */
export const inRange = (date: string | null | undefined, from?: string, to?: string) => (!from || (date ?? '') >= from) && (!to || (date ?? '') <= to);

/**
 * State of a list (search, dates and filters) kept in the URL, so it survives a reload, can be shared and is reachable
 * from a chart ("ventas de marzo" → ?from=2026-03-01&to=2026-03-31); plus the views the user saved for this list.
 */
export function useListView(pageKey: string, keys: string[]) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const all = useMemo(() => ['q', 'from', 'to', ...keys], [keys]);
  const read = (): ListState => Object.fromEntries(all.map((k) => [k, params.get(k) ?? '']));
  const [state, setState] = useState<ListState>(read);
  // keep the URL in step (replace: filters are not history entries); the record id param (?id=) is preserved
  useEffect(() => {
    const next = new URLSearchParams(params.toString());
    for (const k of all) { if (state[k]) next.set(k, state[k]!); else next.delete(k); }
    const qs = next.toString();
    if (qs !== params.toString()) router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const prefKey = `views:${pageKey}`;
  const views = useQuery({ queryKey: ['pref', prefKey], queryFn: () => get<{ value: SavedView[] | null }>(`/me/preferences/${prefKey}`), staleTime: 300_000 });
  const saved = views.data?.value ?? [];
  const writeViews = async (next: SavedView[]) => { await put(`/me/preferences/${prefKey}`, { value: next }); await qc.invalidateQueries({ queryKey: ['pref', prefKey] }); };
  const clean = (s: ListState) => Object.fromEntries(Object.entries(s).filter(([, v]) => v));
  const same = (a: ListState, b: ListState) => JSON.stringify(clean(a)) === JSON.stringify(clean(b));
  return {
    state,
    set: (k: string, v: string) => setState((s) => ({ ...s, [k]: v })),
    reset: () => setState(Object.fromEntries(all.map((k) => [k, '']))),
    active: Object.values(state).some(Boolean),
    views: saved,
    current: saved.find((v) => same(v.state, state))?.name ?? null,
    apply: (v: SavedView) => setState({ ...Object.fromEntries(all.map((k) => [k, ''])), ...v.state }),
    save: (name: string) => writeViews([...saved.filter((v) => v.name !== name), { name, state: clean(state) }]),
    remove: (name: string) => writeViews(saved.filter((v) => v.name !== name)),
  };
}

type View = ReturnType<typeof useListView>;

/** Search, date range, filters and saved views above a list; selection actions when rows are selected. */
export function ListToolbar({ view, placeholder = 'Buscar…', dates, filters = [], selected = 0, onExport, onClear, children }: {
  view: View; placeholder?: string; dates?: string; filters?: ListFilter[]; selected?: number; onExport?(): void; onClear?(): void; children?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-faint" />
          <input value={view.state.q ?? ''} onChange={(e) => view.set('q', e.target.value)} placeholder={placeholder} aria-label="Buscar en la lista"
            className="h-9 w-full rounded-md border border-line-strong bg-surface pr-3 pl-8 text-base outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
        </label>
        {dates && (
          <span className="flex items-center gap-1 text-sm text-ink-soft">
            <span className="sr-only sm:not-sr-only">{dates}</span>
            <input type="date" aria-label={`${dates}: desde`} value={view.state.from ?? ''} onChange={(e) => view.set('from', e.target.value)} className="num h-9 rounded-md border border-line-strong bg-surface px-2 text-base" />
            <span aria-hidden>–</span>
            <input type="date" aria-label={`${dates}: hasta`} value={view.state.to ?? ''} onChange={(e) => view.set('to', e.target.value)} className="num h-9 rounded-md border border-line-strong bg-surface px-2 text-base" />
          </span>
        )}
        {filters.map((f) => (
          <select key={f.key} aria-label={f.label} value={view.state[f.key] ?? ''} onChange={(e) => view.set(f.key, e.target.value)}
            className={cn('h-9 rounded-md border bg-surface px-2 text-base', view.state[f.key] ? 'border-primary text-primary' : 'border-line-strong')}>
            <option value="">{f.label}: todos</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {view.active && <Button size="sm" variant="ghost" onClick={view.reset}><X className="size-4" />Limpiar</Button>}
        <span className="ml-auto flex items-center gap-2">
          {children}
          <SavedViews view={view} />
          {onExport && <Button size="sm" variant="secondary" onClick={onExport} title="Descargar en Excel"><Download className="size-4" />{selected ? `Exportar ${selected}` : 'Exportar'}</Button>}
        </span>
      </div>
      {selected > 0 && (
        <div className="pop flex items-center gap-3 rounded-md border border-primary/30 bg-primary-wash px-3 py-1.5 text-sm" role="status">
          <span className="font-medium text-primary">{selected} {selected === 1 ? 'seleccionada' : 'seleccionadas'}</span>
          {onClear && <button type="button" className="text-ink-soft hover:text-ink hover:underline" onClick={onClear}>Quitar selección</button>}
        </div>
      )}
    </div>
  );
}

function SavedViews({ view }: { view: View }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const save = async () => { if (!name.trim()) return; await view.save(name.trim()); toast(`Vista «${name.trim()}» guardada`); setName(''); setOpen(false); };
  return (
    <div ref={ref} className="relative">
      <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
        <Bookmark className="size-4" /><span className="max-w-32 truncate">{view.current ?? 'Vistas'}</span><ChevronDown className="size-3.5" />
      </Button>
      {open && (
        <div className="pop absolute top-full right-0 z-30 mt-1 w-72 rounded-md border border-line bg-surface p-2 shadow-lg" role="dialog" aria-label="Vistas guardadas">
          {view.views.length ? (
            <ul className="mb-2 flex flex-col">
              {view.views.map((v) => (
                <li key={v.name} className="group flex items-center gap-1">
                  <button type="button" className="flex flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-base hover:bg-paper" onClick={() => { view.apply(v); setOpen(false); }}>
                    <Check className={cn('size-3.5', view.current === v.name ? 'text-primary' : 'invisible')} />{v.name}
                  </button>
                  <button type="button" aria-label={`Borrar la vista ${v.name}`} className="rounded p-1 text-ink-faint opacity-0 group-hover:opacity-100 hover:text-danger focus:opacity-100" onClick={() => void view.remove(v.name)}><Trash2 className="size-3.5" /></button>
                </li>
              ))}
            </ul>
          ) : <p className="mb-2 px-2 py-1 text-sm text-ink-faint">Guarde la búsqueda y los filtros actuales para volver a ellos con un clic.</p>}
          <div className="flex gap-1 border-t border-line pt-2">
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} placeholder="Nombre, p. ej. «Vencidas»" maxLength={40}
              className="h-8 min-w-0 flex-1 rounded border border-line-strong bg-surface px-2 text-sm outline-none focus:border-primary" aria-label="Nombre de la vista" />
            <Button size="sm" onClick={() => void save()} disabled={!name.trim() || !view.active}>Guardar</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Downloads the given rows as a real Excel file (numbers as numbers), using the columns that declare `exportAs`. */
export async function exportToExcel<T extends { id: string }>(title: string, columns: Column<T>[], rows: T[]) {
  const cols = columns.filter((c) => c.exportAs);
  await openFile('/export/xlsx', {
    method: 'POST', download: `${title}.xlsx`,
    json: { title, columns: cols.map((c) => ({ header: c.header, type: c.exportAs!.type ?? 'text' })), rows: rows.map((r) => cols.map((c) => c.exportAs!.value(r))) },
  });
}
