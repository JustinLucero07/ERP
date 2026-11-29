'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Field, Input } from '@/components/ui/field';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { cn } from '@/lib/utils';

interface Aging { asOf: string; totals: Record<string, string>; suppliers: Array<{ supplierId: string; supplierName: string; buckets: Record<string, string>; total: string; advance: string }> }
const BUCKETS: Array<[string, string]> = [['current', 'Por vencer'], ['d1_30', '1–30 días'], ['d31_60', '31–60 días'], ['d61_90', '61–90 días'], ['d90_plus', 'Más de 90']];

export default function PayablesPage() {
  const [asOf, setAsOf] = useState(today());
  const q = useQuery({ queryKey: ['aging', asOf], queryFn: () => get<Aging>('/purchasing/payables', { asOf }) });
  const rows = (q.data?.suppliers ?? []).map((s) => ({ ...s, id: s.supplierId }));
  return (
    <>
      <PageHeader title="Cuentas por pagar" description="Saldos pendientes con proveedores agrupados por días de vencimiento, y anticipos entregados sin aplicar." />
      <div className="mb-3 w-48"><Field label="Saldos al">{(p) => <Input {...p} type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />}</Field></div>
      {q.isLoading ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-6 gap-2">
            {BUCKETS.map(([k, label]) => (
              <div key={k} className="rounded-lg border border-line bg-surface px-3 py-2">
                <p className="text-sm text-ink-soft">{label}</p>
                <p className={cn('num text-lg font-semibold', k !== 'current' && Number(q.data?.totals[k]) > 0 && 'text-danger')}>{fmtMoney(q.data?.totals[k])}</p>
              </div>
            ))}
            <div className="rounded-lg border border-ink bg-surface px-3 py-2"><p className="text-sm text-ink-soft">Total</p><p className="num text-lg font-semibold">{fmtMoney(q.data?.totals.total)}</p></div>
          </div>
          <DataTable rows={rows} empty={<EmptyState title="No hay saldos pendientes con proveedores" />} columns={[
            { key: 's', header: 'Proveedor', cell: (s) => <Link className="hover:underline" href={`/purchasing/invoices`}>{s.supplierName}</Link> },
            ...BUCKETS.map(([k, label]) => ({ key: k, header: label, cell: (s: (typeof rows)[number]) => (Number(s.buckets[k]) ? fmtMoney(s.buckets[k]) : '—'), align: 'right' as const })),
            { key: 't', header: 'Total', cell: (s) => <span className="font-medium">{fmtMoney(s.total)}</span>, align: 'right' },
            { key: 'a', header: 'Anticipos', cell: (s) => (Number(s.advance) ? fmtMoney(s.advance) : '—'), align: 'right' },
          ]} />
        </>
      )}
    </>
  );
}
