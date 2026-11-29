'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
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
import { useCustomers } from '@/lib/sales';
import { useBankAccounts } from '@/lib/accounting';
import { EntriesPanel } from '@/components/entries-panel';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; number: string; docDate: string; method: string; reference: string | null; amount: string; unallocated: string; status: string; customerName: string; customerId: string }
interface OpenItems { invoices: Array<{ id: string; number: string; dueDate: string; balance: string }>; advances: Array<{ id: string; number: string; unallocated: string }>; openBalance: string }
const METHODS = ['transfer', 'cash', 'check', 'card', 'withholding', 'other'];

function CollectionsPage() {
  const t = useTranslations('payMethod');
  const { can } = useSession();
  const params = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const customers = useCustomers();
  const q = useQuery({ queryKey: ['collections'], queryFn: () => get<Row[]>('/sales/collections') });
  const [open, setOpen] = useState(!!params.get('customer'));
  const [sel, setSel] = useState<Row | null>(null);
  const [h, setH] = useState({ customerId: params.get('customer') ?? '', docDate: today(), method: 'transfer', reference: '', amount: '', bankAccountId: '' });
  const banks = useBankAccounts();
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const items = useQuery({ queryKey: ['ar-open-items', h.customerId], queryFn: () => get<OpenItems>(`/sales/customers/${h.customerId}/open-items`), enabled: !!h.customerId });
  const allocated = Object.values(alloc).reduce((a, v) => a + Number(v || 0), 0);
  const refresh = async () => { for (const k of ['collections', 'sales-invoices', 'ar-open-items', 'ar-aging', 'sales-invoice']) await qc.invalidateQueries({ queryKey: [k] }); };
  const create = async () => {
    setError(null);
    try {
      await post('/sales/collections', { ...h, reference: h.reference || null, bankAccountId: h.bankAccountId || null, allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount })) });
      await refresh();
      toast(Number(h.amount) > allocated ? `Cobro registrado; ${fmtMoney(Number(h.amount) - allocated)} queda como anticipo del cliente` : 'Cobro registrado');
      setOpen(false); setAlloc({});
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const payOldest = () => {
    let left = Number(h.amount || 0);
    const next: Record<string, string> = {};
    for (const i of items.data?.invoices ?? []) { const a = Math.min(left, Math.floor(Number(i.balance) * 100) / 100); if (a > 0) { next[i.id] = a.toFixed(2); left = Math.round((left - a) * 100) / 100; } }
    setAlloc(next);
  };
  return (
    <>
      <PageHeader title="Cobros" description="Registre lo cobrado y aplíquelo a las facturas. Lo no aplicado queda como anticipo del cliente; las retenciones que le hace el cliente también se registran aquí."
        actions={can('sales.collection.write') && <Button onClick={() => setOpen(true)}><Plus className="size-4" />Registrar cobro</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setSel} empty={<EmptyState title="Sin cobros registrados" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-32' },
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.docDate)}</span> },
          { key: 'c', header: 'Cliente', cell: (r) => r.customerName },
          { key: 'm', header: 'Forma', cell: (r) => `${t(r.method)}${r.reference ? ` · ${r.reference}` : ''}` },
          { key: 'a', header: 'Monto', cell: (r) => fmtMoney(r.amount), align: 'right' },
          { key: 'u', header: 'Anticipo sin aplicar', cell: (r) => (Number(r.unallocated) ? fmtMoney(r.unallocated) : '—'), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status} />, className: 'w-32' },
        ]} />
      )}
      {open && (
        <Sheet open onClose={() => setOpen(false)} wide title="Registrar cobro" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={create} disabled={!h.customerId || !Number(h.amount)}>Registrar cobro</Button></>}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          <div className="mb-4 grid grid-cols-5 gap-3">
            <Field label="Cliente" className="col-span-2">{(p) => <Select {...p} value={h.customerId} onChange={(e) => { setH({ ...h, customerId: e.target.value }); setAlloc({}); }}><option value="">Seleccione…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>}</Field>
            <Field label="Fecha">{(p) => <Input {...p} type="date" value={h.docDate} onChange={(e) => setH({ ...h, docDate: e.target.value })} />}</Field>
            <Field label="Forma de cobro">{(p) => <Select {...p} value={h.method} onChange={(e) => setH({ ...h, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</Select>}</Field>
            <Field label="Referencia">{(p) => <Input {...p} value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            {(banks.data?.length ?? 0) > 0 && h.method !== 'withholding' && <Field label="Ingresa a" className="col-span-2">{(p) => <Select {...p} value={h.bankAccountId} onChange={(e) => setH({ ...h, bankAccountId: e.target.value })}><option value="">Según forma de cobro</option>{banks.data!.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.kind === 'cash' ? 'Caja' : 'Banco'} · {b.name}</option>)}</Select>}</Field>}
            <Field label="Monto cobrado">{(p) => <Input {...p} className="num" value={h.amount} onChange={(e) => setH({ ...h, amount: e.target.value.replace(',', '.') })} />}</Field>
          </div>
          {h.customerId && (
            <Section title={`Aplicar a facturas (saldo total ${fmtMoney(items.data?.openBalance)})`} actions={<Button size="sm" variant="ghost" onClick={payOldest} disabled={!Number(h.amount)}>Aplicar a las más antiguas</Button>}>
              {!items.data?.invoices.length ? <p className="text-base text-ink-soft">El cliente no tiene facturas pendientes: todo quedará como anticipo.</p> : (
                <DataTable rows={items.data.invoices} columns={[
                  { key: 'n', header: 'Factura', cell: (i) => <span className="num">{i.number}</span> },
                  { key: 'v', header: 'Vence', cell: (i) => <span className="num">{formatDate(i.dueDate)}</span> },
                  { key: 'b', header: 'Saldo', cell: (i) => fmtMoney(i.balance), align: 'right' },
                  { key: 'a', header: 'Aplicar', cell: (i) => <Input aria-label={`Aplicar a ${i.number}`} className="num h-8 w-28 text-right" value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value.replace(',', '.') })} />, align: 'right', className: 'w-36' },
                ]} />
              )}
              <p className="num mt-2 text-right text-base">Aplicado {fmtMoney(allocated)} · Anticipo {fmtMoney(Math.max(0, Number(h.amount || 0) - allocated))}</p>
            </Section>
          )}
        </Sheet>
      )}
      {sel && <CollectionSheet row={sel} onClose={() => setSel(null)} onChanged={refresh} />}
    </>
  );
}
export default function Page() { return <Suspense><CollectionsPage /></Suspense>; }

