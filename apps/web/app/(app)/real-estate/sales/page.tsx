'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { SaleSheet } from '@/components/contract-sheets';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { CONTRACT_STATUS } from '@/lib/real-estate';
import { useSession } from '@/lib/session';
import { fmtDate } from '@/lib/verticals';

interface Row { id: string; number: string; propertyCode: string; propertyName: string; buyerName: string; contractDate: string; price: string; installments: number; annualRate: string; status: string }
function SalesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const q = useQuery({ queryKey: ['re-sales'], queryFn: () => get<Row[]>('/real-estate/sales') });
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  return (
    <>
      <PageHeader title="Ventas de inmuebles" description="Entrada y cuotas con amortización francesa (o cuotas iguales sin interés); cada cuota se factura en la corrida de cobranza."
        actions={can('real_estate.contract.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva venta</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin ventas" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-28' }, { key: 'd', header: 'Fecha', cell: (r) => fmtDate(r.contractDate), className: 'w-28' },
          { key: 'p', header: 'Propiedad', cell: (r) => `${r.propertyCode} · ${r.propertyName}` }, { key: 'b', header: 'Comprador', cell: (r) => r.buyerName },
          { key: 'v', header: 'Precio', cell: (r) => fmtMoney(r.price), align: 'right' }, { key: 'c', header: 'Plan', cell: (r) => `${r.installments} cuotas · ${Number(r.annualRate)} %` },
          { key: 's', header: 'Estado', cell: (r) => <Badge tone={CONTRACT_STATUS[r.status]?.tone}>{CONTRACT_STATUS[r.status]?.label}</Badge> },
        ]} />
      )}
      {sel && <SaleSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><SalesPage /></Suspense>; }
