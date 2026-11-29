'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string | null; docDate: string; status: string; supplierName: string; warehouseName: string; supplierDoc: string | null; total: string }
interface Receipt { id: string; number: string | null; docDate: string; status: string; supplierName: string; warehouseName: string; voidReason: string | null;
  lines: Array<{ id: string; productName: string; uom: string; qty: string; unitCost: string; lotCode: string | null; serials: string[] | null; qtyInvoiced: string }> }
interface OrderForReceipt { id: string; number: string; supplierName: string; lines: Array<{ id: string; productName: string; productCode: string; uom: string; pendingQty: string; productId: string }> }
interface ProductInfo { tracking: string; trackExpiry: boolean }

function ReceiptsPage() {
  const params = useSearchParams();
  const orderId = params.get('orderId');
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const q = useQuery({ queryKey: ['receipts'], queryFn: () => get<Row[]>('/purchasing/receipts') });
  return (
    <>
      <PageHeader title="Recepciones de mercadería" description="Lo que llega físicamente a la bodega. Al contabilizar, la mercadería entra al inventario al costo de la orden." />
      {orderId && <NewFromOrder orderId={orderId} onDone={setSel} />}
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin recepciones">Abra una orden de compra aprobada y use “Recibir mercadería”.</EmptyState>} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'Borrador'}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span>, className: 'w-28' },
          { key: 's', header: 'Proveedor', cell: (r) => r.supplierName },
          { key: 'w', header: 'Bodega', cell: (r) => r.warehouseName },
          { key: 'g', header: 'Guía', cell: (r) => r.supplierDoc ?? '—' },
          { key: 't', header: 'Costo', cell: (r) => fmtMoney(r.total), align: 'right' },
          { key: 'st', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-36' },
        ]} />
      )}
      {sel && <ReceiptSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><ReceiptsPage /></Suspense>; }

