'use client';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Field, Input, Select } from '@/components/ui/field';
import { EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';
import { useWarehouses } from '@/lib/inventory';
import { cn, formatDate } from '@/lib/utils';

interface Kardex {
  product: { id: string; code: string; name: string; uom: string }; scope: 'company' | 'warehouse';
  moves: Array<{ id: string; date: string; reason: string; sourceNumber: string | null; warehouse: string; lot: string | null; qty: string; balanceQty: string; unitCost: string | null; totalCost: string | null; balanceValue: string | null; isReversal: boolean }>;
}

function KardexPage() {
  const t = useTranslations('moveReason');
  const params = useSearchParams();
  const warehouses = useWarehouses();
  const [productId, setProductId] = useState(params.get('productId') ?? '');
  const [label, setLabel] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const k = useQuery({ queryKey: ['kardex', productId, warehouseId, from, to], queryFn: () => get<Kardex>(`/inventory/products/${productId}/kardex`, { warehouseId, from, to }), enabled: !!productId });
  return (
    <>
      <PageHeader title="Kardex" description="Historia valorizada de cada producto. A nivel empresa muestra costo y saldo valorizado; por bodega muestra el movimiento de cantidades en esa bodega." />
      <div className="mb-4 grid grid-cols-[1fr_14rem_10rem_10rem] items-end gap-3">
        <Field label="Producto">{() => <ProductPicker value={productId} label={label || k.data?.product && `${k.data.product.code} · ${k.data.product.name}`} types={['stockable']} onSelect={(p) => { setProductId(p.id); setLabel(`${p.code} · ${p.name}`); }} />}</Field>
        <Field label="Bodega">{(p) => <Select {...p} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">Toda la empresa (valorizado)</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
        <Field label="Desde">{(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="Hasta">{(p) => <Input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
      </div>
      {!productId ? <EmptyState title="Elija un producto para ver su kardex" /> : k.isLoading ? <Spinner /> : (
        <DataTable rows={k.data?.moves ?? []} empty={<EmptyState title="Sin movimientos en el período" />} columns={[
          { key: 'd', header: 'Fecha', cell: (m) => <span className="num">{formatDate(m.date)}</span>, className: 'w-28' },
          { key: 'r', header: 'Movimiento', cell: (m) => <span className={cn(m.isReversal && 'text-danger')}>{t.has(m.reason) ? t(m.reason) : m.reason}{m.sourceNumber && <span className="num ml-2 text-ink-soft">{m.sourceNumber}</span>}</span> },
          ...(k.data?.scope === 'company' ? [{ key: 'w', header: 'Bodega', cell: (m: Kardex['moves'][number]) => m.warehouse }] : []),
          { key: 'l', header: 'Lote', cell: (m) => m.lot ?? '—' },
          { key: 'in', header: 'Entrada', cell: (m) => (Number(m.qty) > 0 ? fmtQty(m.qty) : ''), align: 'right' },
          { key: 'out', header: 'Salida', cell: (m) => (Number(m.qty) < 0 ? fmtQty(-Number(m.qty)) : ''), align: 'right' },
          { key: 'b', header: 'Saldo', cell: (m) => <span className="font-medium">{fmtQty(m.balanceQty)}</span>, align: 'right' },
          { key: 'u', header: 'Costo unit.', cell: (m) => fmtCost(m.unitCost), align: 'right' },
          { key: 't', header: 'Costo total', cell: (m) => fmtMoney(m.totalCost), align: 'right' },
          ...(k.data?.scope === 'company' ? [{ key: 'bv', header: 'Saldo valorizado', cell: (m: Kardex['moves'][number]) => fmtMoney(m.balanceValue), align: 'right' as const }] : []),
        ]} />
      )}
    </>
  );
}
export default function Page() { return <Suspense><KardexPage /></Suspense>; }
