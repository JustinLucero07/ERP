'use client';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Input, Select } from '@/components/ui/field';
import { Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { formatDate } from '@/lib/utils';

interface Row { id: string; productId: string; productCode: string; productName: string; uom: string; warehouseName: string; lotCode: string | null; expiryDate: string | null; qty: string; reservedQty: string; avgCost: string | null }

function StockPage() {
  const params = useSearchParams();
  const warehouses = useWarehouses();
  const [warehouseId, setWarehouseId] = useState('');
  const [q, setQ] = useState('');
  const productId = params.get('productId') ?? undefined;
  const stock = useQuery({ queryKey: ['stock', warehouseId, q, productId], queryFn: () => get<Row[]>('/inventory/stock', { warehouseId, q, productId }) });
  const soon = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title="Existencias" description="Cantidad disponible por producto, bodega y lote. Solo ve las bodegas a las que tiene acceso." />
      <div className="mb-3 flex gap-2">
        <div className="relative w-80"><Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-ink-faint" /><Input aria-label="Buscar" className="pl-8" placeholder="Producto" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select aria-label="Bodega" className="w-64" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">Todas las bodegas</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select>
      </div>
      {stock.isLoading ? <Spinner /> : (
        <DataTable rows={stock.data ?? []} empty={<EmptyState title="Sin existencias">Registre un ajuste de saldo inicial o una recepción de compra.</EmptyState>} columns={[
          { key: 'p', header: 'Producto', cell: (r) => <Link className="hover:underline" href={`/inventory/kardex?productId=${r.productId}`}><span className="num text-ink-soft">{r.productCode}</span> {r.productName}</Link> },
          { key: 'w', header: 'Bodega', cell: (r) => r.warehouseName },
          { key: 'l', header: 'Lote / serie', cell: (r) => r.lotCode ?? <span className="text-ink-faint">—</span> },
          { key: 'e', header: 'Caduca', cell: (r) => (r.expiryDate ? <span className="num">{formatDate(r.expiryDate)}{r.expiryDate <= today() ? <Badge tone="danger" className="ml-2">Vencido</Badge> : r.expiryDate <= soon ? <Badge tone="warn" className="ml-2">Pronto</Badge> : null}</span> : '—') },
          { key: 'q', header: 'Cantidad', cell: (r) => `${fmtQty(r.qty)} ${r.uom}`, align: 'right' },
          { key: 'r', header: 'Reservado', cell: (r) => (Number(r.reservedQty) ? <span className="text-warn">{fmtQty(r.reservedQty)}</span> : '—'), align: 'right' },
          { key: 'c', header: 'Costo prom.', cell: (r) => fmtCost(r.avgCost), align: 'right' },
          { key: 'v', header: 'Valor', cell: (r) => (r.avgCost ? fmtMoney(Number(r.qty) * Number(r.avgCost)) : '—'), align: 'right' },
        ]} />
      )}
    </>
  );
}
export default function Page() { return <Suspense><StockPage /></Suspense>; }
