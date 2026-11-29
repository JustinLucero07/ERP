'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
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
import { useSuppliers } from '@/lib/purchasing';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';
import { useRouter } from 'next/navigation';

interface Req { id: string; number: string; docDate: string; neededBy: string | null; status: string; branchId: string; notes: string | null; decisionComment: string | null; lines: Array<{ id: string; productName: string; uom: string; qty: string }> }

export default function RequestsPage() {
  const { can } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const suppliers = useSuppliers();
  const warehouses = useWarehouses();
  const q = useQuery({ queryKey: ['requests'], queryFn: () => get<Req[]>('/purchasing/requests') });
  const [newOpen, setNewOpen] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const doc = useQuery({ queryKey: ['request', sel], queryFn: () => get<Req>(`/purchasing/requests/${sel}`), enabled: !!sel });
  const [h, setH] = useState({ docDate: today(), branchId: '', neededBy: '', notes: '' });
  const [lines, setLines] = useState<StockLine[]>([emptyStockLine()]);
  const [conv, setConv] = useState({ supplierId: '', warehouseId: '' });
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, msg: string) => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: ['requests'] }); await qc.invalidateQueries({ queryKey: ['request', sel] }); toast(msg); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const act = (action: string) => run(() => post(`/purchasing/requests/${sel}/action`, { action, comment: comment || undefined }), 'Solicitud actualizada');
  return (
    <>
      <PageHeader title="Solicitudes de compra" description="Las áreas piden lo que necesitan; compras las aprueba y las convierte en órdenes."
        actions={can('purchasing.request.write') && <Button onClick={() => { setNewOpen(true); setH({ ...h, branchId: branches.data?.[0]?.id ?? '' }); }}><Plus className="size-4" />Nueva solicitud</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => { setSel(r.id); setComment(''); }} empty={<EmptyState title="Sin solicitudes" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 'ne', header: 'Se necesita', cell: (r) => (r.neededBy ? formatDate(r.neededBy) : '—') },
          { key: 'b', header: 'Sucursal', cell: (r) => branches.data?.find((b) => b.id === r.branchId)?.name },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-44' },
        ]} />
      )}
      {newOpen && (
        <Sheet open onClose={() => setNewOpen(false)} wide title="Nueva solicitud" footer={<><Button variant="secondary" onClick={() => setNewOpen(false)}>Cancelar</Button><Button onClick={() => run(async () => {
          const r = await post<Req>('/purchasing/requests', { ...h, neededBy: h.neededBy || null, notes: h.notes || null, lines: lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, uomId: l.uomId, qty: l.qty })) });
          await post(`/purchasing/requests/${r.id}/action`, { action: 'submit' }); setNewOpen(false); setLines([emptyStockLine()]);
        }, 'Solicitud enviada')}>Enviar solicitud</Button></>}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="mb-4 grid grid-cols-3 gap-3">
            <Field label="Sucursal">{(p) => <Select {...p} value={h.branchId} onChange={(e) => setH({ ...h, branchId: e.target.value })}>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
            <Field label="Se necesita para">{(p) => <Input {...p} type="date" value={h.neededBy} onChange={(e) => setH({ ...h, neededBy: e.target.value })} />}</Field>
            <Field label="Justificación">{(p) => <Input {...p} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} />}</Field>
          </div>
          <StockLinesEditor lines={lines} onChange={setLines} />
        </Sheet>
      )}
      {sel && (
        <Sheet open onClose={() => setSel(null)} wide title={`Solicitud ${doc.data?.number ?? ''}`} description={doc.data?.decisionComment ?? doc.data?.notes ?? undefined}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          {!doc.data ? <Spinner /> : <div className="flex flex-col gap-4">
            <DocStatus status={doc.data.status} />
            <DataTable rows={doc.data.lines} columns={[{ key: 'p', header: 'Producto', cell: (l) => l.productName }, { key: 'q', header: 'Cantidad', cell: (l) => `${fmtQty(l.qty)} ${l.uom}`, align: 'right' }]} />
            {doc.data.status === 'submitted' && can('purchasing.request.approve') && (
              <div className="flex items-end gap-2">
                <Field label="Comentario" className="flex-1">{(p) => <Input {...p} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Obligatorio para rechazar" />}</Field>
                <Button variant="danger" disabled={!comment.trim()} onClick={() => act('reject')}>Rechazar</Button>
                <Button onClick={() => act('approve')}>Aprobar</Button>
              </div>
            )}
            {doc.data.status === 'approved' && can('purchasing.order.write') && (
              <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 rounded-md bg-paper p-3">
                <Field label="Proveedor">{(p) => <Select {...p} value={conv.supplierId} onChange={(e) => setConv({ ...conv, supplierId: e.target.value })}><option value="">Seleccione…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.legalName}</option>)}</Select>}</Field>
                <Field label="Entregar en">{(p) => <Select {...p} value={conv.warehouseId} onChange={(e) => setConv({ ...conv, warehouseId: e.target.value })}><option value="">Bodega…</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
                <Button disabled={!conv.supplierId || !conv.warehouseId} onClick={() => run(async () => { const o = await post<{ id: string }>(`/purchasing/requests/${sel}/to-order`, { ...conv, docDate: today() }); router.push(`/purchasing/orders?id=${o.id}`); }, 'Orden de compra creada en borrador')}>Crear orden de compra</Button>
              </div>
            )}
          </div>}
        </Sheet>
      )}
    </>
  );
}
