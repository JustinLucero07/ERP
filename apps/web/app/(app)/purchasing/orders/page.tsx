'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Plus, Printer } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { DocStatus } from '@/components/doc-status';
import { emptyPurchaseLine, type PurchaseLine, PurchaseLinesEditor } from '@/components/purchase-lines';
import { WorkflowPanel } from '@/components/workflow-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile, post, put } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useSuppliers } from '@/lib/purchasing';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

type Tone = 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
interface OrderRow { id: string; number: string; docDate: string; status: string; total: string; currency: string; supplierName: string; approval: { label: string; color: Tone } | null }
interface Order {
  id: string; number: string; docDate: string; status: string; supplierId: string; supplierName: string; warehouseId: string; expectedDate: string | null; currency: string;
  notes: string | null; subtotal: string; taxTotal: string; total: string;
  lines: Array<{ id: string; productId: string; productCode: string; productName: string; description: string | null; uomId: string; uom: string; qty: string; unitPrice: string; discountPct: string; taxId: string | null; qtyReceived: string; pendingQty: string; subtotal: string }>;
}

function OrdersPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const q = useQuery({ queryKey: ['orders'], queryFn: () => get<OrderRow[]>('/purchasing/orders') });
  return (
    <>
      <PageHeader title="Órdenes de compra" description="Compromisos con proveedores. Las órdenes grandes pasan por la aprobación del jefe de compras antes de poder recibirse."
        actions={can('purchasing.order.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva orden</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin órdenes de compra" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-36' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span>, className: 'w-28' },
          { key: 's', header: 'Proveedor', cell: (r) => r.supplierName },
          { key: 't', header: 'Total', cell: (r) => `${fmtMoney(r.total)} ${r.currency}`, align: 'right' },
          { key: 'a', header: 'Aprobación', cell: (r) => (r.approval ? <Badge tone={r.approval.color}>{r.approval.label}</Badge> : null), className: 'w-32' },
          { key: 'st', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-44' },
        ]} />
      )}
      {sel && <OrderSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><OrdersPage /></Suspense>; }

function OrderSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const suppliers = useSuppliers();
  const warehouses = useWarehouses();
  const doc = useQuery({ queryKey: ['order', id], queryFn: () => get<Order>(`/purchasing/orders/${id}`), enabled: !!id });
  const [h, setH] = useState({ supplierId: '', warehouseId: '', docDate: today(), expectedDate: '', notes: '' });
  const [lines, setLines] = useState<PurchaseLine[]>([emptyPurchaseLine()]);
  const [loaded, setLoaded] = useState('');
  const [error, setError] = useState<string | null>(null);
  const d = doc.data;
  if (d && loaded !== `${d.id}:${d.status}:${d.total}`) {
    setH({ supplierId: d.supplierId, warehouseId: d.warehouseId, docDate: d.docDate, expectedDate: d.expectedDate ?? '', notes: d.notes ?? '' });
    setLines(d.lines.map((l) => ({ productId: l.productId, label: `${l.productCode} · ${l.productName}`, description: l.description ?? '', uomId: l.uomId, uoms: [{ uomId: l.uomId, code: l.uom }],
      qty: String(Number(l.qty)), unitPrice: String(Number(l.unitPrice)), discountPct: Number(l.discountPct) ? String(Number(l.discountPct)) : '', taxId: l.taxId ?? '' })));
    setLoaded(`${d.id}:${d.status}:${d.total}`);
  }
  if (!h.warehouseId && warehouses.data?.length) setH({ ...h, warehouseId: warehouses.data[0]!.id });
  const draft = !d || d.status === 'draft';
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['orders'] }); await qc.invalidateQueries({ queryKey: ['order', id] }); await qc.invalidateQueries({ queryKey: ['workflow'] }); };
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await refresh(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const body = () => ({ ...h, expectedDate: h.expectedDate || null, notes: h.notes || null, lines: lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, description: l.description || null, uomId: l.uomId, qty: l.qty, unitPrice: l.unitPrice || '0', discountPct: l.discountPct || null, taxId: l.taxId || null })) });
  const save = () => run(async () => { const r = id ? await put<Order>(`/purchasing/orders/${id}`, body()) : await post<Order>('/purchasing/orders', body()); toast('Orden guardada'); if (!id) onSaved(r.id); });
  const confirm = () => run(async () => {
    const r = id ? await put<Order>(`/purchasing/orders/${id}`, body()) : await post<Order>('/purchasing/orders', body());
    const c = await post<{ status: string }>(`/purchasing/orders/${r.id}/confirm`, {});
    toast(c.status === 'pending_approval' ? 'Orden enviada a aprobación' : 'Orden aprobada');
    if (!id) onSaved(r.id);
  });
  if (id && !d) return <Sheet open onClose={onClose} title="Orden de compra"><Spinner /></Sheet>;
  return (
    <Sheet open onClose={onClose} wide title={d ? `Orden ${d.number}` : 'Nueva orden de compra'} description={d ? `${d.supplierName} · ${fmtMoney(d.total)} ${d.currency}` : undefined}
      footer={<>
        {d && <Button variant="secondary" className="mr-auto" onClick={() => openFile(`/records/purchasing.order/${d.id}/print`).catch((e) => setError(errorText(e)))}><Printer className="size-4" />Imprimir</Button>}
        {d && ['approved', 'partially_received'].includes(d.status) && can('purchasing.receipt.write') && <Button variant="secondary" onClick={() => router.push(`/purchasing/receipts?orderId=${d.id}`)}><PackageCheck className="size-4" />Recibir mercadería</Button>}
        {d && d.status === 'partially_received' && can('purchasing.order.approve') && <Button variant="secondary" onClick={() => run(() => post(`/purchasing/orders/${d.id}/close`))}>Cerrar saldo</Button>}
        {d && ['draft', 'approved'].includes(d.status) && can('purchasing.order.approve') && <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la anulación'); if (reason && reason.length >= 3) void run(() => post(`/purchasing/orders/${d.id}/cancel`, { reason })); }}>Anular</Button>}
        {draft && can('purchasing.order.write') && <><Button variant="secondary" onClick={save}>Guardar borrador</Button><Button onClick={confirm}>Confirmar orden</Button></>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {d && <div className="mb-3 flex items-center gap-2"><DocStatus status={d.status} /></div>}
      {d && <WorkflowPanel entity="purchasing.order" recordId={d.id} onChanged={refresh} />}
      <fieldset disabled={!draft} className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Proveedor" className="col-span-2">{(p) => <Select {...p} value={h.supplierId} onChange={(e) => setH({ ...h, supplierId: e.target.value })}><option value="">Seleccione…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.legalName} · {s.idNumber}{s.status !== 'active' ? ' (inactivo)' : ''}</option>)}</Select>}</Field>
          <Field label="Entregar en">{(p) => <Select {...p} value={h.warehouseId} onChange={(e) => setH({ ...h, warehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
          <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
          <Field label="Entrega esperada">{(p) => <Input {...p} type="date" value={h.expectedDate} onChange={(e) => setH({ ...h, expectedDate: e.target.value })} />}</Field>
          <Field label="Observaciones" className="col-span-3">{(p) => <Textarea {...p} className="min-h-9" value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} />}</Field>
        </div>
        {draft ? <PurchaseLinesEditor lines={lines} onChange={setLines} /> : (
          <DataTable rows={d!.lines} columns={[
            { key: 'p', header: 'Producto', cell: (l) => <><span className="num text-ink-soft">{l.productCode}</span> {l.productName}</> },
            { key: 'q', header: 'Pedido', cell: (l) => `${fmtQty(l.qty)} ${l.uom}`, align: 'right' },
            { key: 'r', header: 'Recibido', cell: (l) => fmtQty(l.qtyReceived), align: 'right' },
            { key: 'pe', header: 'Pendiente', cell: (l) => fmtQty(l.pendingQty), align: 'right' },
            { key: 'pr', header: 'Precio', cell: (l) => fmtMoney(l.unitPrice), align: 'right' },
            { key: 's', header: 'Subtotal', cell: (l) => fmtMoney(l.subtotal), align: 'right' },
          ]} />
        )}
      </fieldset>
    </Sheet>
  );
}
