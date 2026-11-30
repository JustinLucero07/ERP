'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments';
import { RefractionGrid } from '@/components/clinic/fields';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post } from '@/lib/api';
import { LAB_STATUS, type LabOrder } from '@/lib/clinic';
import { fmtMoney } from '@/lib/format';
import { useWarehouses } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate, PAY_METHODS } from '@/lib/verticals';

function LabOrdersPage() {
  const params = useSearchParams();
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['lab-orders', { status }], queryFn: () => get<LabOrder[]>('/optics/lab-orders', { status: status || undefined }) });
  const [sel, setSel] = useState<string | null>(params.get('id'));
  return (
    <>
      <PageHeader title="Órdenes de laboratorio" description="Lentes y exámenes enviados a laboratorios externos: seguimiento, recepción, venta con abono y entrega. Se crean desde la ficha del paciente." />
      <div className="mb-3 w-64"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos los estados</option>{Object.entries(LAB_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(o) => setSel(o.id)} selectedId={sel} empty={<EmptyState title="Sin órdenes" />} columns={[
          { key: 'n', header: 'Número', cell: (o) => <span className="num font-medium">{o.number}</span>, className: 'w-36' },
          { key: 'd', header: 'Fecha', cell: (o) => fmtDate(o.orderDate), className: 'w-28' }, { key: 'p', header: 'Paciente', cell: (o) => o.patientName },
          { key: 'l', header: 'Laboratorio', cell: (o) => o.labName ?? '—' }, { key: 'e', header: 'Prometida', cell: (o) => fmtDate(o.dueDate), className: 'w-28' },
          { key: 'f', header: 'Factura', cell: (o) => <span className="num">{o.invoiceNumber ?? '—'}</span> },
          { key: 's', header: 'Estado', cell: (o) => <span className="flex gap-1"><Badge tone={LAB_STATUS[o.status]?.tone}>{LAB_STATUS[o.status]?.label}</Badge>{o.overdue && <Badge tone="danger">Atrasada</Badge>}</span> },
        ]} />
      )}
      {sel && <LabSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><LabOrdersPage /></Suspense>; }

function LabSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const warehouses = useWarehouses();
  const banks = useBankAccounts();
  const q = useQuery({ queryKey: ['lab-order', id], queryFn: () => get<LabOrder>(`/optics/lab-orders/${id}`) });
  const o = q.data;
  const [recv, setRecv] = useState<{ results: string; labCost: string } | null>(null);
  const [bill, setBill] = useState<{ warehouseId: string; lines: Array<{ productId: string; label: string; qty: string; unitPrice: string }>; method: string; amount: string; bankAccountId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['lab-order', id] }); await qc.invalidateQueries({ queryKey: ['lab-orders'] }); toast(ok); setRecv(null); setBill(null); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const next: Record<string, [string, string] | undefined> = { draft: ['sent', 'Enviar al laboratorio'], sent: ['received', 'Registrar recepción'], received: ['delivered', 'Entregar al paciente'] };
  return (
    <Sheet open onClose={onClose} wide title={o ? `Orden ${o.number}` : 'Orden'} description={o ? `${o.patientName} · ${o.kind === 'optical' ? 'Óptica' : 'Exámenes'}` : undefined}
      footer={o && can('optics.lab.write') && <>
        {next[o.status] && !recv && <Button onClick={() => (o.status === 'sent' ? setRecv({ results: '', labCost: '' }) : void run(() => post(`/optics/lab-orders/${id}/status`, { status: next[o.status]![0] }), 'Orden actualizada'))}>{next[o.status]![1]}</Button>}
        {['draft', 'sent', 'received'].includes(o.status) && <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la anulación'); if (reason) void run(() => post(`/optics/lab-orders/${id}/status`, { status: 'cancelled', reason }), 'Orden anulada'); }}>Anular</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!o ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <div className="flex gap-2"><Badge tone={LAB_STATUS[o.status]?.tone}>{LAB_STATUS[o.status]?.label}</Badge>{o.overdue && <Badge tone="danger">Atrasada</Badge>}{o.invoiceNumber && <Badge tone="primary">Factura {o.invoiceNumber}</Badge>}</div>
          <dl className="grid grid-cols-4 gap-3 text-base">
            <div><dt className="text-sm text-ink-soft">Paciente</dt><dd><Link className="text-primary hover:underline" href={`/optics/patients?id=${o.patientId}`}>{o.patientName}</Link></dd></div>
            <div><dt className="text-sm text-ink-soft">Laboratorio</dt><dd>{o.labName ?? '—'}</dd></div>
            <div><dt className="text-sm text-ink-soft">Fecha prometida</dt><dd>{fmtDate(o.dueDate)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Costo del laboratorio</dt><dd className="num">{fmtMoney(o.labCost)}</dd></div>
          </dl>
          <Section title="Ítems"><ul className="list-disc pl-5">{o.items.map((i, k) => <li key={k}>{i.description}</li>)}</ul>{o.instructions && <p className="mt-2 text-ink-soft">{o.instructions}</p>}</Section>
          {o.prescription?.optical && <Section title={`Receta ${o.prescription.number}`}><RefractionGrid value={o.prescription.optical} onChange={() => undefined} disabled /></Section>}
          {recv && (
            <Section title="Recepción del laboratorio">
              <div className="grid grid-cols-[10rem_1fr] gap-2">
                <Field label="Costo del laboratorio">{(p) => <Input {...p} className="num" value={recv.labCost} onChange={(e) => setRecv({ ...recv, labCost: e.target.value.replace(',', '.') })} />}</Field>
                <Field label="Resultados / observaciones">{(p) => <Textarea {...p} value={recv.results} onChange={(e) => setRecv({ ...recv, results: e.target.value })} />}</Field>
              </div>
              <Button className="mt-2" onClick={() => void run(() => post(`/optics/lab-orders/${id}/status`, { status: 'received', results: recv.results || null, labCost: recv.labCost || null }), 'Orden recibida')}>Confirmar recepción</Button>
            </Section>
          )}
          {o.results && <Section title="Resultados"><p className="whitespace-pre-wrap">{o.results}</p></Section>}
          {!o.invoiceId && o.status !== 'cancelled' && can('optics.billing.create') && !bill && (
            <Button variant="secondary" className="self-start" onClick={() => setBill({ warehouseId: warehouses.data?.[0]?.id ?? '', method: 'cash', amount: '', bankAccountId: '',
              lines: o.items.filter((i) => i.productId).map((i) => ({ productId: i.productId!, label: i.description, qty: '1', unitPrice: '' })).concat([{ productId: '', label: '', qty: '1', unitPrice: '' }]) })}>Vender con abono…</Button>
          )}
          {bill && (
            <Section title="Venta">
              <div className="flex flex-col gap-2">
                {bill.lines.map((l, i) => (
                  <div key={i} className="grid grid-cols-[1fr_6rem_8rem_auto] gap-2">
                    <ProductPicker ariaLabel="Producto" value={l.productId} label={l.label} onSelect={(p) => setBill({ ...bill, lines: bill.lines.map((x, j) => (j === i ? { ...x, productId: p.id, label: `${p.code} · ${p.name}` } : x)) })} />
                    <Input aria-label="Cantidad" className="num text-right" value={l.qty} onChange={(e) => setBill({ ...bill, lines: bill.lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)) })} />
                    <Input aria-label="Precio" placeholder="Precio de lista" className="num text-right" value={l.unitPrice} onChange={(e) => setBill({ ...bill, lines: bill.lines.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value.replace(',', '.') } : x)) })} />
                    <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setBill({ ...bill, lines: bill.lines.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                  </div>
                ))}
                <Button size="sm" variant="ghost" className="self-start" onClick={() => setBill({ ...bill, lines: [...bill.lines, { productId: '', label: '', qty: '1', unitPrice: '' }] })}>Agregar producto</Button>
                <div className="grid grid-cols-4 gap-2">
                  <Field label="Bodega">{(p) => <Select {...p} value={bill.warehouseId} onChange={(e) => setBill({ ...bill, warehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
                  <Field label="Abono">{(p) => <Input {...p} className="num" placeholder="0 = a crédito" value={bill.amount} onChange={(e) => setBill({ ...bill, amount: e.target.value.replace(',', '.') })} />}</Field>
                  <Field label="Forma de pago">{(p) => <Select {...p} value={bill.method} onChange={(e) => setBill({ ...bill, method: e.target.value })}>{['cash', 'card', 'transfer'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}</Field>
                  <Field label="Caja / banco">{(p) => <Select {...p} value={bill.bankAccountId} onChange={(e) => setBill({ ...bill, bankAccountId: e.target.value })}><option value="">Según forma de pago</option>{banks.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
                </div>
                <div className="flex gap-2">
                  <Button onClick={() => void run(() => post(`/optics/lab-orders/${id}/bill`, { warehouseId: bill.warehouseId || null, lines: bill.lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice || null })),
                    payment: Number(bill.amount) > 0 ? { method: bill.method, amount: bill.amount, bankAccountId: bill.bankAccountId || null } : null }), 'Venta facturada')}>Emitir factura</Button>
                  <Button variant="ghost" onClick={() => setBill(null)}>Cancelar</Button>
                </div>
              </div>
            </Section>
          )}
          <AttachmentsPanel entity="optics.lab_order" recordId={o.id} editable={can('optics.lab.write')} />
        </div>
      )}
    </Sheet>
  );
}
