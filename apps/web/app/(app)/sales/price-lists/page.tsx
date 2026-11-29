'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';

interface List { id: string; code: string; name: string; currency: string; isDefault: boolean; isActive: boolean; items: number }
interface Item { productId: string; label: string; uomId: string; uom: string; minQty: string; price: string }

export default function PriceListsPage() {
  const { can } = useSession();
  const [sel, setSel] = useState<List | 'new' | null>(null);
  const q = useQuery({ queryKey: ['price-lists'], queryFn: () => get<List[]>('/sales/price-lists') });
  return (
    <>
      <PageHeader title="Listas de precios" description="Precios por cliente o segmento, con escalas por cantidad. Si un producto no está en la lista del cliente se usa la lista general y luego el precio del producto."
        actions={can('sales.pricelist.manage') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva lista</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setSel} empty={<EmptyState title="Sin listas de precios" />} columns={[
          { key: 'c', header: 'Código', cell: (r) => <span className="num font-medium">{r.code}</span>, className: 'w-36' },
          { key: 'n', header: 'Nombre', cell: (r) => <>{r.name} {r.isDefault && <Badge tone="primary">General</Badge>} {!r.isActive && <Badge>Inactiva</Badge>}</> },
          { key: 'm', header: 'Moneda', cell: (r) => r.currency },
          { key: 'i', header: 'Precios', cell: (r) => r.items, align: 'right' },
        ]} />
      )}
      {sel && <ListSheet list={sel === 'new' ? null : sel} onClose={() => setSel(null)} />}
    </>
  );
}

function ListSheet({ list, onClose }: { list: List | null; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const items = useQuery({ queryKey: ['price-list-items', list?.id], enabled: !!list,
    queryFn: async () => (await get<Array<{ productId: string; productCode: string; productName: string; uomId: string; uom: string; minQty: string; price: string }>>(`/sales/price-lists/${list!.id}/items`))
      .map((i) => ({ productId: i.productId, label: `${i.productCode} · ${i.productName}`, uomId: i.uomId, uom: i.uom, minQty: String(Number(i.minQty)), price: String(Number(i.price)) })) });
  const [h, setH] = useState({ code: list?.code ?? '', name: list?.name ?? '', isDefault: list?.isDefault ?? false, isActive: list?.isActive ?? true });
  const [rows, setRows] = useState<Item[] | null>(list ? null : []);
  const [error, setError] = useState<string | null>(null);
  if (rows === null && items.data) setRows(items.data);
  const set = (i: number, patch: Partial<Item>) => setRows(rows!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = async () => {
    setError(null);
    try {
      const body = { ...h, items: rows!.filter((r) => r.productId && r.price).map((r) => ({ productId: r.productId, uomId: r.uomId, minQty: r.minQty || '1', price: r.price })) };
      if (list) await put(`/sales/price-lists/${list.id}`, body); else await post('/sales/price-lists', body);
      await qc.invalidateQueries({ queryKey: ['price-lists'] }); await qc.invalidateQueries({ queryKey: ['price-list-items'] });
      toast('Lista de precios guardada'); onClose();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const editable = can('sales.pricelist.manage');
  return (
    <Sheet open onClose={onClose} wide title={list ? `Lista ${list.code}` : 'Nueva lista de precios'} footer={editable ? <Button onClick={save} disabled={!h.code || !h.name || rows === null}>Guardar</Button> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <fieldset disabled={!editable} className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Código">{(p) => <Input {...p} value={h.code} onChange={(e) => setH({ ...h, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre" className="col-span-2">{(p) => <Input {...p} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} />}</Field>
        </div>
        <div className="flex gap-6"><Checkbox label="Lista general (por defecto)" checked={h.isDefault} onChange={(v) => setH({ ...h, isDefault: v })} /><Checkbox label="Activa" checked={h.isActive} onChange={(v) => setH({ ...h, isActive: v })} /></div>
        {rows === null ? <Spinner /> : (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-[1fr_5rem_7rem_8rem_auto] gap-2 text-sm font-medium text-ink-soft"><span>Producto</span><span>Unidad</span><span>Desde cantidad</span><span>Precio</span><span /></div>
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_5rem_7rem_8rem_auto] items-center gap-2">
                <ProductPicker value={r.productId} label={r.label} onSelect={(p) => set(i, { productId: p.id, label: `${p.code} · ${p.name}`, uomId: p.baseUomId, uom: p.baseUom })} />
                <span className="text-sm">{r.uom || '—'}</span>
                <Input aria-label="Desde cantidad" className="num" value={r.minQty} onChange={(e) => set(i, { minQty: e.target.value.replace(',', '.') })} />
                <Input aria-label="Precio" className="num" value={r.price} onChange={(e) => set(i, { price: e.target.value.replace(',', '.') })} />
                <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setRows(rows.filter((_, j) => j !== i))}><X className="size-4" /></button>
              </div>
            ))}
            <Button size="sm" variant="ghost" className="self-start" onClick={() => setRows([...rows, { productId: '', label: '', uomId: '', uom: '', minQty: '1', price: '' }])}><Plus className="size-3.5" />Agregar precio</Button>
          </div>
        )}
      </fieldset>
    </Sheet>
  );
}
