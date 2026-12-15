'use client';
import { HistorySection } from '@/components/audit-timeline';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ScanLine, X } from 'lucide-react';
import { ElectronicImportSheet, type ImportResult } from '@/components/electronic-import';
import { useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { EdocPanel } from '@/components/edoc-panel';
import { EntriesPanel } from '@/components/entries-panel';
import { emptyPurchaseLine, type PurchaseLine, PurchaseLinesEditor, toApiPurchaseLine } from '@/components/purchase-lines';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { type Column, DataTable } from '@/components/ui/table';
import { exportToExcel, inRange, ListToolbar, matchesText, useListView } from '@/components/list-tools';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { type TaxOption, today } from '@/lib/inventory';
import { useSuppliers } from '@/lib/purchasing';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface Row { id: string; number: string | null; supplierNumber: string; docDate: string; dueDate: string; status: string; total: string; balance: string; paymentStatus: string; supplierName: string }
interface Invoice { id: string; number: string | null; docKind?: 'invoice' | 'purchase_settlement'; supplierId: string; supplierName: string; branchId: string; supplierNumber: string; authorization: string | null; docDate: string; dueDate: string; status: string; subtotal: string; taxTotal: string; total: string; balance: string; paymentStatus: string; voidReason: string | null;
  lines: Array<{ productId: string | null; description: string; uomId: string | null; qty: string; unitPrice: string; discountPct: string; taxId: string | null; receiptLineId: string | null; orderLineId: string | null; subtotal: string; supplierCode?: string | null }>;
  taxes: Array<{ code: string; base: string; amount: string }>; withholdingNumber: string | null; withholdingTotal: string;
  withholdings: Array<{ taxId: string; code: string; kind: string; rate: string; base: string; amount: string }>; payments: Array<{ number: string; docDate: string; amount: string; voided: string | null }> }

const STATUS_FILTER = [
  { value: 'posted', label: 'Contabilizadas' }, { value: 'draft', label: 'Borradores' }, { value: 'voided', label: 'Anuladas' },
  { value: 'open', label: 'Por pagar' }, { value: 'overdue', label: 'Vencidas' }, { value: 'paid', label: 'Pagadas' },
];

function InvoicesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<ImportResult | null>(null);
  const qc = useQueryClient();
  const view = useListView('purchasing.invoices', ['status']);
  const q = useQuery({ queryKey: ['invoices'], queryFn: () => get<Row[]>('/purchasing/invoices') });
  const now = today();
  const f = view.state;
  const rows = (q.data ?? []).filter((r) => matchesText(f.q ?? '', r.supplierNumber, r.supplierName, r.number) && inRange(r.docDate, f.from, f.to) && (
    !f.status || (f.status === 'open' ? r.status === 'posted' && r.paymentStatus !== 'paid'
      : f.status === 'overdue' ? r.status === 'posted' && r.paymentStatus !== 'paid' && r.dueDate < now
        : f.status === 'paid' ? r.status === 'posted' && r.paymentStatus === 'paid' : r.status === f.status)));
  const total = rows.filter((r) => r.status === 'posted').reduce((a, r) => a + Number(r.total), 0);
  const columns: Column<Row>[] = [
    { key: 'sn', header: 'Factura', cell: (r) => <span className="num font-medium">{r.supplierNumber}</span>, exportAs: { value: (r) => r.supplierNumber } },
    { key: 's', header: 'Proveedor', cell: (r) => r.supplierName, exportAs: { value: (r) => r.supplierName } },
    { key: 'd', header: 'Emisión', cell: (r) => <span className="num">{formatDate(r.docDate)}</span>, exportAs: { type: 'date', value: (r) => formatDate(r.docDate) } },
    { key: 'v', header: 'Vence', cell: (r) => <span className={cn('num', r.status === 'posted' && r.paymentStatus !== 'paid' && r.dueDate < now && 'font-medium text-danger')}>{formatDate(r.dueDate)}</span>,
      exportAs: { type: 'date', value: (r) => formatDate(r.dueDate) } },
    { key: 't', header: 'Total', cell: (r) => fmtMoney(r.total), align: 'right', exportAs: { type: 'money', value: (r) => Number(r.total) } },
    { key: 'b', header: 'Saldo', cell: (r) => fmtMoney(r.balance), align: 'right', exportAs: { type: 'money', value: (r) => Number(r.balance) } },
    { key: 'p', header: 'Pago', cell: (r) => (r.status === 'posted' ? <DocStatus status={r.paymentStatus} /> : null), className: 'w-28' },
    { key: 'st', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-36' },
  ];
  return (
    <>
      <PageHeader title="Facturas de proveedor" description="Registre las facturas recibidas. Generadas desde las recepciones, el sistema compara cantidades y precios con lo recibido (cruce de 3 vías)."
        actions={can('purchasing.invoice.write') && <span className="flex gap-2">
          <Button variant="secondary" onClick={() => setImporting(true)}><ScanLine className="size-4" />Desde el SRI</Button>
          <Button onClick={() => setSel('new')}><Plus className="size-4" />Registrar factura</Button>
        </span>} />
      {imported && (
        <div className="pop mb-3 rounded-lg border border-ok/40 bg-ok-wash p-3 text-sm" role="status">
          <div className="flex items-start gap-2">
            <p className="flex-1 font-medium text-ok">Borrador creado: {imported.supplier.name}{imported.supplier.created ? ' (proveedor nuevo)' : ''} · {imported.matched} de {imported.lines} líneas emparejadas con productos.</p>
            <button type="button" onClick={() => setImported(null)} aria-label="Cerrar" className="text-ink-faint hover:text-ink"><X className="size-4" /></button>
          </div>
          <ul className="mt-1 list-disc pl-5 text-ink-soft">{imported.warnings.map((w, i) => <li key={i} className={w.level === 'warn' ? 'text-warn' : ''}>{w.message}</li>)}</ul>
        </div>
      )}
      <ListToolbar view={view} placeholder="Número o proveedor" dates="Emisión" filters={[{ key: 'status', label: 'Estado', options: STATUS_FILTER }]} selected={picked.size}
        onClear={() => setPicked(new Set())} onExport={() => void exportToExcel('Facturas de proveedor', columns, picked.size ? rows.filter((r) => picked.has(r.id)) : rows)}>
        {view.active && <span className="num text-sm text-ink-soft">{rows.length} facturas · $ {fmtMoney(String(total))}</span>}
      </ListToolbar>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={(r) => setSel(r.id)} selectedId={sel === 'new' ? null : sel} selection={{ selected: picked, onChange: setPicked }}
          empty={<EmptyState title={view.active ? 'Ninguna factura coincide' : 'Sin facturas de proveedor'}>{view.active ? 'Cambie la búsqueda o quite los filtros.' : undefined}</EmptyState>} columns={columns} />
      )}
      {sel && <InvoiceSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
      <ElectronicImportSheet open={importing} onClose={() => setImporting(false)}
        onCreated={(r) => { setImporting(false); setImported(r); void qc.invalidateQueries({ queryKey: ['invoices'] }); setSel(r.invoiceId); }} />
    </>
  );
}
export default function Page() { return <Suspense><InvoicesPage /></Suspense>; }

function InvoiceSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const suppliers = useSuppliers();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const doc = useQuery({ queryKey: ['invoice', id], queryFn: () => get<Invoice>(`/purchasing/invoices/${id}`), enabled: !!id });
  const [h, setH] = useState({ docKind: 'invoice' as 'invoice' | 'purchase_settlement', supplierId: '', branchId: '', supplierNumber: '', authorization: '', docDate: today(), dueDate: '' });
  const [lines, setLines] = useState<PurchaseLine[]>([{ ...emptyPurchaseLine() }]);
  const [wh, setWh] = useState<Array<{ taxId: string; base: string }>>([]);
  const whTaxes = useQuery({ queryKey: ['taxes', 'withholding'], staleTime: 300_000,
    queryFn: async () => (await get<TaxOption[]>('/taxes', { active: true })).filter((t) => t.kind === 'withholding_income' || t.kind === 'withholding_vat') });
  const [picked, setPicked] = useState<string[]>([]);
  const [loaded, setLoaded] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const receipts = useQuery({ queryKey: ['receipts-to-invoice', h.supplierId], queryFn: () => get<Array<{ id: string; number: string; docDate: string; supplierName: string; total: string; status: string }>>('/purchasing/receipts', { status: 'posted' }), enabled: !id && !!h.supplierId });
  const d = doc.data;
  if (d && loaded !== `${d.id}:${d.status}:${d.total}`) {
    setH({ docKind: d.docKind ?? 'invoice', supplierId: d.supplierId, branchId: d.branchId, supplierNumber: d.supplierNumber, authorization: d.authorization ?? '', docDate: d.docDate, dueDate: d.dueDate });
    setLines(d.lines.map((l) => ({ productId: l.productId ?? '', label: l.description, description: l.description, uomId: l.uomId ?? '', uoms: l.uomId ? [{ uomId: l.uomId, code: '' }] : [],
      qty: String(Number(l.qty)), unitPrice: String(Number(l.unitPrice)), discountPct: Number(l.discountPct) ? String(Number(l.discountPct)) : '', taxId: l.taxId ?? '', receiptLineId: l.receiptLineId, orderLineId: l.orderLineId, supplierCode: l.supplierCode ?? null })));
    setWh(d.withholdings.map((w) => ({ taxId: w.taxId, base: '' })));
    setLoaded(`${d.id}:${d.status}:${d.total}`);
  }
  if (!h.branchId && branches.data?.length) setH({ ...h, branchId: branches.data[0]!.id });
  const draft = !d || d.status === 'draft';
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['invoices'] }); await qc.invalidateQueries({ queryKey: ['invoice', id] }); };
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await refresh(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  const body = () => ({ ...h, supplierNumber: h.docKind === 'purchase_settlement' ? null : h.supplierNumber, authorization: h.authorization || null, dueDate: h.dueDate || null, lines: lines.filter((l) => l.productId || l.description).map(toApiPurchaseLine),
    withholdings: wh.filter((w) => w.taxId).map((w) => ({ taxId: w.taxId, base: w.base || null })) });
  const fromReceipts = () => run(async () => {
    const r = await post<Invoice>('/purchasing/invoices/from-receipts', { receiptIds: picked, supplierNumber: h.supplierNumber, docDate: h.docDate, authorization: h.authorization || null });
    toast('Factura preparada desde las recepciones: revise precios y contabilice');
    onSaved(r.id);
  });
  const saveAndPost = (andPost: boolean) => run(async () => {
    const r = id ? await put<Invoice>(`/purchasing/invoices/${id}`, body()) : await post<Invoice>('/purchasing/invoices', body());
    if (andPost) {
      const p = await post<{ warnings: string[] }>(`/purchasing/invoices/${r.id}/post`);
      setWarnings(p.warnings);
      toast('Factura contabilizada: queda por pagar');
    } else toast('Borrador guardado');
    if (!id) onSaved(r.id);
  });
  if (id && !d) return <Sheet open onClose={onClose} title="Factura"><Spinner /></Sheet>;
  return (
    <Sheet open onClose={onClose} wide title={d ? `Factura ${d.supplierNumber}` : 'Registrar factura de proveedor'} description={d ? `${d.supplierName}${d.number ? ` · Registro ${d.number}` : ''}${d.voidReason ? ` · Anulada: ${d.voidReason}` : ''}` : undefined}
      footer={draft ? <>{can('purchasing.invoice.write') && <Button variant="secondary" onClick={() => saveAndPost(false)}>Guardar borrador</Button>}{can('purchasing.invoice.post') && <Button onClick={() => saveAndPost(true)}>Contabilizar</Button>}</>
        : d?.status === 'posted' && can('purchasing.invoice.post') ? <VoidButton onVoid={(reason) => run(() => post(`/purchasing/invoices/${id}/void`, { reason }))} /> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {warnings.length > 0 && <div className="mb-3"><Alert tone="warn">{warnings.join(' · ')}</Alert></div>}
      {(d?.withholdingNumber || (d?.docKind === 'purchase_settlement' && d.status !== 'draft')) && <EdocPanel sourceId={d.id} />}
      {d && <div className="mb-3 flex gap-2"><DocStatus status={d.status} />{d.status === 'posted' && <DocStatus status={d.paymentStatus} />}</div>}
      <fieldset disabled={!draft} className="flex flex-col gap-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Proveedor" className="col-span-2">{(p) => <Select {...p} value={h.supplierId} onChange={(e) => setH({ ...h, supplierId: e.target.value })}><option value="">Seleccione…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.legalName}</option>)}</Select>}</Field>
          <Field label="Documento" hint={h.docKind === 'purchase_settlement' ? 'La emite la empresa a quien vende sin RUC' : undefined}>{(p) => <Select {...p} value={h.docKind}
            onChange={(e) => setH({ ...h, docKind: e.target.value as typeof h.docKind })}><option value="invoice">Factura del proveedor</option><option value="purchase_settlement">Liquidación de compra</option></Select>}</Field>
          {h.docKind === 'invoice' ? <>
            <Field label="N.º de factura del proveedor" hint="Ej.: 001-002-000004521">{(p) => <Input {...p} className="num" value={h.supplierNumber} onChange={(e) => setH({ ...h, supplierNumber: e.target.value })} />}</Field>
            <Field label="Autorización (SRI)">{(p) => <Input {...p} className="num" value={h.authorization} onChange={(e) => setH({ ...h, authorization: e.target.value })} />}</Field>
          </> : <p className="col-span-2 self-end pb-2 text-sm text-ink-soft">{d?.status === 'posted' ? <>Liquidación <span className="num">{d.supplierNumber}</span>, emitida por la empresa</> : 'Se numera con la serie de la sucursal al contabilizarla y se envía al SRI.'}</p>}
          <Field label="Emisión">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
          <Field label="Vencimiento" hint="Vacío = según el plazo del proveedor">{(p) => <Input {...p} type="date" value={h.dueDate} onChange={(e) => setH({ ...h, dueDate: e.target.value })} />}</Field>
          <Field label="Sucursal">{(p) => <Select {...p} value={h.branchId} onChange={(e) => setH({ ...h, branchId: e.target.value })}>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        </div>
        {!id && h.supplierId && (receipts.data?.filter((r) => r.supplierName === suppliers.data?.find((s) => s.id === h.supplierId)?.legalName).length ?? 0) > 0 && (
          <div className="rounded-md border border-line p-3">
            <p className="mb-2 text-sm font-medium">Generar desde recepciones de este proveedor</p>
            <div className="flex flex-wrap gap-4">
              {receipts.data!.filter((r) => r.supplierName === suppliers.data?.find((s) => s.id === h.supplierId)?.legalName).map((r) => (
                <Checkbox key={r.id} label={`${r.number} · ${formatDate(r.docDate)} · ${fmtMoney(r.total)}`} checked={picked.includes(r.id)} onChange={(c) => setPicked(c ? [...picked, r.id] : picked.filter((x) => x !== r.id))} />
              ))}
            </div>
            <Button size="sm" className="mt-2" disabled={!picked.length || !h.supplierNumber} onClick={fromReceipts}>Preparar factura con lo recibido</Button>
          </div>
        )}
        {draft && <PurchaseLinesEditor lines={lines} onChange={setLines} freeText />}
        {draft && (whTaxes.data?.length ?? 0) > 0 && (
          <div className="rounded-md border border-line p-3">
            <p className="mb-1 text-sm font-medium">Retenciones que aplica la empresa</p>
            <p className="mb-2 text-sm text-ink-soft">Reducen lo que se paga al proveedor y generan el comprobante de retención. Base vacía = subtotal (renta) o IVA de la factura (retención de IVA).</p>
            {wh.map((w, i) => (
              <div key={i} className="mb-2 grid grid-cols-[1fr_9rem_auto] gap-2">
                <Select aria-label="Retención" value={w.taxId} onChange={(e) => setWh(wh.map((x, j) => (j === i ? { ...x, taxId: e.target.value } : x)))}>
                  <option value="">Seleccione…</option>{whTaxes.data!.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
                <Input aria-label="Base" placeholder="Base (opcional)" className="num" value={w.base} onChange={(e) => setWh(wh.map((x, j) => (j === i ? { ...x, base: e.target.value.replace(',', '.') } : x)))} />
                <Button size="sm" variant="ghost" onClick={() => setWh(wh.filter((_, j) => j !== i))}>Quitar</Button>
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setWh([...wh, { taxId: '', base: '' }])}>Agregar retención</Button>
          </div>
        )}
        {!draft && (
          <>
            <DataTable rows={d!.lines.map((l, i) => ({ ...l, id: String(i) }))} columns={[
              { key: 'd', header: 'Descripción', cell: (l) => l.description },
              { key: 'q', header: 'Cantidad', cell: (l) => Number(l.qty), align: 'right' },
              { key: 'p', header: 'Precio', cell: (l) => fmtMoney(l.unitPrice), align: 'right' },
              { key: 's', header: 'Subtotal', cell: (l) => fmtMoney(l.subtotal), align: 'right' },
            ]} />
            <dl className="num ml-auto grid grid-cols-[auto_8rem] gap-x-4 text-right">
              <dt className="text-ink-soft">Subtotal</dt><dd>{fmtMoney(d!.subtotal)}</dd>
              {d!.taxes.map((t) => <Fragment key={t.code}><dt className="text-ink-soft">{t.code} sobre {fmtMoney(t.base)}</dt><dd>{fmtMoney(t.amount)}</dd></Fragment>)}
              <dt className="font-semibold">Total</dt><dd className="font-semibold">{fmtMoney(d!.total)}</dd>
              {d!.withholdings.map((w) => <Fragment key={w.taxId}><dt className="text-ink-soft">Retención {w.code} ({Number(w.rate)} % de {fmtMoney(w.base)})</dt><dd>−{fmtMoney(w.amount)}</dd></Fragment>)}
              {d!.withholdingNumber && <><dt className="text-ink-soft">Comprobante de retención</dt><dd className="num">{d!.withholdingNumber}</dd></>}
              <dt className="text-ink-soft">Saldo por pagar</dt><dd>{fmtMoney(d!.balance)}</dd>
            </dl>
          </>
        )}
      </fieldset>
      {d && d.status !== 'draft' && <EntriesPanel sourceId={d.id} />}
      {d && <HistorySection table="purchasing.supplier_invoice" recordId={d.id} can={can('core.audit.read')} />}
    </Sheet>
  );
}
