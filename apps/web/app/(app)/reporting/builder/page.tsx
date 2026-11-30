'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, FileDown, Play, Save, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { BarChart } from '@/components/charts';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { ApiError, del, get, openFile, post, put } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';
import { BUCKETS, type ColumnType, type Dataset, type Definition, type Filter, FNS, OPS, PERIODS, type RunResult, type SavedReport, useDatasets } from '@/lib/reporting';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

const empty = (dataset: string): Definition => ({ dataset, columns: [], filters: [], groupBy: [], measures: [], sort: [] });
const fmt = (v: unknown, t: ColumnType) => (v === null || v === undefined || v === '' ? '—' : t === 'money' ? fmtMoney(v as string) : t === 'number' ? fmtQty(v as string)
  : t === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : t === 'boolean' ? (v ? 'Sí' : 'No') : String(v));

function Builder() {
  const { can } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const datasets = useDatasets();
  const reportId = params.get('id');
  const saved = useQuery({ queryKey: ['saved-report', reportId], enabled: !!reportId, queryFn: () => get<SavedReport>(`/reporting/reports/${reportId}`) });
  const [def, setDef] = useState<Definition | null>(null);
  const [meta, setMeta] = useState({ name: '', description: '', shared: false, chart: 'bar' as 'none' | 'bar' | 'line' });
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (def) return;
    if (reportId && saved.data) {
      setDef({ ...empty(saved.data.dataset), ...saved.data.definition });
      setMeta({ name: saved.data.name, description: saved.data.description ?? '', shared: saved.data.shared, chart: saved.data.chart });
    } else if (!reportId && datasets.data?.length) {
      const first = datasets.data.find((d) => d.code === params.get('dataset')) ?? datasets.data[0]!;
      setDef(empty(first.code));
    }
  }, [reportId, saved.data, datasets.data, def, params]);
  const ds: Dataset | undefined = datasets.data?.find((d) => d.code === def?.dataset);
  const run = useMutation({
    mutationFn: (d: Definition) => post<RunResult>('/reporting/run', d),
    onSuccess: (r) => { setResult(r); setError(null); },
    onError: (e) => { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); setResult(null); },
  });
  useEffect(() => { if (def && ds && reportId && !result && !run.isPending) run.mutate(def); }, [def, ds]); // eslint-disable-line react-hooks/exhaustive-deps
  if (datasets.isLoading || (reportId && saved.isLoading)) return <Spinner />;
  if (!datasets.data?.length) return <><PageHeader title="Constructor de reportes" /><EmptyState title="No tiene acceso a ninguna fuente de datos" /></>;
  if (!def || !ds) return <Spinner />;

  const set = (patch: Partial<Definition>) => setDef({ ...def, ...patch });
  const field = (key: string) => ds.fields.find((f) => f.key === key);
  const numeric = ds.fields.filter((f) => f.type === 'number' || f.type === 'money');
  const grouping = def.groupBy.length > 0;
  const outCols = result?.columns ?? [];
  const mine = !saved.data || saved.data.ownerId === undefined || saved.data.mine !== false;
  const save = async () => {
    try {
      const body = { ...meta, description: meta.description || null, definition: def };
      const r = reportId ? await put<SavedReport>(`/reporting/reports/${reportId}`, body) : await post<SavedReport>('/reporting/reports', body);
      await qc.invalidateQueries({ queryKey: ['saved-reports'] }); await qc.invalidateQueries({ queryKey: ['saved-report', r.id] });
      toast('Reporte guardado');
      if (!reportId) router.replace(`/reporting/builder?id=${r.id}`);
    } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error', 'danger'); }
  };
  const chartable = grouping && result && result.rows.length > 1 && result.rows.length <= 60 && outCols.length >= 2 && (outCols[1]!.type === 'money' || outCols[1]!.type === 'number');
  return (
    <>
      <PageHeader title={saved.data?.name ?? 'Nuevo reporte'} description={ds.description ?? ds.label}
        actions={<span className="flex gap-2">
          <Button variant="secondary" onClick={() => void openFile('/reporting/export', { method: 'POST', json: { definition: def, format: 'xlsx', title: meta.name || ds.label }, download: `${(meta.name || ds.label).replace(/[^\wáéíóúñ ]+/gi, '').trim() || 'reporte'}.xlsx` })}><FileDown className="size-4" />Excel</Button>
          <Button variant="secondary" onClick={() => void openFile('/reporting/export', { method: 'POST', json: { definition: def, format: 'pdf', title: meta.name || ds.label } })}><FileDown className="size-4" />PDF</Button>
          {reportId && can('reporting.schedule.write') && <Link href={`/reporting/schedules?report=${reportId}`}><Button variant="secondary"><CalendarClock className="size-4" />Programar envío</Button></Link>}
        </span>} />
      <div className="grid grid-cols-[22rem_1fr] gap-4">
        <aside className="flex flex-col gap-4">
          <Section title="Fuente">
            <Select aria-label="Fuente de datos" value={def.dataset} disabled={!!reportId} onChange={(e) => { setDef(empty(e.target.value)); setResult(null); }}>
              {datasets.data.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
            </Select>
          </Section>
          <Section title="Filtros">
            <div className="flex flex-col gap-2">
              {def.filters.map((f, i) => {
                const fd = field(f.field)!;
                const upd = (p: Partial<Filter>) => set({ filters: def.filters.map((x, j) => (j === i ? { ...x, ...p } : x)) });
                return (
                  <div key={i} className="flex flex-col gap-1 rounded-md bg-paper p-2">
                    <div className="flex gap-1">
                      <Select aria-label="Campo" value={f.field} onChange={(e) => { const nf = field(e.target.value)!; upd({ field: nf.key, op: OPS[nf.type][0]![0], value: nf.type === 'date' ? 'this_month' : '', value2: null }); }}>
                        {ds.fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
                      <button type="button" aria-label="Quitar filtro" className="p-1 text-ink-faint hover:text-ink" onClick={() => set({ filters: def.filters.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                    </div>
                    <div className="flex gap-1">
                      <Select aria-label="Condición" className="w-36" value={f.op} onChange={(e) => upd({ op: e.target.value, value: e.target.value === 'period' ? 'this_month' : '' })}>
                        {OPS[fd.type].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                      {f.op === 'period' ? <Select aria-label="Período" value={String(f.value ?? '')} onChange={(e) => upd({ value: e.target.value })}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                        : !['empty', 'not_empty'].includes(f.op) && <Input aria-label="Valor" type={fd.type === 'date' ? 'date' : 'text'} className={fd.type !== 'text' ? 'num' : ''}
                          placeholder={f.op === 'in' ? 'valor1, valor2' : ''} value={String(f.value ?? '')} onChange={(e) => upd({ value: e.target.value })} />}
                    </div>
                    {f.op === 'between' && <Input aria-label="Hasta" type={fd.type === 'date' ? 'date' : 'text'} value={f.value2 ?? ''} onChange={(e) => upd({ value2: e.target.value })} />}
                  </div>
                );
              })}
              <Button size="sm" variant="ghost" className="self-start" onClick={() => { const f0 = field(ds.dateField ?? '') ?? ds.fields[0]!;
                set({ filters: [...def.filters, { field: f0.key, op: OPS[f0.type][0]![0], value: f0.type === 'date' ? 'this_month' : '' }] }); }}>Agregar filtro</Button>
            </div>
          </Section>
          <Section title="Agrupar">
            <div className="flex flex-col gap-2">
              {def.groupBy.map((g, i) => (
                <div key={i} className="flex gap-1">
                  <Select aria-label="Agrupar por" value={g.field} onChange={(e) => set({ groupBy: def.groupBy.map((x, j) => (j === i ? { field: e.target.value } : x)) })}>
                    {ds.fields.filter((f) => f.type !== 'money' && f.type !== 'number').map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
                  {field(g.field)?.type === 'date' && <Select aria-label="Intervalo" className="w-36" value={g.bucket ?? ''} onChange={(e) => set({ groupBy: def.groupBy.map((x, j) => (j === i ? { ...x, bucket: e.target.value || undefined } : x)) })}>
                    {BUCKETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}
                  <button type="button" aria-label="Quitar" className="p-1 text-ink-faint hover:text-ink" onClick={() => set({ groupBy: def.groupBy.filter((_, j) => j !== i), sort: [] })}><X className="size-4" /></button>
                </div>
              ))}
              {def.groupBy.length < 2 && <Button size="sm" variant="ghost" className="self-start" onClick={() => {
                const first = ds.fields.find((f) => f.type === 'text') ?? ds.fields[0]!;
                set({ groupBy: [...def.groupBy, { field: first.key }], measures: def.measures.length ? def.measures : numeric.filter((f) => f.aggregate === 'sum').slice(0, 2).map((f) => ({ field: f.key, fn: 'sum' })), sort: [] });
              }}>{grouping ? 'Agregar otro nivel' : 'Agrupar y totalizar'}</Button>}
            </div>
          </Section>
          {grouping ? (
            <Section title="Totales">
              <div className="flex flex-col gap-1.5">
                <Checkbox label="Cantidad de registros" checked={def.measures.some((m) => m.fn === 'count')} onChange={(v) => set({ measures: v ? [...def.measures, { field: '*', fn: 'count' }] : def.measures.filter((m) => m.fn !== 'count') })} />
                {numeric.map((f) => {
                  const m = def.measures.find((x) => x.field === f.key);
                  return (
                    <div key={f.key} className="flex items-center gap-2">
                      <Checkbox label={f.label} checked={!!m} onChange={(v) => set({ measures: v ? [...def.measures, { field: f.key, fn: f.aggregate ?? 'sum' }] : def.measures.filter((x) => x.field !== f.key), sort: [] })} />
                      {m && <Select aria-label={`Total de ${f.label}`} className="ml-auto h-8 w-28" value={m.fn} onChange={(e) => set({ measures: def.measures.map((x) => (x.field === f.key ? { ...x, fn: e.target.value } : x)) })}>
                        {FNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}
                    </div>
                  );
                })}
              </div>
            </Section>
          ) : (
            <Section title="Columnas">
              <p className="mb-1 text-sm text-ink-soft">Sin selección se muestran todas.</p>
              <div className="flex flex-col gap-1">
                {ds.fields.map((f) => <Checkbox key={f.key} label={f.label} checked={def.columns.includes(f.key)}
                  onChange={(v) => set({ columns: v ? ds.fields.filter((x) => x.key === f.key || def.columns.includes(x.key)).map((x) => x.key) : def.columns.filter((c) => c !== f.key), sort: [] })} />)}
              </div>
            </Section>
          )}
          <Section title="Orden">
            <div className="flex gap-1">
              <Select aria-label="Ordenar por" value={def.sort?.[0]?.key ?? ''} onChange={(e) => set({ sort: e.target.value ? [{ key: e.target.value, dir: def.sort?.[0]?.dir ?? 'desc' }] : [] })}>
                <option value="">Predeterminado</option>{outCols.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
              <Select aria-label="Dirección" className="w-36" value={def.sort?.[0]?.dir ?? 'desc'} disabled={!def.sort?.length} onChange={(e) => set({ sort: [{ key: def.sort![0]!.key, dir: e.target.value as 'asc' }] })}>
                <option value="desc">Mayor a menor</option><option value="asc">Menor a mayor</option></Select>
            </div>
            {!outCols.length && <p className="mt-1 text-sm text-ink-faint">Ejecute el reporte para elegir la columna.</p>}
          </Section>
          <Button onClick={() => run.mutate(def)} disabled={run.isPending}><Play className="size-4" />{run.isPending ? 'Ejecutando…' : 'Ejecutar'}</Button>
          {(mine || can('reporting.report.manage')) && can('reporting.report.write') && (
            <Section title="Guardar">
              <div className="flex flex-col gap-2">
                <Field label="Nombre">{(p) => <Input {...p} value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />}</Field>
                <Field label="Descripción">{(p) => <Input {...p} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />}</Field>
                {can('reporting.report.share') && <Checkbox label="Compartir con la empresa" checked={meta.shared} onChange={(v) => setMeta({ ...meta, shared: v })} />}
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={meta.name.trim().length < 2} onClick={save}><Save className="size-4" />Guardar</Button>
                  {reportId && <Button variant="ghost" onClick={async () => {
                    if (!confirm('¿Eliminar este reporte guardado?')) return;
                    try { await del(`/reporting/reports/${reportId}`); await qc.invalidateQueries({ queryKey: ['saved-reports'] }); router.push('/reporting'); } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error', 'danger'); }
                  }}>Eliminar</Button>}
                </div>
              </div>
            </Section>
          )}
        </aside>
        <div className="min-w-0">
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          {!result ? <EmptyState title="Configure el reporte y presione Ejecutar" /> : (
            <div className="flex flex-col gap-4">
              {chartable && <Section title={`${outCols[1]!.label} por ${outCols[0]!.label.toLowerCase()}`}>
                <BarChart title={`${outCols[1]!.label} por ${outCols[0]!.label}`} format={outCols[1]!.type === 'money' ? 'money' : 'number'}
                  points={result.rows.map((r) => ({ label: String(r[outCols[0]!.key] ?? '—'), value: Number(r[outCols[1]!.key] ?? 0) }))} />
              </Section>}
              <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                <table className="w-full border-collapse text-base">
                  <thead className="sticky top-0 bg-paper"><tr>{outCols.map((c) => <th key={c.key} className={cn('border-b border-line px-3 py-2 text-left text-sm font-medium text-ink-soft', (c.type === 'money' || c.type === 'number') && 'text-right')}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {result.rows.map((r, i) => <tr key={i} className="border-b border-line last:border-0">{outCols.map((c) => <td key={c.key} className={cn('px-3 py-1.5', (c.type === 'money' || c.type === 'number') && 'num text-right')}>{c.key.startsWith('avg_') ? fmtCost(r[c.key] as string) : fmt(r[c.key], c.type)}</td>)}</tr>)}
                    {result.totals && <tr className="bg-paper font-semibold">{outCols.map((c, i) => <td key={c.key} className={cn('px-3 py-2', (c.type === 'money' || c.type === 'number') && 'num text-right')}>{i === 0 ? 'Total' : result.totals![c.key] !== undefined ? fmt(result.totals![c.key], c.key === 'count' ? 'number' : c.type) : ''}</td>)}</tr>}
                  </tbody>
                </table>
              </div>
              <p className="text-sm text-ink-soft">{result.rows.length} fila(s){result.truncated && ' · se muestran las primeras; exporte a Excel para obtener todas'}</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
export default function Page() { return <Suspense><Builder /></Suspense>; }
