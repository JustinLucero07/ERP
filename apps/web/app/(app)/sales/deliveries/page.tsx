'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import type { OrderDoc } from '@/components/sales-orders';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtCost, fmtQty } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string; docDate: string; status: string; customerName: string; orderId: string | null; warehouseName: string }
interface Delivery { id: string; number: string; docDate: string; status: string; customerName: string; voidReason: string | null; carrierName: string | null; vehiclePlate: string | null; shipTo: string | null;
  lines: Array<{ id: string; productName: string; uom: string; qty: string; qtyInvoiced: string; costAmount: string | null; lotCode: string | null }> }

function DeliveriesPage() {
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [orderId, setOrderId] = useState<string | null>(params.get('order'));
  const q = useQuery({ queryKey: ['deliveries'], queryFn: () => get<Row[]>('/sales/deliveries') });
  const pending = useQuery({ queryKey: ['orders-to-deliver'], queryFn: async () => (await get<Array<{ id: string; number: string; customerName: string; status: string }>>('/sales/orders', { docKind: 'order' })).filter((o) => ['confirmed', 'partially_delivered'].includes(o.status)) });
  return (
    <>
      <PageHeader title="Despachos" description="Salida de mercadería de la bodega contra un pedido. Descuenta el stock al costo vigente; la factura posterior no lo vuelve a descontar." />
      {(pending.data?.length ?? 0) > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface p-3 text-sm">
          <span className="font-medium">Pedidos por despachar:</span>
          {pending.data!.map((o) => <Button key={o.id} size="sm" variant="secondary" onClick={() => setOrderId(o.id)}>{o.number} · {o.customerName}</Button>)}
        </div>
      )}
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin despachos" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-36' },
          { key: 'c', header: 'Cliente', cell: (r) => r.customerName },
          { key: 'w', header: 'Bodega', cell: (r) => r.warehouseName },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-36' },
        ]} />
      )}
      {sel && <DeliverySheet id={sel} onClose={() => setSel(null)} />}
      {orderId && <NewDelivery orderId={orderId} onClose={() => setOrderId(null)} onDone={(id) => { setOrderId(null); setSel(id); }} />}
    </>
  );
}
export default function Page() { return <Suspense><DeliveriesPage /></Suspense>; }

