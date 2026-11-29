'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSuppliers } from '@/lib/purchasing';
import { useBankAccounts } from '@/lib/accounting';
import { EntriesPanel } from '@/components/entries-panel';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string; docDate: string; method: string; reference: string | null; amount: string; unallocated: string; status: string; supplierName: string; supplierId: string }
interface OpenItems { invoices: Array<{ id: string; supplierNumber: string; dueDate: string; balance: string }>; advances: Array<{ id: string; number: string; unallocated: string }> }
const METHODS = ['transfer', 'cash', 'check', 'card', 'other'];

export default function PaymentsPage() {
  const t = useTranslations('payMethod');
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const suppliers = useSuppliers();
  const q = useQuery({ queryKey: ['payments'], queryFn: () => get<Row[]>('/purchasing/payments') });
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Row | null>(null);
  const [h, setH] = useState({ supplierId: '', docDate: today(), method: 'transfer', reference: '', amount: '', bankAccountId: '' });
  const banks = useBankAccounts();
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const items = useQuery({ queryKey: ['open-items', h.supplierId], queryFn: () => get<OpenItems>(`/purchasing/suppliers/${h.supplierId}/open-items`), enabled: !!h.supplierId });
  const allocated = Object.values(alloc).reduce((a, v) => a + Number(v || 0), 0);
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['payments'] }); await qc.invalidateQueries({ queryKey: ['invoices'] }); await qc.invalidateQueries({ queryKey: ['open-items'] }); };
  const create = async () => {
    setError(null);
    try {
      await post('/purchasing/payments', { ...h, reference: h.reference || null, bankAccountId: h.bankAccountId || null, allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount })) });
      await refresh();
      toast(Number(h.amount) > allocated ? `Pago registrado; ${fmtMoney(Number(h.amount) - allocated)} queda como anticipo` : 'Pago registrado');
      setOpen(false); setAlloc({});
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const payAll = () => {
    let left = Number(h.amount || 0);
    const next: Record<string, string> = {};
    for (const i of items.data?.invoices ?? []) { const a = Math.min(left, Number(i.balance)); if (a > 0) { next[i.id] = a.toFixed(2); left -= a; } }
    setAlloc(next);
  };
  return (
    <>
      <PageHeader title="Pagos a proveedores" description="Registre lo pagado y aplíquelo a las facturas. Lo que no se aplica queda como anticipo del proveedor."
        actions={can('purchasing.payment.write') && <Button onClick={() => setOpen(true)}><Plus className="size-4" />Registrar pago</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setSel} empty={<EmptyState title="Sin pagos registrados" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 's', header: 'Proveedor', cell: (r) => r.supplierName },
          { key: 'm', header: 'Forma', cell: (r) => `${t(r.method)}${r.reference ? ` · ${r.reference}` : ''}` },
          { key: 'a', header: 'Monto', cell: (r) => fmtMoney(r.amount), align: 'right' },
          { key: 'u', header: 'Anticipo sin aplicar', cell: (r) => (Number(r.unallocated) ? fmtMoney(r.unallocated) : '—'), align: 'right' },
          { key: 'st', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-32' },
        ]} />
      )}
      {open && (
        <Sheet open onClose={() => setOpen(false)} wide title="Registrar pago" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={create} disabled={!h.supplierId || !Number(h.amount)}>Registrar pago</Button></>}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="mb-4 grid grid-cols-5 gap-3">
            <Field label="Proveedor" className="col-span-2">{(p) => <Select {...p} value={h.supplierId} onChange={(e) => { setH({ ...h, supplierId: e.target.value }); setAlloc({}); }}><option value="">Seleccione…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.legalName}</option>)}</Select>}</Field>
            <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
            <Field label="Forma de pago">{(p) => <Select {...p} value={h.method} onChange={(e) => setH({ ...h, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</Select>}</Field>
            <Field label="Referencia">{(p) => <Input {...p} value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            {(banks.data?.length ?? 0) > 0 && <Field label="Sale de" className="col-span-2">{(p) => <Select {...p} value={h.bankAccountId} onChange={(e) => setH({ ...h, bankAccountId: e.target.value })}><option value="">Según forma de pago</option>{banks.data!.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.kind === 'cash' ? 'Caja' : 'Banco'} · {b.name}</option>)}</Select>}</Field>}
            <Field label="Monto pagado">{(p) => <Input {...p} className="num" value={h.amount} onChange={(e) => setH({ ...h, amount: e.target.value.replace(',', '.') })} />}</Field>
          </div>
          {h.supplierId && (
            <Section title="Aplicar a facturas" actions={<Button size="sm" variant="ghost" onClick={payAll} disabled={!Number(h.amount)}>Aplicar a las más antiguas</Button>}>
              {!items.data?.invoices.length ? <p className="text-base text-ink-soft">El proveedor no tiene facturas pendientes: todo el pago quedará como anticipo.</p> : (
                <DataTable rows={items.data.invoices} columns={[
                  { key: 'n', header: 'Factura', cell: (i) => <span className="num">{i.supplierNumber}</span> },
                  { key: 'v', header: 'Vence', cell: (i) => <span className="num">{formatDate(i.dueDate)}</span> },
                  { key: 'b', header: 'Saldo', cell: (i) => fmtMoney(i.balance), align: 'right' },
                  { key: 'a', header: 'Aplicar', cell: (i) => <Input aria-label={`Aplicar a ${i.supplierNumber}`} className="num h-8 w-28 text-right" value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value.replace(',', '.') })} />, align: 'right', className: 'w-36' },
                ]} />
              )}
              <p className="num mt-2 text-right text-base">Aplicado {fmtMoney(allocated)} · Anticipo {fmtMoney(Math.max(0, Number(h.amount || 0) - allocated))}</p>
            </Section>
          )}
        </Sheet>
      )}
      {sel && <PaymentSheet row={sel} onClose={() => setSel(null)} onChanged={refresh} />}
    </>
  );
}

