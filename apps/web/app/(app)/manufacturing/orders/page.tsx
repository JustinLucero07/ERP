'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { EntriesPanel } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate, ORDER_STATUS, QC_STATUS } from '@/lib/verticals';

interface OrderRow { id: string; number: string; productName: string; uom: string; plannedQty: string; actualQty: string | null; plannedDate: string; status: string; qcStatus: string; lotCode: string | null; unitCost: string | null }
interface Order extends OrderRow {
  productId: string; bomId: string; bomCode: string; bomVersion: number; sourceWarehouseId: string; outputWarehouseId: string; notes: string | null; lotExpiry: string | null;
  materialsCost: string | null; laborCost: string | null; overheadCost: string | null; totalCost: string | null; yieldPct: string | null; completedDate: string | null; qcWaiverReason: string | null; voidReason: string | null;
  lines: Array<{ id: string; componentName: string; kind: string; uom: string; theoreticalQty: string; plannedQty: string; actualQty: string | null; cost: string | null; lots: Array<{ lotCode: string; qty: string }> }>;
  quality: Array<{ id: string; parameter: string; unit: string | null; minValue: string | null; maxValue: string | null; required: boolean; result: { value: string; passed: boolean } | null }>;
}
interface Shortage { componentName: string; uom: string; required: string; available: string; shortage: string }

function OrdersPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['mfg-orders', status], queryFn: () => get<OrderRow[]>('/manufacturing/orders', { status: status || undefined }) });
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title="Órdenes de producción" description="Calcula los insumos desde la fórmula, avisa faltantes, registra calidad y cierra el lote con su costo real (materiales + envases + mano de obra + indirectos)."
        actions={can('manufacturing.order.write') && <Button onClick={() => setCreating(true)}><Plus className="size-4" />Nueva orden</Button>} />
      <div className="mb-3 w-56"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos los estados</option>{Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin órdenes de producción" />} columns={[
          { key: 'n', header: 'Número', cell: (o) => <span className="num font-medium">{o.number}</span>, className: 'w-36' },
          { key: 'd', header: 'Fecha', cell: (o) => fmtDate(o.plannedDate), className: 'w-28' },
          { key: 'p', header: 'Producto', cell: (o) => o.productName },
          { key: 'q', header: 'Cantidad', cell: (o) => `${fmtQty(o.actualQty ?? o.plannedQty)} ${o.uom}`, align: 'right' },
          { key: 'l', header: 'Lote', cell: (o) => <span className="num">{o.lotCode ?? '—'}</span> },
          { key: 'c', header: 'Costo unitario', cell: (o) => fmtCost(o.unitCost), align: 'right' },
          { key: 's', header: 'Estado', cell: (o) => <span className="flex gap-1"><Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge>
            {o.status === 'released' && <Badge tone={QC_STATUS[o.qcStatus]?.tone}>{QC_STATUS[o.qcStatus]?.label}</Badge>}</span> },
        ]} />
      )}
      {creating && <NewOrderSheet onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSel(id); }} />}
      {sel && <OrderSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><OrdersPage /></Suspense>; }

