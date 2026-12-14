'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiBinary, get, openFile } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDateTime } from '@/lib/utils';

interface Importer { code: string; label: string; description?: string; module: string; contextual?: boolean; columns: Array<{ key: string; header: string; required?: boolean }>;
  params?: Array<{ key: string; label: string; type: string; required?: boolean }> }
interface Result { jobId: string | null; mode: 'preview' | 'run'; status: 'ok' | 'failed'; totalRows: number; units: number; imported: number;
  errors: Array<{ line: number; column: string | null; message: string }> }
interface Job { id: string; importer: string; filename: string | null; status: 'imported' | 'failed'; totalRows: number; imported: number; errorCount: number; createdAt: string }

export default function Page() { return <Suspense><ImportPage /></Suspense>; }

/** ?importer=code&<param>=value&ref=label opens a contextual importer (e.g. from a physical count) with its parameter filled in. */
function ImportPage() {
  const url = useSearchParams();
  const fromUrl = url.get('importer');
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useQuery({ queryKey: ['importers'], queryFn: () => get<Importer[]>('/imports') });
  const jobs = useQuery({ queryKey: ['import-jobs'], queryFn: () => get<Job[]>('/imports/jobs') });
  const [sel, setSel] = useState<string | null>(fromUrl);
  const [file, setFile] = useState<File | null>(null);
  const [params, setParams] = useState<Record<string, string>>(() => Object.fromEntries([...url.entries()].filter(([k]) => !['importer', 'ref'].includes(k))));
  const locked = fromUrl ? new Set([...url.keys()]) : new Set<string>();
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const imp = list.data?.find((i) => i.code === sel);
  const send = async (mode: 'preview' | 'run') => {
    if (!imp || !file) return;
    setBusy(true); setError(null);
    try {
      const qs = new URLSearchParams({ ...params, filename: file.name }).toString();
      const res = await apiBinary(`/imports/${imp.code}/${mode}?${qs}`, { method: 'POST', body: await file.arrayBuffer() as unknown as BodyInit, contentType: 'application/octet-stream' });
      const r = await res.json() as Result;
      setResult(r);
      if (mode === 'run') {
        await qc.invalidateQueries({ queryKey: ['import-jobs'] });
        toast(r.status === 'ok' ? `Importación completa: ${r.imported} registro(s)` : 'No se importó nada: corrija los errores', r.status === 'ok' ? 'ok' : 'danger');
      }
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); setResult(null); }
    finally { setBusy(false); }
  };
  const pick = (code: string) => { setSel(code); setFile(null); setResult(null); setError(null); setParams(code === fromUrl ? Object.fromEntries([...url.entries()].filter(([k]) => !['importer', 'ref'].includes(k))) : {}); };
  const visible = list.data?.filter((i) => !i.contextual || i.code === fromUrl) ?? [];
  const label = (code: string) => list.data?.find((i) => i.code === code)?.label ?? code;
  return (
    <>
      <PageHeader title="Importar datos desde Excel" description="Descargue la plantilla, complétela y súbala. La vista previa valida todo con las mismas reglas de las pantallas; la importación es completa o no se hace." />
      {list.isLoading ? <Spinner /> : !visible.length ? <EmptyState title="No tiene permisos para importar datos" /> : (
        <div className="grid grid-cols-[20rem_1fr] gap-4">
          <ul className="flex flex-col gap-1">
            {visible.map((i) => (
              <li key={i.code}><button type="button" onClick={() => pick(i.code)} className={cn('w-full rounded-md border px-3 py-2 text-left', sel === i.code ? 'border-primary bg-primary-wash' : 'border-line bg-surface hover:bg-paper')}>
                <span className="flex items-center gap-2 font-medium"><FileSpreadsheet className="size-4 text-ink-faint" />{i.label}</span>
                {i.description && <span className="mt-0.5 block text-sm text-ink-soft">{i.description}</span>}
              </button></li>
            ))}
          </ul>
          <div className="min-w-0">
            {!imp ? <EmptyState title="Elija qué desea importar" /> : (
              <div className="flex flex-col gap-4">
                <Section title={imp.label}>
                  <ol className="flex flex-col gap-3">
                    <li><span className="font-medium">1. Plantilla.</span> <Button size="sm" variant="secondary" onClick={() => void openFile(`/imports/${imp.code}/template`, { download: `plantilla-${imp.code}.xlsx` })}><Download className="size-3.5" />Descargar plantilla</Button>
                      <span className="ml-2 text-sm text-ink-soft">Columnas obligatorias: {imp.columns.filter((c) => c.required).map((c) => c.header).join(', ')}.</span></li>
                    {imp.params?.map((p) => locked.has(p.key)
                      ? <li key={p.key}><span className="font-medium">{p.label.charAt(0).toUpperCase() + p.label.slice(1)}:</span> {url.get('ref') ?? params[p.key]}</li>
                      : <li key={p.key}><Field label={p.label.charAt(0).toUpperCase() + p.label.slice(1)}>{(fp) => <Input {...fp} className="w-48" type={p.type === 'date' ? 'date' : 'text'} value={params[p.key] ?? ''} onChange={(e) => { setParams({ ...params, [p.key]: e.target.value }); setResult(null); }} />}</Field></li>)}
                    <li className="flex items-center gap-2"><span className="font-medium">2. Archivo.</span>
                      <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
                      <Button size="sm" variant="secondary" onClick={() => input.current?.click()}><Upload className="size-3.5" />{file ? 'Cambiar archivo' : 'Elegir archivo .xlsx'}</Button>
                      {file && <span className="text-sm text-ink-soft">{file.name}</span>}</li>
                    <li className="flex gap-2"><span className="font-medium">3.</span>
                      <Button disabled={!file || busy} onClick={() => void send('preview')}>{busy ? 'Validando…' : 'Validar (vista previa)'}</Button>
                      <Button variant="secondary" disabled={!file || busy || result?.mode !== 'preview' || result.status !== 'ok'} onClick={() => void send('run')}>Importar</Button></li>
                  </ol>
                </Section>
                {error && <Alert>{error}</Alert>}
                {result && (
                  <Section title={result.mode === 'preview' ? 'Vista previa' : 'Resultado'}>
                    {result.status === 'ok'
                      ? <Alert tone="ok">{result.mode === 'preview' ? `Todo correcto: ${result.totalRows} fila(s) listas para importar.` : `Se importaron ${result.imported} registro(s) de ${result.totalRows} fila(s).`}</Alert>
                      : <Alert>{`${result.errors.length} error(es) en ${result.totalRows} fila(s). ${result.mode === 'run' ? 'No se importó nada.' : 'Corrija el archivo y vuelva a validar.'}`}</Alert>}
                    {result.errors.length > 0 && <div className="mt-3"><DataTable rows={result.errors.map((e, i) => ({ ...e, id: String(i) }))} columns={[
                      { key: 'l', header: 'Fila', cell: (e) => <span className="num">{e.line}</span>, className: 'w-16' }, { key: 'c', header: 'Columna', cell: (e) => e.column ?? '—', className: 'w-56' },
                      { key: 'm', header: 'Error', cell: (e) => e.message },
                    ]} /></div>}
                    {result.jobId && result.errors.length > 0 && <Button className="mt-2" size="sm" variant="ghost" onClick={() => void openFile(`/imports/jobs/${result.jobId}/errors`, { download: 'errores.xlsx' })}><Download className="size-3.5" />Descargar errores en Excel</Button>}
                  </Section>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="mt-6"><Section title="Historial">
        <DataTable rows={jobs.data ?? []} empty={<EmptyState title="Sin importaciones" />} columns={[
          { key: 'd', header: 'Fecha', cell: (j) => formatDateTime(j.createdAt), className: 'w-44' }, { key: 'i', header: 'Datos', cell: (j) => label(j.importer) },
          { key: 'f', header: 'Archivo', cell: (j) => j.filename ?? '—' }, { key: 'n', header: 'Filas', cell: (j) => j.totalRows, align: 'right' },
          { key: 's', header: 'Resultado', cell: (j) => (j.status === 'imported' ? <Badge tone="ok">{`Importado (${j.imported})`}</Badge>
            : <span className="flex items-center gap-2"><Badge tone="danger">{`${j.errorCount} error(es)`}</Badge><button type="button" className="text-sm text-primary hover:underline" onClick={() => void openFile(`/imports/jobs/${j.id}/errors`, { download: 'errores.xlsx' })}>Ver errores</button></span>) },
        ]} />
      </Section></div>
    </>
  );
}
