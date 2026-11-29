'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { AccountSelect } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { type Entry, ENTRY_KIND, SOURCE_LABEL, SOURCE_LINK, useAccounts, useCostCenters } from '@/lib/accounting';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string | null; entryDate: string; kind: string; status: string; description: string; totalDebit: string; sourceEntity: string | null; sourceNumber: string | null; reversedBy: string | null }
const monthStart = () => `${today().slice(0, 8)}01`;

function EntriesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const [f, setF] = useState({ from: params.get('id') ? '' : monthStart(), to: '', kind: '', search: '' });
  const q = useQuery({ queryKey: ['entries', f], queryFn: () => get<Row[]>('/accounting/entries', { from: f.from || undefined, to: f.to || undefined, kind: f.kind || undefined, search: f.search || undefined }) });
  return (
    <>
      <PageHeader title="Asientos contables" description="Los automáticos nacen de facturas, cobros, pagos, inventario y bancos según la matriz contable; los manuales se registran aquí. Un asiento contabilizado no se edita: se revierte."
        actions={can('accounting.entry.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Asiento manual</Button>} />
      <div className="mb-3 grid max-w-4xl grid-cols-4 gap-3">
        <Field label="Desde">{(p) => <Input {...p} type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />}</Field>
        <Field label="Hasta">{(p) => <Input {...p} type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />}</Field>
        <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="">Todos</option>{Object.entries(ENTRY_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        <Field label="Buscar">{(p) => <Input {...p} placeholder="Número, concepto o documento" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} />}</Field>
      </div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin asientos en el período" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'Borrador'}</span>, className: 'w-36' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.entryDate)}</span>, className: 'w-28' },
          { key: 'c', header: 'Concepto', cell: (r) => <span className="line-clamp-1">{r.description}</span> },
          { key: 's', header: 'Origen', cell: (r) => (r.sourceEntity ? `${SOURCE_LABEL[r.sourceEntity] ?? r.sourceEntity} ${r.sourceNumber ?? ''}` : '—') },
          { key: 't', header: 'Total', cell: (r) => fmtMoney(r.totalDebit), align: 'right' },
          { key: 'k', header: '', cell: (r) => <span className="flex gap-1">{r.kind !== 'auto' && <Badge>{ENTRY_KIND[r.kind]}</Badge>}{r.status === 'draft' && <Badge tone="warn">Borrador</Badge>}{r.reversedBy && <Badge tone="danger">Revertido</Badge>}</span>, className: 'w-44' },
        ]} />
      )}
      {sel === 'new' && <EntryEditor onClose={() => setSel(null)} onSaved={setSel} />}
      {sel && sel !== 'new' && <EntrySheet id={sel} onClose={() => setSel(null)} onOpen={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><EntriesPage /></Suspense>; }

function EntrySheet({ id, onClose, onOpen }: { id: string; onClose(): void; onOpen(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['entry', id], queryFn: () => get<Entry>(`/accounting/entries/${id}`) });
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e = q.data;
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['entries'] }); await q.refetch(); toast(msg); } catch (err) { setError(err instanceof ApiError ? errorText(err) : 'Error inesperado'); }
  };
  if (edit && e) return <EntryEditor entry={e} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); void q.refetch(); }} />;
  const footer = !e ? undefined : e.status === 'draft' ? <>
    {can('accounting.entry.write') && <Button variant="ghost" className="mr-auto" onClick={() => run(() => post(`/accounting/entries/${id}/discard`), 'Borrador descartado')}>Descartar</Button>}
    {can('accounting.entry.write') && <Button variant="secondary" onClick={() => setEdit(true)}>Editar</Button>}
    {can('accounting.entry.post') && <Button onClick={() => run(() => post(`/accounting/entries/${id}/post`), 'Asiento contabilizado')}>Contabilizar</Button>}
  </> : e.status === 'posted' && !e.reversedBy && e.kind !== 'closing' && can('accounting.entry.post')
    ? <VoidButton label="Revertir" onVoid={(reason) => run(async () => { const r = await post<Entry>(`/accounting/entries/${id}/reverse`, { reason }); onOpen(r.id); }, 'Asiento revertido')} /> : undefined;
  return (
    <Sheet open onClose={onClose} wide title={e ? `Asiento ${e.number ?? '(borrador)'}` : 'Asiento'} description={e ? `${formatDate(e.entryDate)} · ${ENTRY_KIND[e.kind]}` : undefined} footer={footer}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!e ? <Spinner /> : (
        <>
          <p className="mb-2 text-base font-medium">{e.description}</p>
          <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-ink-soft">
            {e.sourceEntity && e.sourceId && <span>Origen: {SOURCE_LINK[e.sourceEntity] ? <Link className="underline" href={SOURCE_LINK[e.sourceEntity]!(e.sourceId)}>{SOURCE_LABEL[e.sourceEntity] ?? e.sourceEntity} {e.sourceNumber}</Link> : `${e.sourceEntity} ${e.sourceNumber ?? ''}`}</span>}
            {e.reversalOf && <button type="button" className="underline" onClick={() => onOpen(e.reversalOf!)}>Revierte a otro asiento</button>}
            {e.reversedBy && <button type="button" className="underline" onClick={() => onOpen(e.reversedBy!)}>Ver asiento de reverso</button>}
            {e.reference && <span>Referencia: {e.reference}</span>}
          </div>
          <DataTable rows={e.lines} columns={[
            { key: 'a', header: 'Cuenta', cell: (l) => <><span className="num text-sm text-ink-soft">{l.accountCode}</span> {l.accountName}</> },
            { key: 'd', header: 'Detalle', cell: (l) => <span className="text-sm">{[l.description, l.partyName, l.costCenterCode].filter(Boolean).join(' · ')}</span> },
            { key: 'db', header: 'Debe', cell: (l) => (Number(l.debit) ? fmtMoney(l.debit) : ''), align: 'right', className: 'w-32' },
            { key: 'cr', header: 'Haber', cell: (l) => (Number(l.credit) ? fmtMoney(l.credit) : ''), align: 'right', className: 'w-32' },
          ]} />
          <p className="num mt-2 text-right font-semibold">{fmtMoney(e.lines.reduce((a, l) => a + Number(l.debit), 0))} · {fmtMoney(e.lines.reduce((a, l) => a + Number(l.credit), 0))}</p>
        </>
      )}
    </Sheet>
  );
}

