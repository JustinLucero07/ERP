'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { emptyStockLine, type StockLine, StockLinesEditor } from '@/components/stock-lines';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Tr { id: string; number: string | null; docDate: string; fromWarehouseId: string; toWarehouseId: string; status: string; lines: Array<{ id: string; productCode: string; productName: string; qty: string; lotCode: string | null }> }

function TransfersPage() {
  const { can } = useSession();
  const warehouses = useWarehouses();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['transfers'], queryFn: () => get<Tr[]>('/inventory/transfers') });
  const [sel, setSel] = useState<Tr | 'new' | null>(null);
  const [h, setH] = useState({ docDate: today(), fromWarehouseId: '', toWarehouseId: '', notes: '' });
  const [lines, setLines] = useState<StockLine[]>([emptyStockLine()]);
  const [error, setError] = useState<string | null>(null);
  const wh = (id: string) => warehouses.data?.find((w) => w.id === id)?.name ?? '—';
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: ['transfers'] }); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const create = () => run(async () => {
    const r = await post<Tr>('/inventory/transfers', { ...h, notes: h.notes || null, lines: lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, uomId: l.uomId, qty: l.qty, lotCode: l.lotCode || null })) });
    await post(`/inventory/transfers/${r.id}/post`);
    toast('Transferencia registrada');
    setSel(null);
    setLines([emptyStockLine()]);
  });
  return (
    <>
      <PageHeader title="Transferencias entre bodegas" description="Mueven mercadería de una bodega a otra. El costo del inventario no cambia."
        actions={can('inventory.transfer.write') && <Button onClick={() => { setSel('new'); setH({ docDate: today(), fromWarehouseId: warehouses.data?.[0]?.id ?? '', toWarehouseId: warehouses.data?.[1]?.id ?? '', notes: '' }); }}><Plus className="size-4" />Nueva transferencia</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => void get<Tr>(`/inventory/transfers/${r.id}`).then(setSel)} empty={<EmptyState title="Sin transferencias" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'Borrador'}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span>, className: 'w-28' },
          { key: 'f', header: 'Desde', cell: (r) => wh(r.fromWarehouseId) },
          { key: 't', header: 'Hacia', cell: (r) => wh(r.toWarehouseId) },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-36' },
        ]} />
      )}
      {sel === 'new' && (
        <Sheet open onClose={() => setSel(null)} wide title="Nueva transferencia" footer={<><Button variant="secondary" onClick={() => setSel(null)}>Cancelar</Button><Button onClick={create}>Registrar transferencia</Button></>}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="mb-4 grid grid-cols-3 gap-3">
            <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
            <Field label="Desde">{(p) => <Select {...p} value={h.fromWarehouseId} onChange={(e) => setH({ ...h, fromWarehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
            <Field label="Hacia">{(p) => <Select {...p} value={h.toWarehouseId} onChange={(e) => setH({ ...h, toWarehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
          </div>
          <StockLinesEditor lines={lines} onChange={setLines} />
        </Sheet>
      )}
      {sel && sel !== 'new' && (
        <Sheet open onClose={() => setSel(null)} title={`Transferencia ${sel.number ?? ''}`} description={`${wh(sel.fromWarehouseId)} → ${wh(sel.toWarehouseId)}`}
          footer={sel.status === 'posted' && can('inventory.transfer.post') ? <VoidButton onVoid={(reason) => run(async () => { await post(`/inventory/transfers/${sel.id}/void`, { reason }); setSel(null); toast('Transferencia anulada'); })} /> : undefined}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="mb-3"><DocStatus status={sel.status} /></div>
          <DataTable rows={sel.lines} columns={[{ key: 'p', header: 'Producto', cell: (l) => `${l.productCode} · ${l.productName}` }, { key: 'q', header: 'Cantidad', cell: (l) => fmtQty(l.qty), align: 'right' }, { key: 'l', header: 'Lote', cell: (l) => l.lotCode ?? '—' }]} />
        </Sheet>
      )}
    </>
  );
}
export default function Page() { return <Suspense><TransfersPage /></Suspense>; }
