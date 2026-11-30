'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate } from '@/lib/verticals';

interface Arrears { rows: Array<{ installmentId: string; contractKind: string; contractId: string; contract: string; party: string; property: string; seq: number; dueDate: string; invoiceNumber: string | null;
  balance: string; days: number; bucket: string; lateFeeInvoiced: boolean }>; totals: Record<string, string>; total: string }
const BUCKETS: Array<[string, string]> = [['d1_30', '1–30 días'], ['d31_60', '31–60'], ['d61_90', '61–90'], ['d90_plus', 'Más de 90']];

export default function CollectionPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [date, setDate] = useState(today());
  const [range, setRange] = useState({ from: `${today().slice(0, 4)}-01-01`, to: today() });
  const ar = useQuery({ queryKey: ['re-arrears', date], queryFn: () => get<Arrears>('/real-estate/reports/arrears', { asOf: date }) });
  const income = useQuery({ queryKey: ['re-income', range], enabled: can('real_estate.report.read'),
    queryFn: () => get<Array<{ propertyId: string; code: string; name: string; billed: string; collected: string; maintenanceCost: string; net: string }>>('/real-estate/reports/income', range) });
  const [error, setError] = useState<string | null>(null);
  const run = async (path: string, ok: (n: number) => string) => {
    setError(null);
    try {
      const r = await post<unknown[]>(path, { date });
      for (const k of ['re-arrears', 're-income', 're-lease', 're-sale', 're-occupancy']) await qc.invalidateQueries({ queryKey: [k] });
      toast(ok(r.length));
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <>
      <PageHeader title="Cobranza" description="Facture los cánones y cuotas vencidas (una sola vez cada una), cargue la mora y siga la cartera vencida por inquilino y comprador." />
      {error && <div className="mb-3 max-w-3xl"><Alert>{error}</Alert></div>}
      <div className="mb-5 flex items-end gap-2">
        <div><p className="mb-1 text-sm font-medium text-ink-soft">Fecha de corte</p><Input aria-label="Fecha de corte" type="date" className="w-44" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        {can('real_estate.billing.run') && <>
          <Button onClick={() => void run('/real-estate/billing/run', (n) => (n ? `${n} cuota(s) facturada(s)` : 'No hay cuotas por facturar'))}>Facturar cuotas vencidas</Button>
          <Button variant="secondary" onClick={() => void run('/real-estate/late-fees/run', (n) => (n ? `${n} recargo(s) por mora facturado(s)` : 'No hay mora por cargar'))}>Cargar mora</Button>
        </>}
      </div>
      <Section title="Cartera vencida">
        {ar.isLoading ? <Spinner /> : ar.data && <>
          <div className="mb-3 grid grid-cols-5 gap-3">
            {BUCKETS.map(([k, l]) => <div key={k} className="rounded-lg border border-line bg-surface p-3"><p className="text-sm text-ink-soft">{l}</p><p className="num text-lg font-semibold">{fmtMoney(ar.data.totals[k] ?? 0)}</p></div>)}
            <div className="rounded-lg border border-line bg-surface p-3"><p className="text-sm text-ink-soft">Total vencido</p><p className="num text-lg font-semibold text-danger">{fmtMoney(ar.data.total)}</p></div>
          </div>
          <DataTable rows={ar.data.rows.map((r) => ({ ...r, id: r.installmentId }))} empty={<EmptyState title="Sin cartera vencida" />} columns={[
            { key: 'p', header: 'Cliente', cell: (r) => r.party }, { key: 'c', header: 'Contrato', cell: (r) => <Link className="num text-primary hover:underline" href={`/real-estate/${r.contractKind === 'lease' ? 'leases' : 'sales'}?id=${r.contractId}`}>{r.contract}</Link> },
            { key: 'pr', header: 'Propiedad', cell: (r) => r.property }, { key: 's', header: 'Cuota', cell: (r) => r.seq, align: 'right' },
            { key: 'd', header: 'Venció', cell: (r) => fmtDate(r.dueDate) }, { key: 'i', header: 'Factura', cell: (r) => <span className="num">{r.invoiceNumber}</span> },
            { key: 'dy', header: 'Días', cell: (r) => <Badge tone={r.days > 60 ? 'danger' : 'warn'}>{r.days}</Badge>, align: 'right' },
            { key: 'b', header: 'Saldo', cell: (r) => fmtMoney(r.balance), align: 'right' }, { key: 'm', header: '', cell: (r) => r.lateFeeInvoiced && <Badge tone="warn">Mora cargada</Badge> },
          ]} />
        </>}
      </Section>
      {can('real_estate.report.read') && (
        <div className="mt-6"><Section title="Ingresos por propiedad">
          <div className="mb-2 flex gap-2"><Input aria-label="Desde" type="date" className="w-44" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><Input aria-label="Hasta" type="date" className="w-44" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
          <DataTable rows={(income.data ?? []).map((r) => ({ ...r, id: r.propertyId }))} empty={<EmptyState title="Sin ingresos en el período" />} columns={[
            { key: 'c', header: 'Propiedad', cell: (r) => `${r.code} · ${r.name}` }, { key: 'b', header: 'Facturado', cell: (r) => fmtMoney(r.billed), align: 'right' },
            { key: 'co', header: 'Cobrado', cell: (r) => fmtMoney(r.collected), align: 'right' }, { key: 'm', header: 'Mantenimiento', cell: (r) => fmtMoney(r.maintenanceCost), align: 'right' },
            { key: 'n', header: 'Neto cobrado', cell: (r) => <span className="font-medium">{fmtMoney(r.net)}</span>, align: 'right' },
          ]} />
        </Section></div>
      )}
    </>
  );
}