function NewFromOrder({ orderId, onDone }: { orderId: string; onDone(id: string): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const order = useQuery({ queryKey: ['order', orderId], queryFn: () => get<OrderForReceipt>(`/purchasing/orders/${orderId}`) });
  const [rows, setRows] = useState<Record<string, { qty: string; lotCode: string; lotExpiry: string; serials: string; tracking: string; trackExpiry: boolean }>>({});
  const [h, setH] = useState({ docDate: today(), supplierDoc: '' });
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!order.data) return;
    void Promise.all(order.data.lines.map((l) => get<ProductInfo>(`/inventory/products/${l.productId}`))).then((infos) => setRows(Object.fromEntries(order.data!.lines.map((l, i) => [l.id, {
      qty: String(Number(l.pendingQty)), lotCode: '', lotExpiry: '', serials: '', tracking: infos[i]!.tracking, trackExpiry: infos[i]!.trackExpiry,
    }]))));
  }, [order.data]);
  if (!open) return null;
  const pending = order.data?.lines.filter((l) => Number(l.pendingQty) > 0) ?? [];
  const submit = async () => {
    setError(null);
    try {
      const r = await post<{ id: string }>('/purchasing/receipts', { orderId, docDate: h.docDate, supplierDoc: h.supplierDoc || null, lines: pending.filter((l) => Number(rows[l.id]?.qty) > 0).map((l) => {
        const x = rows[l.id]!;
        return { orderLineId: l.id, qty: x.qty, lotCode: x.lotCode || null, lotExpiry: x.lotExpiry || null, serials: x.serials ? x.serials.split(',').map((s) => s.trim()).filter(Boolean) : null };
      }) });
      await post(`/purchasing/receipts/${r.id}/post`);
      await qc.invalidateQueries({ queryKey: ['receipts'] });
      await qc.invalidateQueries({ queryKey: ['order', orderId] });
      toast('Mercadería recibida e ingresada al inventario');
      setOpen(false);
      onDone(r.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={() => setOpen(false)} wide title={`Recibir orden ${order.data?.number ?? ''}`} description={order.data?.supplierName}
      footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={submit} disabled={!pending.length}>Registrar recepción</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Field label="Fecha de recepción">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
        <Field label="Guía de remisión del proveedor">{(p) => <Input {...p} value={h.supplierDoc} onChange={(e) => setH({ ...h, supplierDoc: e.target.value })} />}</Field>
      </div>
      {!pending.length ? <EmptyState title="La orden no tiene saldo pendiente" /> : (
        <DataTable rows={pending} columns={[
          { key: 'p', header: 'Producto', cell: (l) => <><span className="num text-ink-soft">{l.productCode}</span> {l.productName}</> },
          { key: 'pe', header: 'Pendiente', cell: (l) => `${fmtQty(l.pendingQty)} ${l.uom}`, align: 'right' },
          { key: 'q', header: 'Recibido', cell: (l) => <Input aria-label={`Cantidad ${l.productName}`} className="num h-8 w-24 text-right" value={rows[l.id]?.qty ?? ''} onChange={(e) => setRows({ ...rows, [l.id]: { ...rows[l.id]!, qty: e.target.value.replace(',', '.') } })} />, className: 'w-32' },
          { key: 'l', header: 'Lote / series', cell: (l) => {
            const x = rows[l.id];
            if (!x || x.tracking === 'none') return '—';
            if (x.tracking === 'serial') return <Input aria-label="Series" placeholder="Series separadas por coma" className="h-8" value={x.serials} onChange={(e) => setRows({ ...rows, [l.id]: { ...x, serials: e.target.value } })} />;
            return <div className="flex gap-1"><Input aria-label="Lote" placeholder="Lote" className="h-8" value={x.lotCode} onChange={(e) => setRows({ ...rows, [l.id]: { ...x, lotCode: e.target.value } })} />{x.trackExpiry && <Input aria-label="Caducidad" type="date" className="h-8" value={x.lotExpiry} onChange={(e) => setRows({ ...rows, [l.id]: { ...x, lotExpiry: e.target.value } })} />}</div>;
          } },
        ]} />
      )}
    </Sheet>
  );
}

function ReceiptSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const doc = useQuery({ queryKey: ['receipt', id], queryFn: () => get<Receipt>(`/purchasing/receipts/${id}`) });
  const [error, setError] = useState<string | null>(null);
  const d = doc.data;
  return (
    <Sheet open onClose={onClose} wide title={`Recepción ${d?.number ?? ''}`} description={d ? `${d.supplierName} · ${d.warehouseName}${d.voidReason ? ` · Anulada: ${d.voidReason}` : ''}` : undefined}
      footer={d?.status === 'posted' && can('purchasing.receipt.post') ? <VoidButton onVoid={async (reason) => {
        try { await post(`/purchasing/receipts/${id}/void`, { reason }); await qc.invalidateQueries({ queryKey: ['receipts'] }); await qc.invalidateQueries({ queryKey: ['receipt', id] }); toast('Recepción anulada: la mercadería salió del inventario'); }
        catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); }
      }} /> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!d ? <Spinner /> : <>
        <div className="mb-3"><DocStatus status={d.status} /></div>
        <DataTable rows={d.lines} columns={[
          { key: 'p', header: 'Producto', cell: (l) => l.productName },
          { key: 'q', header: 'Cantidad', cell: (l) => `${fmtQty(l.qty)} ${l.uom}`, align: 'right' },
          { key: 'c', header: 'Costo unit.', cell: (l) => fmtCost(l.unitCost), align: 'right' },
          { key: 'l', header: 'Lote / series', cell: (l) => l.lotCode ?? l.serials?.join(', ') ?? '—' },
          { key: 'f', header: 'Facturado', cell: (l) => fmtQty(l.qtyInvoiced), align: 'right' },
        ]} />
      </>}
    </Sheet>
  );
}