function NewDelivery({ orderId, onClose, onDone }: { orderId: string; onClose(): void; onDone(id: string): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const o = useQuery({ queryKey: ['sales-order', orderId], queryFn: () => get<OrderDoc>(`/sales/orders/${orderId}`) });
  const [h, setH] = useState({ docDate: today(), carrierName: '', carrierIdNumber: '', vehiclePlate: '', shipTo: '' });
  const [qty, setQty] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const lines = (o.data?.lines ?? []).filter((l) => Number(l.pendingDelivery) > 0);
  if (o.data && !Object.keys(qty).length && lines.length) setQty(Object.fromEntries(lines.map((l) => [l.id, String(Number(l.pendingDelivery))])));
  const submit = async () => {
    setError(null);
    try {
      const d = await post<{ id: string; number: string }>('/sales/deliveries', { orderId, docDate: h.docDate, carrierName: h.carrierName || null, carrierIdNumber: h.carrierIdNumber || null,
        vehiclePlate: h.vehiclePlate || null, shipTo: h.shipTo || null, lines: lines.filter((l) => Number(qty[l.id]) > 0).map((l) => ({ orderLineId: l.id, qty: qty[l.id] })) });
      await qc.invalidateQueries({ queryKey: ['deliveries'] }); await qc.invalidateQueries({ queryKey: ['orders-to-deliver'] }); await qc.invalidateQueries({ queryKey: ['sales-order'] });
      toast(`Despacho ${d.number} registrado: el stock salió de la bodega`);
      onDone(d.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={`Despachar pedido ${o.data?.number ?? ''}`} description={o.data ? `${o.data.customerName} · ${o.data.warehouseName}` : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} disabled={!lines.some((l) => Number(qty[l.id]) > 0)}>Registrar despacho</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!o.data ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-4 gap-3">
            <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
            <Field label="Transportista">{(p) => <Input {...p} value={h.carrierName} onChange={(e) => setH({ ...h, carrierName: e.target.value })} />}</Field>
            <Field label="Cédula/RUC transportista">{(p) => <Input {...p} className="num" value={h.carrierIdNumber} onChange={(e) => setH({ ...h, carrierIdNumber: e.target.value })} />}</Field>
            <Field label="Placa">{(p) => <Input {...p} value={h.vehiclePlate} onChange={(e) => setH({ ...h, vehiclePlate: e.target.value.toUpperCase() })} />}</Field>
            <Field label="Dirección de entrega" className="col-span-4">{(p) => <Input {...p} value={h.shipTo} onChange={(e) => setH({ ...h, shipTo: e.target.value })} />}</Field>
          </div>
          <DataTable rows={lines} empty={<p className="p-3 text-ink-soft">Todo el pedido ya fue despachado.</p>} columns={[
            { key: 'p', header: 'Producto', cell: (l) => l.description ?? l.productName },
            { key: 'o', header: 'Pedido', cell: (l) => `${fmtQty(l.qty)} ${l.uom}`, align: 'right' },
            { key: 'pe', header: 'Pendiente', cell: (l) => fmtQty(l.pendingDelivery), align: 'right' },
            { key: 'q', header: 'Despachar', cell: (l) => <Input aria-label={`Despachar ${l.productName}`} className="num h-8 w-28 text-right" value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value.replace(',', '.') })} />, align: 'right', className: 'w-36' },
          ]} />
        </>
      )}
    </Sheet>
  );
}

function DeliverySheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const d = useQuery({ queryKey: ['delivery', id], queryFn: () => get<Delivery>(`/sales/deliveries/${id}`) });
  const [error, setError] = useState<string | null>(null);
  const voidIt = async (reason: string) => {
    setError(null);
    try { await post(`/sales/deliveries/${id}/void`, { reason }); await qc.invalidateQueries({ queryKey: ['deliveries'] }); await d.refetch(); toast('Despacho anulado: la mercadería regresó a la bodega'); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={`Despacho ${d.data?.number ?? ''}`} description={d.data ? `${d.data.customerName} · ${formatDate(d.data.docDate)}${d.data.voidReason ? ` · Anulado: ${d.data.voidReason}` : ''}` : undefined}
      footer={d.data?.status === 'posted' ? <>
        {can('ec.waybill.write') && <Button variant="secondary" onClick={() => router.push(`/ec/waybills?delivery=${id}`)}>Guía de remisión</Button>}
        {can('sales.delivery.post') && <VoidButton onVoid={voidIt} />}
      </> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!d.data ? <Spinner /> : (
        <>
          <div className="mb-3"><DocStatus status={d.data.status} /></div>
          {(d.data.carrierName || d.data.vehiclePlate) && <p className="mb-3 text-sm text-ink-soft">Transporte: {d.data.carrierName ?? '—'} · placa {d.data.vehiclePlate ?? '—'}{d.data.shipTo ? ` · entrega en ${d.data.shipTo}` : ''}</p>}
          <DataTable rows={d.data.lines} columns={[
            { key: 'p', header: 'Producto', cell: (l) => `${l.productName}${l.lotCode ? ` · lote ${l.lotCode}` : ''}` },
            { key: 'q', header: 'Cantidad', cell: (l) => `${fmtQty(l.qty)} ${l.uom}`, align: 'right' },
            { key: 'i', header: 'Facturado', cell: (l) => fmtQty(l.qtyInvoiced), align: 'right' },
            { key: 'c', header: 'Costo', cell: (l) => fmtCost(l.costAmount), align: 'right' },
          ]} />
        </>
      )}
    </Sheet>
  );
}