function NewOrderSheet({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const boms = useQuery({ queryKey: ['boms'], queryFn: () => get<Array<{ id: string; code: string; name: string; productName: string; baseQty: string; uom: string; isActive: boolean }>>('/manufacturing/boms') });
  const warehouses = useWarehouses();
  const [f, setF] = useState({ bomId: '', plannedQty: '', sourceWarehouseId: '', outputWarehouseId: '', plannedDate: today(), notes: '' });
  const [error, setError] = useState<string | null>(null);
  const bom = boms.data?.find((b) => b.id === f.bomId);
  const save = async () => {
    setError(null);
    try {
      const o = await post<Order>('/manufacturing/orders', { ...f, outputWarehouseId: f.outputWarehouseId || f.sourceWarehouseId, notes: f.notes || null });
      await qc.invalidateQueries({ queryKey: ['mfg-orders'] }); onCreated(o.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nueva orden de producción" footer={<Button onClick={save} disabled={!f.bomId || !f.plannedQty || !f.sourceWarehouseId}>Crear orden</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Fórmula">{(p) => <Select {...p} value={f.bomId} onChange={(e) => { const b = boms.data?.find((x) => x.id === e.target.value); setF({ ...f, bomId: e.target.value, plannedQty: f.plannedQty || (b ? String(Number(b.baseQty)) : '') }); }}>
          <option value="">Seleccione…</option>{boms.data?.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.productName} · {b.code}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Cantidad a producir${bom ? ` (${bom.uom})` : ''}`}>{(p) => <Input {...p} className="num" value={f.plannedQty} onChange={(e) => setF({ ...f, plannedQty: e.target.value.replace(',', '.') })} />}</Field>
          <Field label="Fecha planificada">{(p) => <Input {...p} type="date" value={f.plannedDate} onChange={(e) => setF({ ...f, plannedDate: e.target.value })} />}</Field>
          <Field label="Bodega de insumos">{(p) => <Select {...p} value={f.sourceWarehouseId} onChange={(e) => setF({ ...f, sourceWarehouseId: e.target.value })}><option value="">Seleccione…</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
          <Field label="Bodega de producto terminado">{(p) => <Select {...p} value={f.outputWarehouseId} onChange={(e) => setF({ ...f, outputWarehouseId: e.target.value })}><option value="">La misma</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
        </div>
        <Field label="Notas">{(p) => <Textarea {...p} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}

function OrderSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const warehouses = useWarehouses();
  const q = useQuery({ queryKey: ['mfg-order', id], queryFn: () => get<Order>(`/manufacturing/orders/${id}`) });
  const o = q.data;
  const shortages = useQuery({ queryKey: ['mfg-shortages', id], enabled: !!o && ['draft', 'released'].includes(o.status), queryFn: () => get<Shortage[]>(`/manufacturing/orders/${id}/shortages`) });
  const [values, setValues] = useState<Record<string, string>>({});
  const [close, setClose] = useState<{ actualQty: string; completedDate: string; lotCode: string; lotExpiry: string; lines: Record<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try {
      const r = await fn() as { belowExpectedYield?: boolean } | undefined;
      await qc.invalidateQueries({ queryKey: ['mfg-order', id] }); await qc.invalidateQueries({ queryKey: ['mfg-orders'] }); await qc.invalidateQueries({ queryKey: ['mfg-shortages', id] });
      await qc.invalidateQueries({ queryKey: ['entries-for', id] });
      toast(r?.belowExpectedYield ? `${ok}. El rendimiento quedó por debajo del esperado.` : ok, r?.belowExpectedYield ? 'danger' : 'ok');
      return true;
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); return false; }
  };
  const wh = (wid: string) => warehouses.data?.find((w) => w.id === wid)?.name ?? '—';
  const range = (s: Order['quality'][number]) => [s.minValue !== null ? `≥ ${Number(s.minValue)}` : '', s.maxValue !== null ? `≤ ${Number(s.maxValue)}` : ''].filter(Boolean).join(' y ') || '—';
  return (
    <Sheet open onClose={onClose} wide title={o ? `Orden ${o.number}` : 'Orden'} description={o ? `${o.productName} · fórmula ${o.bomCode} v${o.bomVersion}` : undefined}
      footer={o && <>
        {o.status === 'draft' && can('manufacturing.order.write') && <Button onClick={() => void run(() => post(`/manufacturing/orders/${id}/release`), 'Orden liberada a planta')}>Liberar</Button>}
        {o.status === 'released' && can('manufacturing.order.post') && !close && <Button onClick={() => setClose({ actualQty: String(Number(o.plannedQty)), completedDate: today(), lotCode: '', lotExpiry: '', lines: {} })}>Cerrar orden…</Button>}
        {['draft', 'released'].includes(o.status) && can('manufacturing.order.write') && <Button variant="danger" onClick={() => { if (confirm('¿Anular esta orden? No ha movido inventario.')) void run(() => post(`/manufacturing/orders/${id}/cancel`), 'Orden anulada'); }}>Anular</Button>}
        {o.status === 'posted' && can('manufacturing.order.post') && <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la reversión (el lote sale del inventario y los insumos regresan)'); if (reason && reason.length >= 3) void run(() => post(`/manufacturing/orders/${id}/void`, { reason }), 'Orden reversada'); }}>Reversar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!o ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap gap-2"><Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label}</Badge>{o.quality.length > 0 && <Badge tone={QC_STATUS[o.qcStatus]?.tone}>{QC_STATUS[o.qcStatus]?.label}</Badge>}</div>
          <dl className="grid grid-cols-4 gap-3 text-base">
            <div><dt className="text-sm text-ink-soft">Planificado</dt><dd className="num">{fmtQty(o.plannedQty)} {o.uom}</dd></div>
            <div><dt className="text-sm text-ink-soft">Fecha</dt><dd>{fmtDate(o.plannedDate)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Bodega de insumos</dt><dd>{wh(o.sourceWarehouseId)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Bodega de destino</dt><dd>{wh(o.outputWarehouseId)}</dd></div>
          </dl>
          {o.status === 'draft' && can('manufacturing.order.write') && <QtyEditor order={o} onSave={(plannedQty) => run(() => put(`/manufacturing/orders/${id}`, { plannedQty, sourceWarehouseId: o.sourceWarehouseId, outputWarehouseId: o.outputWarehouseId, plannedDate: o.plannedDate, notes: o.notes }), 'Cantidades recalculadas')} />}
          {!!shortages.data?.length && <Alert tone="warn">Faltan insumos en {wh(o.sourceWarehouseId)}: {shortages.data.map((s) => `${s.componentName} ${fmtQty(s.shortage)} ${s.uom}`).join(' · ')}</Alert>}
          {o.status === 'voided' && <Alert tone="warn">Reversada: {o.voidReason}</Alert>}
          {o.qcStatus === 'waived' && <Alert tone="warn">Dispensa de calidad: {o.qcWaiverReason}</Alert>}

          <Section title="Insumos">
            <DataTable rows={o.lines} columns={[
              { key: 'c', header: 'Componente', cell: (l) => <>{l.componentName} {l.kind === 'packaging' && <Badge>Envase</Badge>}</> },
              { key: 't', header: 'Teórico', cell: (l) => fmtQty(l.theoreticalQty), align: 'right' },
              { key: 'p', header: 'Con merma', cell: (l) => `${fmtQty(l.plannedQty)} ${l.uom}`, align: 'right' },
              { key: 'a', header: 'Real', cell: (l) => (close ? <Input aria-label={`Consumo real de ${l.componentName}`} className="num h-8 w-28 text-right" placeholder={String(Number(l.plannedQty))} value={close.lines[l.id] ?? ''}
                onChange={(e) => setClose({ ...close, lines: { ...close.lines, [l.id]: e.target.value.replace(',', '.') } })} /> : fmtQty(l.actualQty)), align: 'right' },
              { key: 'l', header: 'Lotes', cell: (l) => l.lots.map((x) => `${x.lotCode} (${fmtQty(x.qty)})`).join(', ') || '—' },
              { key: 'k', header: 'Costo', cell: (l) => fmtMoney(l.cost), align: 'right' },
            ]} />
          </Section>

          {o.quality.length > 0 && (
            <Section title="Control de calidad">
              <DataTable rows={o.quality} columns={[
                { key: 'p', header: 'Parámetro', cell: (s) => <>{s.parameter}{!s.required && <span className="text-sm text-ink-faint"> (opcional)</span>}</> },
                { key: 'r', header: 'Rango', cell: (s) => `${range(s)} ${s.unit ?? ''}` },
                { key: 'v', header: 'Resultado', cell: (s) => (o.status === 'released' && can('manufacturing.quality.write')
                  ? <Input aria-label={`Resultado de ${s.parameter}`} className="num h-8 w-28 text-right" value={values[s.id] ?? (s.result ? String(Number(s.result.value)) : '')} onChange={(e) => setValues({ ...values, [s.id]: e.target.value.replace(',', '.') })} />
                  : s.result ? String(Number(s.result.value)) : '—'), align: 'right' },
                { key: 'ok', header: '', cell: (s) => s.result && <Badge tone={s.result.passed ? 'ok' : 'danger'}>{s.result.passed ? 'Conforme' : 'Fuera de rango'}</Badge>, className: 'w-32' },
              ]} />
              {o.status === 'released' && (
                <div className="mt-2 flex gap-2">
                  {can('manufacturing.quality.write') && <Button size="sm" variant="secondary" disabled={!Object.values(values).some(Boolean)} onClick={async () => {
                    if (await run(() => post(`/manufacturing/orders/${id}/quality`, { results: Object.entries(values).filter(([, v]) => v !== '').map(([specId, value]) => ({ specId, value })) }), 'Resultados registrados')) setValues({});
                  }}>Registrar resultados</Button>}
                  {can('manufacturing.quality.waive') && o.qcStatus !== 'passed' && <Button size="sm" variant="ghost" onClick={() => { const reason = prompt('Motivo de la dispensa de calidad'); if (reason && reason.length >= 3) void run(() => post(`/manufacturing/orders/${id}/quality/waive`, { reason }), 'Dispensa registrada'); }}>Dispensar</Button>}
                </div>
              )}
            </Section>
          )}

          {close && (
            <Section title="Cierre de la orden">
              <p className="mb-2 text-sm text-ink-soft">Ajuste arriba el consumo real si difiere de la fórmula. El lote se genera automáticamente si lo deja vacío.</p>
              <div className="grid grid-cols-4 gap-3">
                <Field label={`Cantidad obtenida (${o.uom})`}>{(p) => <Input {...p} className="num" value={close.actualQty} onChange={(e) => setClose({ ...close, actualQty: e.target.value.replace(',', '.') })} />}</Field>
                <Field label="Fecha de cierre">{(p) => <Input {...p} type="date" value={close.completedDate} onChange={(e) => setClose({ ...close, completedDate: e.target.value })} />}</Field>
                <Field label="Lote">{(p) => <Input {...p} placeholder="Automático" value={close.lotCode} onChange={(e) => setClose({ ...close, lotCode: e.target.value.toUpperCase() })} />}</Field>
                <Field label="Vencimiento">{(p) => <Input {...p} type="date" value={close.lotExpiry} onChange={(e) => setClose({ ...close, lotExpiry: e.target.value })} />}</Field>
              </div>
              <div className="mt-3 flex gap-2">
                <Button onClick={async () => {
                  const ok = await run(() => post(`/manufacturing/orders/${id}/complete`, { actualQty: close.actualQty, completedDate: close.completedDate, lotCode: close.lotCode || null, lotExpiry: close.lotExpiry || null,
                    lines: Object.entries(close.lines).filter(([, v]) => v !== '').map(([lineId, actualQty]) => ({ lineId, actualQty })) }), 'Orden cerrada: lote ingresado a bodega');
                  if (ok) setClose(null);
                }}>Confirmar cierre</Button>
                <Button variant="ghost" onClick={() => setClose(null)}>Cancelar</Button>
              </div>
            </Section>
          )}

          {o.totalCost !== null && (
            <Section title="Costo real del lote">
              <dl className="grid grid-cols-4 gap-3 text-base">
                <div><dt className="text-sm text-ink-soft">Lote</dt><dd className="num font-medium"><Link className="text-primary hover:underline" href={`/manufacturing/trace?productId=${o.productId}&lot=${encodeURIComponent(o.lotCode ?? '')}`}>{o.lotCode ?? '—'}</Link>{o.lotExpiry && <span className="text-sm text-ink-soft"> · vence {fmtDate(o.lotExpiry)}</span>}</dd></div>
                <div><dt className="text-sm text-ink-soft">Obtenido</dt><dd className="num">{fmtQty(o.actualQty)} {o.uom}</dd></div>
                <div><dt className="text-sm text-ink-soft">Rendimiento</dt><dd className="num">{fmtQty(o.yieldPct)} %</dd></div>
                <div><dt className="text-sm text-ink-soft">Cerrada</dt><dd>{fmtDate(o.completedDate)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Materiales y envases</dt><dd className="num">{fmtMoney(o.materialsCost)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Mano de obra</dt><dd className="num">{fmtMoney(o.laborCost)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Indirectos</dt><dd className="num">{fmtMoney(o.overheadCost)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Total · unitario</dt><dd className="num font-medium">{fmtMoney(o.totalCost)} · {fmtCost(o.unitCost)}</dd></div>
              </dl>
            </Section>
          )}
          {['posted', 'voided'].includes(o.status) && <EntriesPanel sourceId={o.id} />}
        </div>
      )}
    </Sheet>
  );
}

function QtyEditor({ order, onSave }: { order: Order; onSave(qty: string): Promise<boolean> }) {
  const [qty, setQty] = useState(String(Number(order.plannedQty)));
  return (
    <div className="flex items-end gap-2">
      <Field label={`Cantidad planificada (${order.uom})`}>{(p) => <Input {...p} className="num w-40" value={qty} onChange={(e) => setQty(e.target.value.replace(',', '.'))} />}</Field>
      <Button variant="secondary" disabled={Number(qty) <= 0 || Number(qty) === Number(order.plannedQty)} onClick={() => void onSave(qty)}>Recalcular insumos</Button>
    </div>
  );
}
