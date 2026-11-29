'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { emptyStockLine, type StockLine, StockLinesEditor, toApiLine } from '@/components/stock-lines';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtCost, fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Adj { id: string; number: string | null; docDate: string; warehouseId: string; reason: string; notes: string | null; status: string; voidReason: string | null;
  lines: Array<{ id: string; productId: string; productCode: string; productName: string; uomId: string; qty: string; unitCost: string | null; lotCode: string | null; lotExpiry: string | null; serials: string[] | null }> }
const REASONS = ['opening', 'adjustment', 'damage', 'expiry', 'other'];

function AdjustmentsPage() {
  const t = useTranslations('adjReason');
  const { can } = useSession();
  const params = useSearchParams();
  const warehouses = useWarehouses();
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const q = useQuery({ queryKey: ['adjustments'], queryFn: () => get<Adj[]>('/inventory/adjustments') });
  return (
    <>
      <PageHeader title="Ajustes de inventario" description="Entradas y salidas que no vienen de compras ni ventas: saldos iniciales, mermas, daños o correcciones. Al contabilizar se registran en el kardex."
        actions={can('inventory.adjustment.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nuevo ajuste</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin ajustes">Empiece con un ajuste de “Saldo inicial” para cargar sus existencias.</EmptyState>} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'Borrador'}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span>, className: 'w-28' },
          { key: 'r', header: 'Motivo', cell: (r) => t.has(r.reason) ? t(r.reason) : r.reason },
          { key: 'w', header: 'Bodega', cell: (r) => warehouses.data?.find((w) => w.id === r.warehouseId)?.name },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-36' },
        ]} />
      )}
      {sel && <AdjustmentSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><AdjustmentsPage /></Suspense>; }

function AdjustmentSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const t = useTranslations('adjReason');
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const warehouses = useWarehouses();
  const doc = useQuery({ queryKey: ['adjustment', id], queryFn: () => get<Adj>(`/inventory/adjustments/${id}`), enabled: !!id });
  const [h, setH] = useState({ docDate: today(), warehouseId: '', reason: 'adjustment', notes: '' });
  const [lines, setLines] = useState<StockLine[]>([emptyStockLine()]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (doc.data && loaded !== doc.data.id + doc.data.status) {
    const d = doc.data;
    setH({ docDate: d.docDate, warehouseId: d.warehouseId, reason: d.reason, notes: d.notes ?? '' });
    setLines(d.lines.map((l) => ({ ...emptyStockLine(), productId: l.productId, label: `${l.productCode} · ${l.productName}`, uomId: l.uomId, uoms: [{ uomId: l.uomId, code: '' }],
      tracking: l.lotCode ? 'lot' : l.serials ? 'serial' : 'none', qty: String(Number(l.qty)), unitCost: l.unitCost ? String(Number(l.unitCost)) : '', lotCode: l.lotCode ?? '', lotExpiry: l.lotExpiry ?? '', serials: l.serials?.join(', ') ?? '' })));
    setLoaded(d.id + d.status);
  }
  if (!h.warehouseId && warehouses.data?.length) setH({ ...h, warehouseId: warehouses.data[0]!.id });
  const draft = !doc.data || doc.data.status === 'draft';
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['adjustments'] }); await qc.invalidateQueries({ queryKey: ['adjustment', id] }); };
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const save = (andPost: boolean) => run(async () => {
    const body = { ...h, notes: h.notes || null, lines: lines.filter((l) => l.productId).map((l) => toApiLine(l, true)) };
    const r = id ? await put<Adj>(`/inventory/adjustments/${id}`, body) : await post<Adj>('/inventory/adjustments', body);
    if (andPost) await post(`/inventory/adjustments/${r.id}/post`);
    await refresh();
    toast(andPost ? 'Ajuste contabilizado' : 'Borrador guardado');
    if (!id) onSaved(r.id);
  });
  if (id && !doc.data) return <Sheet open onClose={onClose} title="Ajuste"><Spinner /></Sheet>;
  return (
    <Sheet open onClose={onClose} wide title={doc.data?.number ? `Ajuste ${doc.data.number}` : 'Nuevo ajuste'} description={doc.data?.voidReason ? `Anulado: ${doc.data.voidReason}` : undefined}
      footer={draft ? <>
        <Button variant="secondary" onClick={() => save(false)}>Guardar borrador</Button>
        {can('inventory.adjustment.post') && <Button onClick={() => save(true)}>Contabilizar</Button>}
      </> : doc.data?.status === 'posted' && can('inventory.adjustment.post') ? <VoidButton onVoid={(reason) => run(async () => { await post(`/inventory/adjustments/${id}/void`, { reason }); await refresh(); toast('Ajuste anulado'); })} /> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {doc.data && <div className="mb-3"><DocStatus status={doc.data.status} /></div>}
      <fieldset disabled={!draft} className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
          <Field label="Bodega">{(p) => <Select {...p} value={h.warehouseId} onChange={(e) => setH({ ...h, warehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select>}</Field>
          <Field label="Motivo">{(p) => <Select {...p} value={h.reason} onChange={(e) => setH({ ...h, reason: e.target.value })}>{REASONS.map((r) => <option key={r} value={r}>{t(r)}</option>)}</Select>}</Field>
          <Field label="Observación">{(p) => <Input {...p} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} />}</Field>
        </div>
        {draft ? <StockLinesEditor lines={lines} onChange={setLines} withCost signed /> : (
          <DataTable rows={doc.data!.lines} columns={[
            { key: 'p', header: 'Producto', cell: (l) => <><span className="num text-ink-soft">{l.productCode}</span> {l.productName}</> },
            { key: 'q', header: 'Cantidad', cell: (l) => fmtQty(l.qty), align: 'right' },
            { key: 'c', header: 'Costo unit.', cell: (l) => fmtCost(l.unitCost), align: 'right' },
            { key: 'l', header: 'Lote / series', cell: (l) => l.lotCode ?? l.serials?.join(', ') ?? '—' },
          ]} />
        )}
        {draft && <p className="text-sm text-ink-faint">Cantidades positivas son entradas (indique su costo); negativas son salidas al costo promedio vigente. En productos por lote, una salida sin lote toma primero el que vence antes.</p>}
      </fieldset>
    </Sheet>
  );
}
