'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Input } from '@/components/ui/field';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { today } from '@/lib/inventory';
import { cn } from '@/lib/utils';

interface Report { rows: Array<{ customerId: string; customerName: string; visits: number; hours: string; revenue: string; supplies: string; labor: string; margin: string; marginPct: string | null }>; totals: { revenue: string; margin: string } }

export default function ProfitabilityPage() {
  const [r, setR] = useState({ from: `${today().slice(0, 4)}-01-01`, to: today() });
  const q = useQuery({ queryKey: ['fs-profit', r], queryFn: () => get<Report>('/field-services/reports/profitability', r) });
  return (
    <>
      <PageHeader title="Rentabilidad por cliente" description="Facturación de contratos y trabajos adicionales contra el costo real de las visitas realizadas (insumos + mano de obra)." />
      <div className="mb-3 flex gap-2"><Input aria-label="Desde" type="date" className="w-44" value={r.from} onChange={(e) => setR({ ...r, from: e.target.value })} /><Input aria-label="Hasta" type="date" className="w-44" value={r.to} onChange={(e) => setR({ ...r, to: e.target.value })} /></div>
      {q.isLoading ? <Spinner /> : (
        <>
          <DataTable rows={(q.data?.rows ?? []).map((x) => ({ ...x, id: x.customerId }))} empty={<EmptyState title="Sin movimiento en el período" />} columns={[
            { key: 'c', header: 'Cliente', cell: (x) => x.customerName }, { key: 'v', header: 'Visitas', cell: (x) => x.visits, align: 'right' },
            { key: 'h', header: 'Horas', cell: (x) => fmtQty(x.hours), align: 'right' }, { key: 'r', header: 'Facturado', cell: (x) => fmtMoney(x.revenue), align: 'right' },
            { key: 's', header: 'Insumos', cell: (x) => fmtMoney(x.supplies), align: 'right' }, { key: 'l', header: 'Mano de obra', cell: (x) => fmtMoney(x.labor), align: 'right' },
            { key: 'm', header: 'Margen', cell: (x) => <span className={cn('num font-medium', Number(x.margin) < 0 && 'text-danger')}>{fmtMoney(x.margin)}</span>, align: 'right' },
            { key: 'p', header: '%', cell: (x) => (x.marginPct === null ? '—' : `${x.marginPct} %`), align: 'right' },
          ]} />
          {q.data && q.data.rows.length > 0 && <p className="mt-3 text-right text-base">Facturado <span className="num font-medium">{fmtMoney(q.data.totals.revenue)}</span> · margen <span className="num font-medium">{fmtMoney(q.data.totals.margin)}</span></p>}
        </>
      )}
    </>
  );
}
