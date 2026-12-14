'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { DocStatus } from '@/components/doc-status';
import { emptySalesLine, fromApiSalesLine, type SalesLine, SalesLinesEditor, toApiSalesLine } from '@/components/sales-lines';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

type Kind = 'quotation' | 'order';
interface Row { id: string; number: string; docDate: string; validUntil: string | null; status: string; total: string; customerName: string }
export interface OrderDoc {
  id: string; docKind: Kind; number: string; customerId: string; customerName: string; warehouseId: string; warehouseName: string; branchId: string; docDate: string; validUntil: string | null;
  status: string; paymentTermsDays: number; notes: string | null; subtotal: string; taxTotal: string; total: string; sourceQuotationId?: string | null;
  lines: Array<{ id: string; productId: string; productName: string; productCode: string; description: string | null; uomId: string; uom: string; qty: string; unitPrice: string; discountPct: string; taxIds: string[];
    subtotal: string; qtyDelivered: string; qtyInvoiced: string; pendingDelivery: string; pendingInvoice: string }>;
}
const LABEL = { quotation: { one: 'Cotización', many: 'Cotizaciones', new: 'Nueva cotización' }, order: { one: 'Pedido', many: 'Pedidos de venta', new: 'Nuevo pedido' } };
const STATUS_ES: Record<string, string> = { sent: 'Enviada', accepted: 'Aceptada', converted: 'Convertida', confirmed: 'Confirmado', partially_delivered: 'Despachado parcial', delivered: 'Despachado', invoiced: 'Facturado' };
export const SalesStatus = ({ status }: { status: string }) => (STATUS_ES[status] ? <span className="inline-flex rounded-full bg-primary-wash px-2 py-0.5 text-sm text-primary">{STATUS_ES[status]}</span> : <DocStatus status={status} />);

export function SalesOrdersPage({ kind }: { kind: Kind }) {
  const { can } = useSession();
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const q = useQuery({ queryKey: ['sales-orders', kind], queryFn: () => get<Row[]>('/sales/orders', { docKind: kind }) });
  return (
    <>
      <PageHeader title={LABEL[kind].many}
        description={kind === 'quotation' ? 'Ofertas al cliente con precios de su lista. Al aceptarlas se convierten en pedido sin volver a digitar.' : 'Pedidos confirmados: controlan el crédito del cliente y lo que falta despachar y facturar.'}
        actions={can('sales.order.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />{LABEL[kind].new}</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title={`Sin ${LABEL[kind].many.toLowerCase()}`} />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-36' },
          { key: 'c', header: 'Cliente', cell: (r) => r.customerName },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          ...(kind === 'quotation' ? [{ key: 'v', header: 'Válida hasta', cell: (r: Row) => (r.validUntil ? <span className="num">{formatDate(r.validUntil)}</span> : '—') }] : []),
          { key: 't', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <SalesStatus status={r.status} />, className: 'w-40' },
        ]} />
      )}
      {sel && <OrderSheet kind={kind} id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}

