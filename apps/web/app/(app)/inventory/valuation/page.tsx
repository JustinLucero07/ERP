'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';

interface Row { productId: string; code: string; name: string; uom: string; method: string; qty: string; avgCost: string; value: string }

export default function ValuationPage() {
  const q = useQuery({ queryKey: ['valuation'], queryFn: () => get<{ items: Row[]; totalValue: string }>('/inventory/valuation') });
  return (
    <>
      <PageHeader title="Valorización del inventario" description="Cantidad y costo de cada producto a nivel de empresa. El total cuadra con la suma de los kardex." />
      {q.isLoading ? <Spinner /> : (
        <>
          <div className="mb-3 rounded-lg border border-line bg-surface px-4 py-3">
            <p className="text-sm text-ink-soft">Valor total del inventario</p>
            <p className="num text-2xl font-semibold tracking-tight">{fmtMoney(q.data?.totalValue)}</p>
          </div>
          <DataTable rows={(q.data?.items ?? []).map((r) => ({ ...r, id: r.productId }))} empty={<EmptyState title="Sin movimientos de inventario" />} columns={[
            { key: 'p', header: 'Producto', cell: (r) => <Link className="hover:underline" href={`/inventory/kardex?productId=${r.productId}`}><span className="num text-ink-soft">{r.code}</span> {r.name}</Link> },
            { key: 'm', header: 'Método', cell: (r) => (r.method === 'fifo' ? 'FIFO' : 'Promedio') },
            { key: 'q', header: 'Cantidad', cell: (r) => `${fmtQty(r.qty)} ${r.uom}`, align: 'right' },
            { key: 'c', header: 'Costo prom.', cell: (r) => fmtCost(r.avgCost), align: 'right' },
            { key: 'v', header: 'Valor', cell: (r) => fmtMoney(r.value), align: 'right' },
          ]} />
        </>
      )}
    </>
  );
}
