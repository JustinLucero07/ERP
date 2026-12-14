'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DocStatus } from '@/components/doc-status';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface Count { id: string; number: string | null; docDate: string; warehouseId: string; status: string; adjustmentId: string | null;
  lines: Array<{ id: string; productCode: string; productName: string; lotCode: string | null; expectedQty: string; countedQty: string | null }> }

export default function CountsPage() {
  const { can } = useSession();
  const warehouses = useWarehouses();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['counts'], queryFn: () => get<Count[]>('/inventory/counts') });
  const [sel, setSel] = useState<string | null>(null);
  const [newWh, setNewWh] = useState('');
  const router = useRouter();
  const doc = useQuery({ queryKey: ['count', sel], queryFn: () => get<Count>(`/inventory/counts/${sel}`), enabled: !!sel });
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: ['counts'] }); await qc.invalidateQueries({ queryKey: ['count', sel] }); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const lines = doc.data?.lines ?? [];
  const value = (l: Count['lines'][number]) => counted[l.id] ?? (l.countedQty !== null ? String(Number(l.countedQty)) : '');
  const saveCounts = () => run(() => put(`/inventory/counts/${sel}/lines`, { lines: lines.map((l) => ({ lineId: l.id, countedQty: value(l) === '' ? null : value(l) })) }));
  return (
    <>
      <PageHeader title="Tomas físicas" description="Cuente la mercadería real de una bodega. Al contabilizar, las diferencias se registran como un ajuste al costo promedio."
        actions={can('inventory.count.write') && (
          <div className="flex gap-2">
            <Select aria-label="Bodega" value={newWh} onChange={(e) => setNewWh(e.target.value)}><option value="">Bodega…</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
            <Button disabled={!newWh} onClick={() => run(async () => { const c = await post<Count>('/inventory/counts', { docDate: today(), warehouseId: newWh }); setSel(c.id); setCounted({}); })}><Plus className="size-4" />Iniciar toma</Button>
          </div>
        )} />
      {error && !sel && <div className="mb-3"><Alert>{error}</Alert></div>}
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => { setSel(r.id); setCounted({}); }} empty={<EmptyState title="Sin tomas físicas" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'En curso'}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 'w', header: 'Bodega', cell: (r) => warehouses.data?.find((w) => w.id === r.warehouseId)?.name },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-36' },
        ]} />
      )}
      {sel && (
        <Sheet open onClose={() => setSel(null)} wide title={doc.data?.number ? `Toma física ${doc.data.number}` : 'Toma física en curso'}
          footer={doc.data?.status === 'draft' ? <><Button variant="ghost" onClick={() => router.push(`/settings/import?importer=inventory.count_lines&count=${sel}&ref=${encodeURIComponent(`Toma del ${formatDate(doc.data!.docDate)}`)}`)}><FileSpreadsheet className="size-4" />Conteo desde Excel</Button><Button variant="secondary" onClick={saveCounts}>Guardar conteo</Button>{can('inventory.count.post') && <Button onClick={() => run(async () => { await saveCounts(); await post(`/inventory/counts/${sel}/post`); toast('Toma física contabilizada'); })}>Contabilizar diferencias</Button>}</> : undefined}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          {!doc.data ? <Spinner /> : (
            <DataTable rows={lines} columns={[
              { key: 'p', header: 'Producto', cell: (l) => <><span className="num text-ink-soft">{l.productCode}</span> {l.productName}</> },
              { key: 'l', header: 'Lote', cell: (l) => l.lotCode ?? '—' },
              { key: 'e', header: 'Sistema', cell: (l) => fmtQty(l.expectedQty), align: 'right' },
              { key: 'c', header: 'Contado', cell: (l) => doc.data!.status === 'draft' ? <Input aria-label={`Contado ${l.productName}`} className="num h-8 text-right" value={value(l)} onChange={(e) => setCounted({ ...counted, [l.id]: e.target.value.replace(',', '.') })} /> : fmtQty(l.countedQty), align: 'right', className: 'w-36' },
              { key: 'd', header: 'Diferencia', cell: (l) => { const v = value(l); if (v === '') return '—'; const d = Number(v) - Number(l.expectedQty); return <span className={cn(d < 0 ? 'text-danger' : d > 0 ? 'text-ok' : '')}>{d > 0 ? '+' : ''}{fmtQty(d)}</span>; }, align: 'right' },
            ]} />
          )}
        </Sheet>
      )}
    </>
  );
}
