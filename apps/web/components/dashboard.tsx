'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { BarChart, formatValue, Kpi } from '@/components/charts';
import { Spinner } from '@/components/ui/misc';
import { get } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { cn } from '@/lib/utils';

type ColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';
type WidgetData =
  | { kind: 'kpi'; value: number | null; format: 'money' | 'number' | 'pct'; previous?: number | null; caption?: string; link?: string }
  | { kind: 'series'; format: 'money' | 'number'; points: Array<{ label: string; value: number }>; link?: string }
  | { kind: 'table'; columns: Array<{ key: string; label: string; type: ColumnType }>; rows: Array<Record<string, unknown>>; link?: string }
  | { kind: 'list'; items: Array<{ label: string; value?: string; tone?: 'neutral' | 'ok' | 'warn' | 'danger'; link?: string }>; empty?: string; link?: string };
interface Widget { code: string; module: string; label: string; size: 'sm' | 'md' | 'lg'; data: WidgetData | null; error: string | null }

const cell = (v: unknown, t: ColumnType) => (t === 'money' ? fmtMoney(v as string) : t === 'number' ? fmtQty(v as string) : String(v ?? '—'));
const TONE = { neutral: 'bg-ink/30', ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger' } as const;
const TONE_WORD = { neutral: '', ok: 'Bien', warn: 'Atención', danger: 'Urgente' } as const;

function Body({ w }: { w: Widget }) {
  const d = w.data;
  if (w.error || !d) return <p className="text-sm text-danger">{w.error ?? 'Sin datos'}</p>;
  if (d.kind === 'kpi') return <Kpi value={d.value} previous={d.previous} format={d.format} caption={d.caption} />;
  if (d.kind === 'series') return <BarChart points={d.points} format={d.format} title={w.label} width={w.size === 'lg' ? 1100 : 560} height={w.size === 'lg' ? 220 : 180} />;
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

/** Home dashboard: the indicators of the enabled modules the user may see, each with its own error state. */
export function Dashboard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => get<Widget[]>('/dashboard'), staleTime: 60_000 });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <p className="text-ink-soft">No hay indicadores para sus permisos y módulos activos.</p>;
  return (
    <>
      <div className="mb-2 flex justify-end">
        <button type="button" className="inline-flex items-center gap-1 text-sm text-ink-soft hover:text-ink" onClick={() => void qc.invalidateQueries({ queryKey: ['dashboard'] })}>
          <RefreshCw className={cn('size-3.5', q.isFetching && 'animate-spin')} />Actualizar
        </button>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {q.data.map((w) => (
          <section key={w.code} className={cn('flex flex-col gap-3 rounded-lg border border-line bg-surface p-4', w.size === 'md' && 'xl:col-span-2', w.size === 'lg' && 'md:col-span-2 xl:col-span-4')}>
            <header className="flex items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">{w.label}</h2>
              {w.data?.link && <Link href={w.data.link} className="text-sm text-primary hover:underline">Ver</Link>}
            </header>
            <Body w={w} />
          </section>
        ))}
      </div>
    </>
  );
}
export { formatValue };
