'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface Aging { asOf: string; totals: Record<string, string>; customers: Array<{ customerId: string; customerName: string; buckets: Record<string, string>; total: string; credit: string }> }
const BUCKETS: Array<[string, string]> = [['current', 'Por vencer'], ['d1_30', '1–30 días'], ['d31_60', '31–60 días'], ['d61_90', '61–90 días'], ['d90_plus', 'Más de 90']];
const KIND: Record<string, string> = { invoice: 'Factura', credit_note: 'Nota de crédito', collection: 'Cobro' };

export default function ReceivablesPage() {
  const [asOf, setAsOf] = useState(today());
  const [sel, setSel] = useState<string | null>(null);
  const customers = useCustomers();
  const q = useQuery({ queryKey: ['ar-aging', asOf], queryFn: () => get<Aging>('/sales/receivables', { asOf }) });
  const rows = (q.data?.customers ?? []).map((s) => ({ ...s, id: s.customerId }));
  return (
    <>
      <PageHeader title="Cuentas por cobrar" description="Cartera por días de vencimiento, saldos a favor de clientes (anticipos y notas de crédito) y condiciones comerciales de cada cliente." />
      <div className="mb-3 flex items-end gap-3">
        <div className="w-48"><Field label="Saldos al">{(p) => <Input {...p} type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />}</Field></div>
        <div className="w-80"><Field label="Condiciones comerciales de un cliente">{(p) => <Select {...p} value="" onChange={(e) => setSel(e.target.value || null)}><option value="">Elegir cliente…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>}</Field></div>
      </div>
      {q.isLoading ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-6 gap-2">
            {BUCKETS.map(([k, label]) => (
              <div key={k} className="rounded-lg border border-line bg-surface px-3 py-2">
                <p className="text-sm text-ink-soft">{label}</p>
                <p className={cn('num text-lg font-semibold', k !== 'current' && Number(q.data?.totals[k]) > 0 && 'text-danger')}>{fmtMoney(q.data?.totals[k])}</p>
              </div>
            ))}
            <div className="rounded-lg border border-ink bg-surface px-3 py-2"><p className="text-sm text-ink-soft">Total cartera</p><p className="num text-lg font-semibold">{fmtMoney(q.data?.totals.total)}</p></div>
          </div>
          <DataTable rows={rows} onRowClick={(r) => setSel(r.customerId)} empty={<EmptyState title="No hay cartera pendiente" />} columns={[
            { key: 's', header: 'Cliente', cell: (s) => s.customerName },
            ...BUCKETS.map(([k, label]) => ({ key: k, header: label, cell: (s: (typeof rows)[number]) => (Number(s.buckets[k]) ? fmtMoney(s.buckets[k]) : '—'), align: 'right' as const })),
            { key: 't', header: 'Total', cell: (s) => <span className="font-medium">{fmtMoney(s.total)}</span>, align: 'right' },
            { key: 'a', header: 'A favor', cell: (s) => (Number(s.credit) ? fmtMoney(s.credit) : '—'), align: 'right' },
          ]} />
        </>
      )}
      {sel && <CustomerSheet id={sel} name={customers.data?.find((c) => c.id === sel)?.legalName ?? ''} onClose={() => setSel(null)} />}
    </>
  );
}

function CustomerSheet({ id, name, onClose }: { id: string; name: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const profile = useQuery({ queryKey: ['customer-profile', id], queryFn: () => get<{ paymentTermsDays: number; creditLimit: string | null; priceListId: string | null; notes: string | null; openBalance: string }>(`/sales/customers/${id}`) });
  const lists = useQuery({ queryKey: ['price-lists'], queryFn: () => get<Array<{ id: string; code: string; name: string }>>('/sales/price-lists') });
  const st = useQuery({ queryKey: ['statement', id], queryFn: () => get<Array<{ id: string; date: string; ref: string; kind: string; debit: string; credit: string; balance: string }>>(`/sales/customers/${id}/statement`), enabled: can('sales.receivable.read') });
  const [f, setF] = useState<{ terms: string; limit: string; list: string; notes: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (profile.data && !f) setF({ terms: String(profile.data.paymentTermsDays), limit: profile.data.creditLimit ? String(Number(profile.data.creditLimit)) : '', list: profile.data.priceListId ?? '', notes: profile.data.notes ?? '' });
  const save = async () => {
    setError(null);
    try {
      await put(`/sales/customers/${id}`, { paymentTermsDays: Number(f!.terms || 0), creditLimit: f!.limit || null, priceListId: f!.list || null, notes: f!.notes || null });
      await qc.invalidateQueries({ queryKey: ['customer-profile', id] });
      toast('Condiciones comerciales guardadas');
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} wide title={name || 'Cliente'} description={profile.data ? `Saldo pendiente ${fmtMoney(profile.data.openBalance)}` : undefined}
      footer={can('sales.customer.write') ? <Button onClick={save} disabled={!f}>Guardar condiciones</Button> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <fieldset disabled={!can('sales.customer.write')} className="mb-5 grid grid-cols-3 gap-3">
          <Field label="Plazo de pago (días)">{(p) => <Input {...p} className="num" value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value.replace(/\D/g, '') })} />}</Field>
          <Field label="Cupo de crédito" hint="Vacío = sin límite">{(p) => <Input {...p} className="num" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value.replace(',', '.') })} />}</Field>
          <Field label="Lista de precios" hint="Vacío = lista general">{(p) => <Select {...p} value={f.list} onChange={(e) => setF({ ...f, list: e.target.value })}><option value="">Lista general</option>{lists.data?.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</Select>}</Field>
          <Field label="Notas" className="col-span-3">{(p) => <Input {...p} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
        </fieldset>
      )}
      <Section title="Estado de cuenta">
        <DataTable rows={st.data ?? []} empty={<p className="p-3 text-ink-soft">Sin movimientos.</p>} columns={[
          { key: 'd', header: 'Fecha', cell: (r) => <span className="num">{formatDate(r.date)}</span> },
          { key: 'k', header: 'Documento', cell: (r) => `${KIND[r.kind] ?? r.kind} ${r.ref}` },
          { key: 'db', header: 'Cargo', cell: (r) => (Number(r.debit) ? fmtMoney(r.debit) : ''), align: 'right' },
          { key: 'cr', header: 'Abono', cell: (r) => (Number(r.credit) ? fmtMoney(r.credit) : ''), align: 'right' },
          { key: 'b', header: 'Saldo', cell: (r) => fmtMoney(r.balance), align: 'right' },
        ]} />
      </Section>
    </Sheet>
  );
}