function PaymentSheet({ row, onClose, onChanged }: { row: Row; onClose(): void; onChanged(): Promise<void> }) {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const p = useQuery({ queryKey: ['payment', row.id], queryFn: () => get<{ allocations: Array<{ id: string; supplierNumber: string; amount: string; allocatedAt: string; voidedAt: string | null }>; unallocated: string; status: string }>(`/purchasing/payments/${row.id}`) });
  const items = useQuery({ queryKey: ['open-items', row.supplierId], queryFn: () => get<OpenItems>(`/purchasing/suppliers/${row.supplierId}/open-items`), enabled: Number(row.unallocated) > 0 });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, msg: string) => { setError(null); try { await fn(); await onChanged(); await p.refetch(); toast(msg); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); } };
  return (
    <Sheet open onClose={onClose} wide title={`Pago ${row.number}`} description={`${row.supplierName} · ${fmtMoney(row.amount)}`}
      footer={p.data?.status === 'posted' && can('purchasing.payment.write') ? <VoidButton onVoid={(reason) => run(() => post(`/purchasing/payments/${row.id}/void`, { reason }), 'Pago anulado; las facturas recuperan su saldo')} /> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <Section title="Aplicado a">
        <DataTable rows={p.data?.allocations ?? []} empty={<p className="p-3 text-ink-soft">Sin aplicar.</p>} columns={[
          { key: 'f', header: 'Factura', cell: (a) => a.supplierNumber }, { key: 'd', header: 'Fecha', cell: (a) => formatDate(a.allocatedAt) },
          { key: 'm', header: 'Monto', cell: (a) => fmtMoney(a.amount), align: 'right' }, { key: 'v', header: '', cell: (a) => (a.voidedAt ? <DocStatus status="voided" /> : null) },
        ]} />
      </Section>
      <EntriesPanel sourceId={row.id} />
      {p.data?.status === 'posted' && Number(p.data.unallocated) > 0 && (
        <div className="mt-4"><Section title={`Aplicar anticipo disponible (${fmtMoney(p.data.unallocated)})`}>
          {!items.data?.invoices.length ? <p className="text-ink-soft">Sin facturas pendientes de este proveedor.</p> : <>
            {items.data.invoices.map((i) => (
              <div key={i.id} className="mb-2 grid grid-cols-[1fr_8rem_8rem] items-center gap-2">
                <span className="num">{i.supplierNumber} · saldo {fmtMoney(i.balance)}</span>
                <Input aria-label={`Aplicar a ${i.supplierNumber}`} className="num" value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value.replace(',', '.') })} />
              </div>
            ))}
            <Button onClick={() => run(() => post(`/purchasing/payments/${row.id}/apply`, { allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount })) }), 'Anticipo aplicado')}>Aplicar</Button>
          </>}
        </Section></div>
      )}
    </Sheet>
  );
}