function CollectionSheet({ row, onClose, onChanged }: { row: Row; onClose(): void; onChanged(): Promise<void> }) {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const c = useQuery({ queryKey: ['collection', row.id], queryFn: () => get<{ allocations: Array<{ id: string; invoiceNumber: string; amount: string; allocatedAt: string; voidedAt: string | null }>; unallocated: string; status: string }>(`/sales/collections/${row.id}`) });
  const items = useQuery({ queryKey: ['ar-open-items', row.customerId], queryFn: () => get<OpenItems>(`/sales/customers/${row.customerId}/open-items`), enabled: Number(row.unallocated) > 0 });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, msg: string) => { setError(null); try { await fn(); await onChanged(); await c.refetch(); toast(msg); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); } };
  return (
    <Sheet open onClose={onClose} wide title={`Cobro ${row.number}`} description={`${row.customerName} · ${fmtMoney(row.amount)}`}
      footer={c.data?.status === 'posted' && can('sales.collection.write') ? <VoidButton onVoid={(reason) => run(() => post(`/sales/collections/${row.id}/void`, { reason }), 'Cobro anulado; las facturas recuperan su saldo')} /> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <Section title="Aplicado a">
        <DataTable rows={c.data?.allocations ?? []} empty={<p className="p-3 text-ink-soft">Sin aplicar.</p>} columns={[
          { key: 'f', header: 'Factura', cell: (a) => <span className="num">{a.invoiceNumber}</span> }, { key: 'd', header: 'Fecha', cell: (a) => formatDate(a.allocatedAt) },
          { key: 'm', header: 'Monto', cell: (a) => fmtMoney(a.amount), align: 'right' }, { key: 'v', header: '', cell: (a) => (a.voidedAt ? <DocStatus status="voided" /> : null) },
        ]} />
      </Section>
      <EntriesPanel sourceId={row.id} />
      {c.data?.status === 'posted' && Number(c.data.unallocated) > 0 && (
        <div className="mt-4"><Section title={`Aplicar anticipo disponible (${fmtMoney(c.data.unallocated)})`}>
          {!items.data?.invoices.length ? <p className="text-ink-soft">Sin facturas pendientes de este cliente.</p> : <>
            {items.data.invoices.map((i) => (
              <div key={i.id} className="mb-2 grid grid-cols-[1fr_8rem] items-center gap-2">
                <span className="num">{i.number} · saldo {fmtMoney(i.balance)}</span>
                <Input aria-label={`Aplicar a ${i.number}`} className="num" value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value.replace(',', '.') })} />
              </div>
            ))}
            <Button onClick={() => run(() => post(`/sales/collections/${row.id}/apply`, { allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount })) }), 'Anticipo aplicado')}>Aplicar</Button>
          </>}
        </Section></div>
      )}
    </Sheet>
  );
}