function OrderSheet({ kind, id, onClose, onSaved }: { kind: Kind; id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const errorText = useErrorText();
  const customers = useCustomers();
  const warehouses = useWarehouses();
  const doc = useQuery({ queryKey: ['sales-order', id], queryFn: () => get<OrderDoc>(`/sales/orders/${id}`), enabled: !!id });
  const [h, setH] = useState({ customerId: '', warehouseId: '', docDate: today(), validUntil: '', notes: '' });
  const [lines, setLines] = useState<SalesLine[]>([emptySalesLine()]);
  const [loaded, setLoaded] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mailing, setMailing] = useState(false);
  const d = doc.data;
  if (d && loaded !== `${d.id}:${d.status}:${d.total}`) {
    setH({ customerId: d.customerId, warehouseId: d.warehouseId, docDate: d.docDate, validUntil: d.validUntil ?? '', notes: d.notes ?? '' });
    setLines(d.lines.map(fromApiSalesLine).map((l) => ({ ...l, orderLineId: null })));
    setLoaded(`${d.id}:${d.status}:${d.total}`);
  }
  if (!h.warehouseId && warehouses.data?.length) setH({ ...h, warehouseId: warehouses.data[0]!.id });
  const draft = !d || d.status === 'draft' || (kind === 'quotation' && d.status === 'sent');
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['sales-orders'] }); await qc.invalidateQueries({ queryKey: ['sales-order', id] }); };
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await refresh(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const body = () => ({ docKind: kind, ...h, validUntil: h.validUntil || null, notes: h.notes || null, lines: lines.filter((l) => l.productId).map(toApiSalesLine).map(({ orderLineId: _o, deliveryLineId: _d, ...l }) => l) });
  const save = (then?: (id: string) => Promise<unknown>) => run(async () => {
    const r = id ? await put<OrderDoc>(`/sales/orders/${id}`, body()) : await post<OrderDoc>('/sales/orders', body());
    if (then) await then(r.id); else toast('Guardado');
    if (!id) onSaved(r.id);
  });
  const action = (a: string, msg: string) => run(async () => {
    const r = await post<OrderDoc>(`/sales/orders/${id}/quotation-action`, { action: a });
    toast(msg);
    if (a === 'convert') router.push(`/sales/orders?id=${r.id}`);
  });
  if (id && !d) return <Sheet open onClose={onClose} title={LABEL[kind].one}><Spinner /></Sheet>;
  const footer = (() => {
    if (!d) return <><Button variant="secondary" onClick={() => save()}>Guardar borrador</Button>{kind === 'order' && <Button onClick={() => save((oid) => post<{ shortages?: Array<{ name: string; missing: string }> }>(`/sales/orders/${oid}/confirm`).then((r) => toast(r.shortages?.length ? `Pedido confirmado y reservado. Falta stock de: ${r.shortages.map((x) => `${x.name} (${fmtQty(x.missing)})`).join(', ')}` : 'Pedido confirmado: mercadería reservada', r.shortages?.length ? 'danger' : 'ok')))}>Guardar y confirmar</Button>}</>;
    if (!can('sales.order.write')) return undefined;
    if (kind === 'quotation') {
      return <>
        {['draft', 'sent', 'accepted'].includes(d.status) && <Button variant="danger" className="mr-auto" onClick={() => action('reject', 'Cotización rechazada')}>Rechazada por el cliente</Button>}
        {draft && <Button variant="secondary" onClick={() => save()}>Guardar</Button>}
        {['draft', 'sent', 'accepted'].includes(d.status) && <Button variant="secondary" onClick={() => setMailing(true)}><Mail className="size-4" />Enviar por correo</Button>}
        {d.status === 'draft' && <Button variant="ghost" onClick={() => action('send', 'Marcada como enviada')}>Marcar enviada</Button>}
        {['draft', 'sent'].includes(d.status) && <Button variant="secondary" onClick={() => action('accept', 'Cotización aceptada')}>Aceptada</Button>}
        {['sent', 'accepted', 'draft'].includes(d.status) && <Button onClick={() => action('convert', 'Pedido creado desde la cotización')}>Convertir en pedido</Button>}
      </>;
    }
    return <>
      {['draft', 'confirmed'].includes(d.status) && <Button variant="danger" className="mr-auto" onClick={() => run(() => post(`/sales/orders/${id}/cancel`).then(() => toast('Pedido anulado')))}>Anular pedido</Button>}
      {d.status === 'draft' && <><Button variant="secondary" onClick={() => save()}>Guardar</Button><Button onClick={() => save((oid) => post<{ shortages?: Array<{ name: string; missing: string }> }>(`/sales/orders/${oid}/confirm`).then((r) => toast(r.shortages?.length ? `Pedido confirmado y reservado. Falta stock de: ${r.shortages.map((x) => `${x.name} (${fmtQty(x.missing)})`).join(', ')}` : 'Pedido confirmado: mercadería reservada', r.shortages?.length ? 'danger' : 'ok')))}>Confirmar</Button></>}
      {['confirmed', 'partially_delivered'].includes(d.status) && can('sales.delivery.post') && <Button variant="secondary" onClick={() => router.push(`/sales/deliveries?order=${id}`)}>Despachar</Button>}
      {['confirmed', 'partially_delivered', 'delivered'].includes(d.status) && can('sales.invoice.write') && (
        <Button onClick={() => run(async () => { const inv = await post<{ id: string }>('/sales/invoices/from-order', { orderId: id, docDate: today() }); router.push(`/sales/invoices?id=${inv.id}`); })}>Facturar</Button>
      )}
    </>;
  })();
  return (
    <Sheet open onClose={onClose} wide title={d ? `${LABEL[kind].one} ${d.number}` : LABEL[kind].new} description={d ? `${d.customerName} · ${d.warehouseName}` : undefined} footer={footer}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {d && <div className="mb-3"><SalesStatus status={d.status} /></div>}
      <fieldset disabled={!draft} className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Cliente" className="col-span-2">{(p) => <Select {...p} value={h.customerId} onChange={(e) => setH({ ...h, customerId: e.target.value })}><option value="">Seleccione…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName} · {c.idNumber}</option>)}</Select>}</Field>
          <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
          {kind === 'quotation'
            ? <Field label="Válida hasta">{(p) => <Input {...p} type="date" value={h.validUntil} onChange={(e) => setH({ ...h, validUntil: e.target.value })} />}</Field>
            : <Field label="Bodega de despacho">{(p) => <Select {...p} value={h.warehouseId} onChange={(e) => setH({ ...h, warehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>}
        </div>
        {!h.customerId && draft && <p className="text-sm text-ink-soft">Elija primero el cliente: los precios se toman de su lista de precios.</p>}
        {draft ? <SalesLinesEditor lines={lines} onChange={setLines} customerId={h.customerId} /> : (
          <DataTable rows={d!.lines} columns={[
            { key: 'p', header: 'Producto', cell: (l) => <><span className="num text-sm text-ink-soft">{l.productCode}</span> {l.description ?? l.productName}</> },
            { key: 'q', header: 'Cantidad', cell: (l) => `${fmtQty(l.qty)} ${l.uom}`, align: 'right' },
            { key: 'pr', header: 'Precio', cell: (l) => fmtMoney(l.unitPrice), align: 'right' },
            ...(kind === 'order' ? [
              { key: 'dl', header: 'Despachado', cell: (l: OrderDoc['lines'][number]) => fmtQty(l.qtyDelivered), align: 'right' as const },
              { key: 'iv', header: 'Facturado', cell: (l: OrderDoc['lines'][number]) => fmtQty(l.qtyInvoiced), align: 'right' as const },
            ] : []),
            { key: 's', header: 'Subtotal', cell: (l) => fmtMoney(l.subtotal), align: 'right' },
          ]} />
        )}
        {!draft && (
          <dl className="num ml-auto grid grid-cols-[auto_8rem] gap-x-4 text-right">
            <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(d!.subtotal)}</dd><dt className="text-ink-soft">IVA</dt><dd>{fmtMoney(d!.taxTotal)}</dd>
            <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(d!.total)}</dd>
          </dl>
        )}
        <Field label="Notas">{(p) => <Textarea {...p} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} />}</Field>
      </fieldset>
      {mailing && d && <QuotationMailSheet id={d.id} number={d.number} onClose={() => setMailing(false)} onSent={async () => { setMailing(false); await refresh(); }} />}
    </Sheet>
  );
}

/** E-mails the quotation PDF to the customer (or another address) with an optional message. */
export function QuotationMailSheet({ id, number, onClose, onSent }: { id: string; number: string | null; onClose(): void; onSent(): Promise<void> | void }) {
  const toast = useToast();
  const errorText = useErrorText();
  const [f, setF] = useState({ to: '', message: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true); setError(null);
    try {
      const r = await post<{ sentTo: string }>(`/sales/quotations/${id}/email`, { to: f.to.trim() || null, message: f.message.trim() || null });
      toast(`Cotización enviada a ${r.sentTo}`);
      await onSent();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={`Enviar la cotización ${number ?? ''}`} description="Se adjunta en PDF y la cotización queda como enviada."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={busy} onClick={send}><Mail className="size-4" />Enviar</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Para" hint="Vacío = el correo registrado del cliente">{(p) => <Input {...p} type="email" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />}</Field>
        <Field label="Mensaje" hint="Opcional">{(p) => <Textarea {...p} rows={5} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}