interface EditLine { accountId: string; debit: string; credit: string; description: string; costCenterId: string }
const emptyLine = (): EditLine => ({ accountId: '', debit: '', credit: '', description: '', costCenterId: '' });

function EntryEditor({ entry, onClose, onSaved }: { entry?: Entry; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useAccounts();
  const ccs = useCostCenters();
  const [h, setH] = useState({ entryDate: entry?.entryDate ?? today(), description: entry?.description ?? '', reference: entry?.reference ?? '' });
  const [lines, setLines] = useState<EditLine[]>(entry
    ? entry.lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) ? String(Number(l.debit)) : '', credit: Number(l.credit) ? String(Number(l.credit)) : '', description: l.description ?? '', costCenterId: '' }))
    : [emptyLine(), emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<EditLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const d = lines.reduce((a, l) => a + Number(l.debit || 0), 0);
  const c = lines.reduce((a, l) => a + Number(l.credit || 0), 0);
  const diff = Math.round((d - c) * 100) / 100;
  const save = async (andPost: boolean) => {
    setError(null);
    try {
      const body = { ...h, reference: h.reference || null, post: andPost, lines: lines.filter((l) => l.accountId).map((l) => ({ accountId: l.accountId, debit: l.debit || null, credit: l.credit || null,
        description: l.description || null, costCenterId: l.costCenterId || null })) };
      const r = entry ? await put<Entry>(`/accounting/entries/${entry.id}`, body) : await post<Entry>('/accounting/entries', body);
      await qc.invalidateQueries({ queryKey: ['entries'] });
      toast(andPost ? `Asiento ${r.number} contabilizado` : 'Borrador guardado');
      onSaved(r.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={entry ? 'Editar asiento en borrador' : 'Asiento manual'}
      footer={<><Button variant="secondary" onClick={() => save(false)}>Guardar borrador</Button>{can('accounting.entry.post') && <Button onClick={() => save(true)} disabled={diff !== 0 || d === 0}>Contabilizar</Button>}</>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-4 grid grid-cols-4 gap-3">
        <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.entryDate} onChange={(e) => setH({ ...h, entryDate: e.target.value })} />}</Field>
        <Field label="Concepto" className="col-span-2">{(p) => <Input {...p} value={h.description} onChange={(e) => setH({ ...h, description: e.target.value })} />}</Field>
        <Field label="Referencia">{(p) => <Input {...p} value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
      </div>
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-[1fr_12rem_8rem_8rem_10rem_auto] gap-2 text-sm font-medium text-ink-soft"><span>Cuenta</span><span>Detalle</span><span className="text-right">Debe</span><span className="text-right">Haber</span><span>Centro de costo</span><span /></div>
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_12rem_8rem_8rem_10rem_auto] gap-2">
            <AccountSelect value={l.accountId} onChange={(v) => set(i, { accountId: v })} accounts={accounts.data} />
            <Input aria-label="Detalle de la línea" value={l.description} onChange={(e) => set(i, { description: e.target.value })} />
            <Input aria-label="Debe" className="num text-right" value={l.debit} onChange={(e) => set(i, { debit: e.target.value.replace(',', '.'), credit: e.target.value ? '' : l.credit })} />
            <Input aria-label="Haber" className="num text-right" value={l.credit} onChange={(e) => set(i, { credit: e.target.value.replace(',', '.'), debit: e.target.value ? '' : l.debit })} />
            <Select aria-label="Centro de costo" value={l.costCenterId} onChange={(e) => set(i, { costCenterId: e.target.value })}><option value="">—</option>{ccs.data?.map((cc) => <option key={cc.id} value={cc.id}>{cc.code}</option>)}</Select>
            <button type="button" aria-label="Quitar línea" className="p-2 text-ink-faint hover:text-ink" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X className="size-4" /></button>
          </div>
        ))}
        <div className="flex items-start justify-between">
          <Button size="sm" variant="ghost" onClick={() => setLines([...lines, emptyLine()])}><Plus className="size-3.5" />Agregar línea</Button>
          <dl className="num grid grid-cols-[auto_8rem] gap-x-4 text-right">
            <dt className="text-ink-soft">Debe</dt><dd>{fmtMoney(d)}</dd><dt className="text-ink-soft">Haber</dt><dd>{fmtMoney(c)}</dd>
            <dt className="font-semibold">Diferencia</dt><dd className={diff === 0 ? 'font-semibold text-ok' : 'font-semibold text-danger'}>{fmtMoney(diff)}</dd>
          </dl>
        </div>
      </div>
    </Sheet>
  );
}
