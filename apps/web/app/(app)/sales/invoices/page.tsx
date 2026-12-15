'use client';
import { HistorySection } from '@/components/audit-timeline';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mic, Plus, Printer } from 'lucide-react';
import { DictationSheet } from '@/components/dictation';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DebitNoteSheet } from '@/components/debit-note-sheet';
import { DocStatus } from '@/components/doc-status';
import { EdocPanel } from '@/components/edoc-panel';
import { EntriesPanel } from '@/components/entries-panel';
import { emptySalesLine, fromApiSalesLine, type SalesLine, SalesLinesEditor, toApiSalesLine } from '@/components/sales-lines';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { type Column, DataTable } from '@/components/ui/table';
import { exportToExcel, inRange, ListToolbar, matchesText, useListView } from '@/components/list-tools';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile, post, put } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface Row { id: string; number: string | null; docDate: string; dueDate: string; status: string; total: string; balance: string; paymentStatus: string; paymentMethod: string; customerName: string }
interface Invoice {
  id: string; number: string | null; customerId: string; customerName: string; customerIdNumber: string; branchId: string; warehouseId: string | null; docDate: string; dueDate: string; status: string;
  paymentMethod: string; paymentTermsDays: number; subtotal: string; discount: string; taxTotal: string; total: string; balance: string; paidAmount: string; creditedAmount: string; debitedAmount?: string; paymentStatus: string;
  costTotal: string; voidReason: string | null; orderId: string | null; notes: string | null;
  lines: Array<{ id: string; productId: string | null; code: string | null; description: string; uomId: string | null; qty: string; unitPrice: string; discountPct: string; taxIds: string[]; subtotal: string; qtyCredited: string; orderLineId: string | null; deliveryLineId: string | null }>;
  taxes: Array<{ code: string; base: string; amount: string }>;
}
const METHODS = ['credit', 'cash', 'transfer', 'card', 'check', 'other'];

const STATUS_FILTER = [
  { value: 'posted', label: 'Emitidas' }, { value: 'draft', label: 'Borradores' }, { value: 'voided', label: 'Anuladas' },
  { value: 'open', label: 'Por cobrar' }, { value: 'overdue', label: 'Vencidas' }, { value: 'paid', label: 'Cobradas' },
];

function InvoicesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dictating, setDictating] = useState(false);
  const qc = useQueryClient();
  const view = useListView('sales.invoices', ['status']);
  const q = useQuery({ queryKey: ['sales-invoices'], queryFn: () => get<Row[]>('/sales/invoices') });
  const now = today();
  const f = view.state;
  const rows = (q.data ?? []).filter((r) => matchesText(f.q ?? '', r.number, r.customerName) && inRange(r.docDate, f.from, f.to) && (
    !f.status || (f.status === 'open' ? r.status === 'posted' && r.paymentStatus !== 'paid'
      : f.status === 'overdue' ? r.status === 'posted' && r.paymentStatus !== 'paid' && r.dueDate < now
        : f.status === 'paid' ? r.status === 'posted' && r.paymentStatus === 'paid' : r.status === f.status)));
  const total = rows.filter((r) => r.status === 'posted').reduce((a, r) => a + Number(r.total), 0);
  const columns: Column<Row>[] = [
    { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'Borrador'}</span>, className: 'w-44', exportAs: { value: (r) => r.number ?? 'Borrador' } },
    { key: 'c', header: 'Cliente', cell: (r) => r.customerName, exportAs: { value: (r) => r.customerName } },
    { key: 'd', header: 'Emisión', cell: (r) => <span className="num">{formatDate(r.docDate)}</span>, exportAs: { type: 'date', value: (r) => formatDate(r.docDate) } },
    { key: 'v', header: 'Vence', cell: (r) => <span className={cn('num', r.status === 'posted' && r.paymentStatus !== 'paid' && r.dueDate < now && 'font-medium text-danger')}>{formatDate(r.dueDate)}</span>,
      exportAs: { type: 'date', value: (r) => formatDate(r.dueDate) } },
    { key: 't', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right', exportAs: { type: 'money', value: (r) => Number(r.total) } },
    { key: 'b', header: 'Saldo', cell: (r) => fmtMoney(r.balance), align: 'right', exportAs: { type: 'money', value: (r) => Number(r.balance) } },
    { key: 'p', header: 'Cobro', cell: (r) => (r.status === 'posted' ? <DocStatus status={r.paymentStatus} /> : null), className: 'w-28' },
    { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status === 'posted' ? 'issued' : r.status} />, className: 'w-32', exportAs: { value: (r) => (r.status === 'posted' ? 'Emitida' : r.status === 'draft' ? 'Borrador' : 'Anulada') } },
  ];
  return (
    <>
      <PageHeader title="Facturas de venta" description="Al emitir, en una sola operación: número fiscal, salida de stock, cuenta por cobrar y comprobante electrónico al SRI."
        actions={can('sales.invoice.write') && <span className="flex gap-2">
          {can('assistant.chat.use') && <Button variant="secondary" onClick={() => setDictating(true)}><Mic className="size-4" />Dictar</Button>}
          <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva factura</Button>
        </span>} />
      <ListToolbar view={view} placeholder="Número o cliente" dates="Emisión" filters={[{ key: 'status', label: 'Estado', options: STATUS_FILTER }]} selected={picked.size}
        onClear={() => setPicked(new Set())} onExport={() => void exportToExcel('Facturas de venta', columns, picked.size ? rows.filter((r) => picked.has(r.id)) : rows)}>
        {view.active && <span className="num text-sm text-ink-soft">{rows.length} facturas · $ {fmtMoney(String(total))}</span>}
      </ListToolbar>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={(r) => setSel(r.id)} selectedId={sel} selection={{ selected: picked, onChange: setPicked }}
          empty={<EmptyState title={view.active ? 'Ninguna factura coincide' : 'Sin facturas de venta'}>{view.active ? 'Cambie la búsqueda o quite los filtros.' : undefined}</EmptyState>} columns={columns} />
      )}
      {sel && <InvoiceSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
      <DictationSheet open={dictating} onClose={() => setDictating(false)} onCreated={(id) => { setDictating(false); void qc.invalidateQueries({ queryKey: ['sales-invoices'] }); setSel(id); }} />
    </>
  );
}
export default function Page() { return <Suspense><InvoicesPage /></Suspense>; }

function InvoiceSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const t = useTranslations('payMethod');
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const errorText = useErrorText();
  const customers = useCustomers();
  const warehouses = useWarehouses();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const doc = useQuery({ queryKey: ['sales-invoice', id], queryFn: () => get<Invoice>(`/sales/invoices/${id}`), enabled: !!id });
  const [h, setH] = useState({ customerId: '', branchId: '', warehouseId: '', docDate: today(), paymentMethod: 'credit', paymentTermsDays: '' });
  const [lines, setLines] = useState<SalesLine[]>([emptySalesLine()]);
  const [loaded, setLoaded] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [credit, setCredit] = useState(false);
  const [debit, setDebit] = useState(false);
  const d = doc.data;
  if (d && loaded !== `${d.id}:${d.status}:${d.total}`) {
    setH({ customerId: d.customerId, branchId: d.branchId, warehouseId: d.warehouseId ?? '', docDate: d.docDate, paymentMethod: d.paymentMethod, paymentTermsDays: String(d.paymentTermsDays) });
    setLines(d.lines.map((l) => fromApiSalesLine({ ...l, productName: l.description })));
    setLoaded(`${d.id}:${d.status}:${d.total}`);
  }
  if (!h.branchId && branches.data?.length) setH({ ...h, branchId: branches.data[0]!.id });
  if (!h.warehouseId && warehouses.data?.length) setH({ ...h, warehouseId: warehouses.data[0]!.id });
  const draft = !d || d.status === 'draft';
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['sales-invoices'] }); await qc.invalidateQueries({ queryKey: ['sales-invoice', id] }); await qc.invalidateQueries({ queryKey: ['edoc-for'] }); };
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await refresh(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const body = () => ({ ...h, warehouseId: h.warehouseId || null, paymentTermsDays: h.paymentTermsDays === '' ? undefined : Number(h.paymentTermsDays), orderId: d?.orderId ?? null,
    paymentMethod: h.paymentMethod, lines: lines.filter((l) => l.productId || l.description).map(toApiSalesLine) });
  const save = (issue: boolean) => run(async () => {
    const r = id ? await put<Invoice>(`/sales/invoices/${id}`, body()) : await post<Invoice>('/sales/invoices', body());
    if (issue) {
      const i = await post<Invoice>(`/sales/invoices/${r.id}/issue`);
      toast(`Factura ${i.number} emitida: se envía al SRI en segundo plano`);
    } else toast('Borrador guardado');
    if (!id) onSaved(r.id);
  });
  if (id && !d) return <Sheet open onClose={onClose} title="Factura"><Spinner /></Sheet>;
  const footer = draft
    ? <>{can('sales.invoice.write') && <Button variant="secondary" onClick={() => save(false)}>Guardar borrador</Button>}{can('sales.invoice.post') && <Button onClick={() => save(true)}>Emitir factura</Button>}</>
    : d?.status === 'posted' ? <>
      {can('sales.invoice.post') && <VoidButton onVoid={(reason) => run(() => post(`/sales/invoices/${id}/void`, { reason }).then(() => toast('Factura anulada en el ERP')))} />}
      <Button variant="ghost" onClick={() => void openFile(`/records/sales.invoice/${id}/print`)}><Printer className="size-4" />Imprimir</Button>
      {can('sales.invoice.post') && <Button variant="secondary" onClick={() => setCredit(true)}>Nota de crédito</Button>}
      {can('sales.invoice.post') && <Button variant="secondary" onClick={() => setDebit(true)}>Nota de débito</Button>}
      {can('ec.waybill.write') && <Button variant="ghost" onClick={() => router.push(`/ec/waybills?invoice=${id}`)}>Guía de remisión</Button>}
      {Number(d.balance) > 0 && can('sales.collection.write') && <Button onClick={() => router.push(`/sales/collections?customer=${d.customerId}`)}>Registrar cobro</Button>}
    </> : undefined;
  return (
    <Sheet open onClose={onClose} wide title={d ? `Factura ${d.number ?? '(borrador)'}` : 'Nueva factura de venta'}
      description={d ? `${d.customerName} · ${d.customerIdNumber}${d.voidReason ? ` · Anulada: ${d.voidReason}` : ''}` : undefined} footer={footer}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {d && d.status !== 'draft' && <EdocPanel sourceId={d.id} />}
      {d && <div className="mb-3 flex gap-2"><DocStatus status={d.status === 'posted' ? 'issued' : d.status} />{d.status === 'posted' && <DocStatus status={d.paymentStatus} />}</div>}
      <fieldset disabled={!draft} className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Cliente" className="col-span-2">{(p) => <Select {...p} value={h.customerId} onChange={(e) => setH({ ...h, customerId: e.target.value })}><option value="">Seleccione…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName} · {c.idNumber}</option>)}</Select>}</Field>
          <Field label="Emisión">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
          <Field label="Forma de pago">{(p) => <Select {...p} value={h.paymentMethod} onChange={(e) => setH({ ...h, paymentMethod: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</Select>}</Field>
          <Field label="Sucursal (serie)">{(p) => <Select {...p} value={h.branchId} onChange={(e) => setH({ ...h, branchId: e.target.value })}>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Select>}</Field>
          <Field label="Bodega">{(p) => <Select {...p} value={h.warehouseId} onChange={(e) => setH({ ...h, warehouseId: e.target.value })}>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
          <Field label="Plazo (días)" hint="Vacío = el del cliente">{(p) => <Input {...p} className="num" value={h.paymentTermsDays} onChange={(e) => setH({ ...h, paymentTermsDays: e.target.value.replace(/\D/g, '') })} />}</Field>
        </div>
        {draft ? <SalesLinesEditor lines={lines} onChange={setLines} customerId={h.customerId} /> : (
          <>
            <DataTable rows={d!.lines} columns={[
              { key: 'c', header: 'Código', cell: (l) => <span className="num text-sm">{l.code ?? '—'}</span>, className: 'w-24' },
              { key: 'd', header: 'Descripción', cell: (l) => l.description },
              { key: 'q', header: 'Cantidad', cell: (l) => fmtQty(l.qty), align: 'right' },
              { key: 'p', header: 'Precio', cell: (l) => fmtMoney(l.unitPrice), align: 'right' },
              { key: 'n', header: 'Devuelto', cell: (l) => (Number(l.qtyCredited) ? fmtQty(l.qtyCredited) : '—'), align: 'right' },
              { key: 's', header: 'Subtotal', cell: (l) => fmtMoney(l.subtotal), align: 'right' },
            ]} />
            <dl className="num ml-auto grid grid-cols-[auto_8rem] gap-x-4 text-right">
              <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(d!.subtotal)}</dd>
              {d!.taxes.map((x) => <Fragment key={x.code}><dt className="text-ink-soft">{x.code} sobre {fmtMoney(x.base)}</dt><dd>{fmtMoney(x.amount)}</dd></Fragment>)}
              <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(d!.total)}</dd>
              {Number(d!.creditedAmount) > 0 && <><dt className="text-ink-soft">Notas de crédito</dt><dd>−{fmtMoney(d!.creditedAmount)}</dd></>}
              {Number(d!.debitedAmount ?? 0) > 0 && <><dt className="text-ink-soft">Notas de débito</dt><dd>+{fmtMoney(d!.debitedAmount!)}</dd></>}
              {Number(d!.paidAmount) > 0 && <><dt className="text-ink-soft">Cobrado</dt><dd>−{fmtMoney(d!.paidAmount)}</dd></>}
              <dt className="text-ink-soft">Saldo por cobrar</dt><dd>{fmtMoney(d!.balance)}</dd>
              {can('inventory.stock.read') && <><dt className="text-ink-soft">Costo de ventas</dt><dd>{fmtMoney(d!.costTotal)}</dd></>}
            </dl>
          </>
        )}
      </fieldset>
      {d && d.status !== 'draft' && <EntriesPanel sourceId={d.id} />}
      {d && <HistorySection table="sales.invoice" recordId={d.id} can={can('core.audit.read')} />}
      {debit && d && <DebitNoteSheet invoice={d} onClose={() => setDebit(false)} onDone={async () => { setDebit(false); await refresh(); }} />}
      {credit && d && <CreditNoteSheet invoice={d} onClose={() => setCredit(false)} onDone={async () => { setCredit(false); await refresh(); }} />}
    </Sheet>
  );
}

function CreditNoteSheet({ invoice, onClose, onDone }: { invoice: Invoice; onClose(): void; onDone(): Promise<void> }) {
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [h, setH] = useState({ docDate: today(), reason: '', returnStock: true });
  const [qty, setQty] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const lines = invoice.lines.filter((l) => Number(l.qty) > Number(l.qtyCredited));
  const submit = async () => {
    setError(null);
    try {
      const n = await post<{ number: string }>('/sales/credit-notes', { invoiceId: invoice.id, ...h, lines: lines.filter((l) => Number(qty[l.id]) > 0).map((l) => ({ invoiceLineId: l.id, qty: qty[l.id] })) });
      await qc.invalidateQueries({ queryKey: ['credit-notes'] });
      toast(`Nota de crédito ${n.number} emitida`);
      await onDone();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={`Nota de crédito sobre la factura ${invoice.number}`} description={invoice.customerName}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} disabled={h.reason.trim().length < 3 || !lines.some((l) => Number(qty[l.id]) > 0)}>Emitir nota de crédito</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-4 grid grid-cols-4 gap-3">
        <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
        <Field label="Motivo" className="col-span-3">{(p) => <Input {...p} placeholder="Ej.: devolución por producto dañado" value={h.reason} onChange={(e) => setH({ ...h, reason: e.target.value })} />}</Field>
      </div>
      <div className="mb-3"><Checkbox label="La mercadería regresa a la bodega (al costo con que salió)" checked={h.returnStock} onChange={(v) => setH({ ...h, returnStock: v })} /></div>
      <DataTable rows={lines} columns={[
        { key: 'd', header: 'Descripción', cell: (l) => l.description },
        { key: 'q', header: 'Facturado', cell: (l) => fmtQty(l.qty), align: 'right' },
        { key: 'c', header: 'Ya devuelto', cell: (l) => fmtQty(l.qtyCredited), align: 'right' },
        { key: 'p', header: 'Precio', cell: (l) => fmtMoney(l.unitPrice), align: 'right' },
        { key: 'n', header: 'Cantidad', cell: (l) => <Input aria-label={`Devolver ${l.description}`} className="num h-8 w-24 text-right" value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value.replace(',', '.') })} />, align: 'right', className: 'w-32' },
      ]} />
    </Sheet>
  );
}
