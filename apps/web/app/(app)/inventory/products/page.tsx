'use client';
import { HistorySection } from '@/components/audit-timeline';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Pencil, Plus, Search, X } from 'lucide-react';
import { exportToExcel } from '@/components/list-tools';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect, useState } from 'react';
import { CustomFieldInputs } from '@/components/custom-fields';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { type Column, DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, patch, post } from '@/lib/api';
import { fmtCost, fmtMoney, fmtQty } from '@/lib/format';
import { useUoms, useVatTaxes, useWarehouses } from '@/lib/inventory';
import { useEntityMeta } from '@/lib/meta';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';

interface ProductRow { id: string; code: string; name: string; type: string; tracking: string; baseUom: string; salePrice: string | null; lastPurchaseCost: string | null; stock: string; isActive: boolean }
interface Product {
  id: string; code: string; name: string; description: string | null; type: string; categoryId: string | null; baseUomId: string; tracking: string; trackExpiry: boolean;
  barcode: string | null; purchaseTaxId: string | null; saleTaxId: string | null; salePrice: string | null; lastPurchaseCost: string | null; isActive: boolean;
  custom: Record<string, unknown>; version: number;
  uoms: Array<{ uomId: string; code: string; factor: string; isPurchaseDefault: boolean }>;
  components: Array<{ componentId: string; qty: string; code: string; name: string }>;
  warehouses: Array<{ warehouseId: string; minQty: string | null; maxQty: string | null }>;
  variants: Array<{ id: string; code: string; name: string }>;
}

function ProductsPage() {
  const t = useTranslations();
  const { can } = useSession();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [selected, setSelected] = useState<string | 'new' | null>(params.get('id'));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const canEdit = can('inventory.product.write');
  const list = useInfiniteQuery({
    queryKey: ['products', q, type],
    queryFn: ({ pageParam }) => get<{ items: ProductRow[]; nextCursor: string | null }>('/inventory/products', { q, type, cursor: pageParam, limit: 50 }),
    initialPageParam: undefined as string | undefined, getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const columns: Column<ProductRow>[] = [
    { key: 'c', header: 'Código', cell: (p) => <span className="num font-medium">{p.code}</span>, className: 'w-32', exportAs: { value: (p) => p.code } },
    { key: 'n', header: 'Nombre', cell: (p) => <>{p.name}{!p.isActive && <Badge className="ml-2">Inactivo</Badge>}</>, exportAs: { value: (p) => p.name } },
    { key: 't', header: 'Tipo', cell: (p) => <>{t(`productType.${p.type}`)}{p.tracking !== 'none' && <Badge tone="primary" className="ml-2">{p.tracking === 'lot' ? 'Lotes' : 'Series'}</Badge>}</>, exportAs: { value: (p) => t(`productType.${p.type}`) } },
    { key: 'u', header: 'Unidad', cell: (p) => p.baseUom, className: 'w-20', exportAs: { value: (p) => p.baseUom } },
    { key: 's', header: 'Existencia', cell: (p) => (p.type === 'stockable' ? fmtQty(p.stock) : '—'), align: 'right', exportAs: { type: 'number', value: (p) => (p.type === 'stockable' ? Number(p.stock) : null) } },
    { key: 'k', header: 'Último costo', cell: (p) => fmtCost(p.lastPurchaseCost), align: 'right', exportAs: { type: 'money', value: (p) => (p.lastPurchaseCost === null ? null : Number(p.lastPurchaseCost)) } },
    { key: 'v', header: 'Precio de venta', cell: (p) => (canEdit ? <InlinePrice row={p} /> : fmtMoney(p.salePrice)), align: 'right', className: 'w-40',
      exportAs: { type: 'money', value: (p) => (p.salePrice === null ? null : Number(p.salePrice)) } },
  ];
  return (
    <>
      <PageHeader title="Productos" description="Bienes que se compran, almacenan o venden, servicios y kits. Cada producto tiene su unidad base; las compras pueden hacerse en otras unidades (cajas, sacos)."
        actions={can('inventory.product.write') && <Button onClick={() => setSelected('new')}><Plus className="size-4" />Nuevo producto</Button>} />
      <div className="mb-3 flex gap-2">
        <div className="relative w-80">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-ink-faint" />
          <Input aria-label="Buscar" placeholder="Código, nombre o código de barras" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
        <Select aria-label="Tipo" className="w-48" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Todos los tipos</option>{['stockable', 'consumable', 'service', 'kit'].map((x) => <option key={x} value={x}>{t(`productType.${x}`)}</option>)}
        </Select>
        <span className="ml-auto flex items-center gap-2">
          {picked.size > 0 && <button type="button" className="text-sm text-ink-soft hover:underline" onClick={() => setPicked(new Set())}>Quitar selección ({picked.size})</button>}
          <Button size="sm" variant="secondary" onClick={() => void exportToExcel('Productos', columns, picked.size ? rows.filter((r) => picked.has(r.id)) : rows)}>
            <Download className="size-4" />{picked.size ? `Exportar ${picked.size}` : 'Exportar'}
          </Button>
        </span>
      </div>
      {list.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={(r) => setSelected(r.id)} selectedId={selected} selection={{ selected: picked, onChange: setPicked }}
          empty={<EmptyState title={q ? 'Sin resultados' : 'Aún no hay productos'}>Registre materias primas, envases, productos terminados o servicios.</EmptyState>}
          columns={columns} />
      )}
      {list.hasNextPage && <Button variant="secondary" className="mt-3" onClick={() => list.fetchNextPage()}>Cargar más</Button>}
      {selected && <ProductSheet id={selected === 'new' ? null : selected} onClose={() => setSelected(null)} onCreated={setSelected} />}
    </>
  );
}

export default function Page() { return <Suspense><ProductsPage /></Suspense>; }

/** Sale price edited in place: click, type, Enter (Esc cancels). Saves only that field. */
function InlinePrice({ row }: { row: ProductRow }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(row.salePrice ? Number(row.salePrice).toFixed(2) : '');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const v = value.trim().replace(',', '.');
    if (v !== '' && (!/^\d+(\.\d{1,6})?$/.test(v))) { toast('Escriba un precio válido, por ejemplo 12.50'); return; }
    if ((v === '' ? null : Number(v)) === (row.salePrice === null ? null : Number(row.salePrice))) { setEditing(false); return; }
    setSaving(true);
    try {
      await patch(`/inventory/products/${row.id}`, { salePrice: v === '' ? null : v });
      await qc.invalidateQueries({ queryKey: ['products'] });
      toast(`Precio de ${row.code} actualizado`);
      setEditing(false);
    } catch { toast('No se pudo guardar el precio'); } finally { setSaving(false); }
  };
  if (!editing) {
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); setEditing(true); }} title="Cambiar precio"
        className="group num inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-primary-wash">
        <Pencil className="size-3 text-ink-faint opacity-0 group-hover:opacity-100" />{fmtMoney(row.salePrice)}
      </button>
    );
  }
  return (
    <input autoFocus inputMode="decimal" aria-label={`Precio de venta de ${row.code}`} value={value} disabled={saving}
      onClick={(e) => e.stopPropagation()} onChange={(e) => setValue(e.target.value)} onBlur={() => void save()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void save(); if (e.key === 'Escape') { setValue(row.salePrice ? Number(row.salePrice).toFixed(2) : ''); setEditing(false); } }}
      className="num h-7 w-28 rounded border border-primary bg-surface px-2 text-right outline-none ring-2 ring-primary/20" />
  );
}

function ProductSheet({ id, onClose, onCreated }: { id: string | null; onClose(): void; onCreated(id: string): void }) {
  const t = useTranslations();
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const uoms = useUoms();
  const taxes = useVatTaxes();
  const warehouses = useWarehouses();
  const meta = useEntityMeta('inventory.product');
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => get<Array<{ id: string; name: string }>>('/inventory/categories') });
  const product = useQuery({ queryKey: ['product', id], queryFn: () => get<Product>(`/inventory/products/${id}`), enabled: !!id });
  const blank = {
    code: '', name: '', description: '', type: 'stockable', categoryId: '', baseUomId: '', tracking: 'none', trackExpiry: false, barcode: '',
    purchaseTaxId: '', saleTaxId: '', salePrice: '', isActive: true, custom: {} as Record<string, unknown>,
    uoms: [] as Array<{ uomId: string; factor: string; isPurchaseDefault: boolean }>,
    components: [] as Array<{ componentId: string; qty: string; label: string }>,
    warehouses: [] as Array<{ warehouseId: string; minQty: string; maxQty: string }>,
  };
  const form = useForm(blank);
  useEffect(() => {
    const p = product.data;
    if (!p) return;
    form.setValues({
      code: p.code, name: p.name, description: p.description ?? '', type: p.type, categoryId: p.categoryId ?? '', baseUomId: p.baseUomId, tracking: p.tracking,
      trackExpiry: p.trackExpiry, barcode: p.barcode ?? '', purchaseTaxId: p.purchaseTaxId ?? '', saleTaxId: p.saleTaxId ?? '', salePrice: p.salePrice ? String(Number(p.salePrice)) : '',
      isActive: p.isActive, custom: p.custom,
      uoms: p.uoms.map((u) => ({ uomId: u.uomId, factor: String(Number(u.factor)), isPurchaseDefault: u.isPurchaseDefault })),
      components: p.components.map((c) => ({ componentId: c.componentId, qty: String(Number(c.qty)), label: `${c.code} · ${c.name}` })),
      warehouses: p.warehouses.map((w) => ({ warehouseId: w.warehouseId, minQty: w.minQty ? String(Number(w.minQty)) : '', maxQty: w.maxQty ? String(Number(w.maxQty)) : '' })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.data]);
  useEffect(() => {
    if (!id && !form.values.baseUomId && uoms.data?.length) form.set('baseUomId', uoms.data.find((u) => u.code === 'UND')?.id ?? uoms.data[0]!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uoms.data]);
  const v = form.values;
  const editable = can('inventory.product.write');
  const save = () => form.submit(async () => {
    const body = {
      code: v.code, name: v.name, description: v.description || null, type: v.type, categoryId: v.categoryId || null, baseUomId: v.baseUomId,
      tracking: v.type === 'stockable' ? v.tracking : 'none', trackExpiry: v.trackExpiry, barcode: v.barcode || null, purchaseTaxId: v.purchaseTaxId || null,
      saleTaxId: v.saleTaxId || null, salePrice: v.salePrice || null, isActive: v.isActive, custom: v.custom,
      uoms: v.uoms.filter((u) => u.uomId && u.factor), components: v.components.filter((c) => c.componentId).map(({ componentId, qty }) => ({ componentId, qty })),
      warehouses: v.warehouses.filter((w) => w.minQty || w.maxQty).map((w) => ({ warehouseId: w.warehouseId, minQty: w.minQty || null, maxQty: w.maxQty || null })),
    };
    const r = id ? await patch<Product>(`/inventory/products/${id}`, { ...body, type: undefined, baseUomId: undefined, version: product.data?.version })
      : await post<Product>('/inventory/products', body);
    await qc.invalidateQueries({ queryKey: ['products'] });
    await qc.invalidateQueries({ queryKey: ['product', r.id] });
    toast(id ? 'Producto actualizado' : 'Producto creado');
    if (!id) onCreated(r.id);
  }, errorText);
  if (id && !product.data) return <Sheet open onClose={onClose} title="Producto"><Spinner /></Sheet>;
  return (
    <Sheet open onClose={onClose} wide title={id ? `${v.code} · ${v.name}` : 'Nuevo producto'}
      footer={<>
        {id && v.type === 'stockable' && <Link href={`/inventory/kardex?productId=${id}`} className="mr-auto"><Button variant="secondary">Ver kardex</Button></Link>}
        <Button variant="secondary" onClick={onClose}>Cerrar</Button>
        {editable && <Button onClick={save} disabled={form.submitting}>{id ? 'Guardar cambios' : 'Crear producto'}</Button>}
      </>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <fieldset disabled={!editable} className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-x-4 gap-y-3">
          <Field label="Código" error={form.errors.code}>{(p) => <Input {...p} className="num" value={v.code} onChange={(e) => form.set('code', e.target.value)} />}</Field>
          <Field label="Nombre" error={form.errors.name} className="col-span-2">{(p) => <Input {...p} value={v.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
          <Field label="Tipo" hint={id ? 'No se puede cambiar' : undefined}>{(p) => <Select {...p} disabled={!!id} value={v.type} onChange={(e) => form.set('type', e.target.value)}>{['stockable', 'consumable', 'service', 'kit'].map((x) => <option key={x} value={x}>{t(`productType.${x}`)}</option>)}</Select>}</Field>
          <Field label="Unidad base" error={form.errors.baseUomId}>{(p) => <Select {...p} disabled={!!id} value={v.baseUomId} onChange={(e) => form.set('baseUomId', e.target.value)}>{uoms.data?.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}</Select>}</Field>
          <Field label="Categoría">{(p) => <Select {...p} value={v.categoryId} onChange={(e) => form.set('categoryId', e.target.value)}><option value="">—</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          {v.type === 'stockable' && <>
            <Field label="Control de existencias">{(p) => <Select {...p} disabled={!!id} value={v.tracking} onChange={(e) => form.set('tracking', e.target.value)}>{['none', 'lot', 'serial'].map((x) => <option key={x} value={x}>{t(`tracking.${x}`)}</option>)}</Select>}</Field>
            <div className="col-span-2 flex items-end pb-2"><Checkbox label="Controlar fecha de caducidad de cada lote" checked={v.trackExpiry} onChange={(x) => form.set('trackExpiry', x)} /></div>
          </>}
          <Field label="Código de barras">{(p) => <Input {...p} className="num" value={v.barcode} onChange={(e) => form.set('barcode', e.target.value)} />}</Field>
          <Field label="IVA en compras">{(p) => <Select {...p} value={v.purchaseTaxId} onChange={(e) => form.set('purchaseTaxId', e.target.value)}><option value="">—</option>{taxes.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
          <Field label="IVA en ventas">{(p) => <Select {...p} value={v.saleTaxId} onChange={(e) => form.set('saleTaxId', e.target.value)}><option value="">—</option>{taxes.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
          <Field label="Precio de venta" error={form.errors.salePrice}>{(p) => <Input {...p} className="num" inputMode="decimal" value={v.salePrice} onChange={(e) => form.set('salePrice', e.target.value.replace(',', '.'))} />}</Field>
          <div className="col-span-2 flex items-end pb-2"><Checkbox label="Activo" checked={v.isActive} onChange={(x) => form.set('isActive', x)} /></div>
          <Field label="Descripción" className="col-span-3">{(p) => <Textarea {...p} className="min-h-14" value={v.description} onChange={(e) => form.set('description', e.target.value)} />}</Field>
          <CustomFieldInputs defs={meta.data?.customFields ?? []} values={v.custom} onChange={(c) => form.set('custom', c)} errors={form.errors} />
        </div>

        {v.type !== 'service' && v.type !== 'kit' && (
          <Section title="Otras unidades" actions={<Button size="sm" variant="ghost" onClick={() => form.set('uoms', [...v.uoms, { uomId: '', factor: '', isPurchaseDefault: false }])}><Plus className="size-3.5" />Agregar unidad</Button>}>
            {!v.uoms.length ? <p className="text-base text-ink-soft">Solo se usa la unidad base. Agregue, por ejemplo, “Caja = 12 unidades”.</p> : v.uoms.map((u, i) => (
              <div key={i} className="mb-2 grid grid-cols-[10rem_1fr_auto_auto] items-center gap-2">
                <Select aria-label="Unidad" value={u.uomId} onChange={(e) => form.set('uoms', v.uoms.map((x, j) => (j === i ? { ...x, uomId: e.target.value } : x)))}><option value="">Unidad…</option>{uoms.data?.filter((x) => x.id !== v.baseUomId).map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</Select>
                <div className="flex items-center gap-2 text-base">= <Input aria-label="Factor" className="num w-28" value={u.factor} onChange={(e) => form.set('uoms', v.uoms.map((x, j) => (j === i ? { ...x, factor: e.target.value.replace(',', '.') } : x)))} /> {uoms.data?.find((x) => x.id === v.baseUomId)?.code}</div>
                <Checkbox label="Unidad de compra" checked={u.isPurchaseDefault} onChange={(c) => form.set('uoms', v.uoms.map((x, j) => ({ ...x, isPurchaseDefault: j === i ? c : false })))} />
                <button type="button" aria-label="Quitar" className="p-1 text-ink-faint hover:text-ink" onClick={() => form.set('uoms', v.uoms.filter((_, j) => j !== i))}><X className="size-4" /></button>
              </div>
            ))}
          </Section>
        )}

        {v.type === 'kit' && (
          <Section title="Componentes del kit" actions={<Button size="sm" variant="ghost" onClick={() => form.set('components', [...v.components, { componentId: '', qty: '1', label: '' }])}><Plus className="size-3.5" />Agregar componente</Button>}>
            {form.errors.components && <p className="mb-2 text-sm text-danger">{form.errors.components}</p>}
            {v.components.map((c, i) => (
              <div key={i} className="mb-2 grid grid-cols-[1fr_8rem_auto] gap-2">
                <ProductPicker value={c.componentId} label={c.label} types={['stockable', 'consumable']} onSelect={(p) => form.set('components', v.components.map((x, j) => (j === i ? { ...x, componentId: p.id, label: `${p.code} · ${p.name}` } : x)))} />
                <Input aria-label="Cantidad" className="num" value={c.qty} onChange={(e) => form.set('components', v.components.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                <button type="button" aria-label="Quitar" className="p-1 text-ink-faint hover:text-ink" onClick={() => form.set('components', v.components.filter((_, j) => j !== i))}><X className="size-4" /></button>
              </div>
            ))}
          </Section>
        )}

        {v.type === 'stockable' && (
          <Section title="Mínimos y máximos por bodega">
            <div className="flex flex-col gap-2">
              {warehouses.data?.map((w) => {
                const row = v.warehouses.find((x) => x.warehouseId === w.id) ?? { warehouseId: w.id, minQty: '', maxQty: '' };
                const setRow = (patch: Partial<typeof row>) => form.set('warehouses', [...v.warehouses.filter((x) => x.warehouseId !== w.id), { ...row, ...patch }]);
                return (
                  <div key={w.id} className="grid grid-cols-[1fr_8rem_8rem] items-center gap-2">
                    <span>{w.code} · {w.name}</span>
                    <Input aria-label={`Mínimo en ${w.name}`} placeholder="Mínimo" className="num" value={row.minQty} onChange={(e) => setRow({ minQty: e.target.value })} />
                    <Input aria-label={`Máximo en ${w.name}`} placeholder="Máximo" className="num" value={row.maxQty} onChange={(e) => setRow({ maxQty: e.target.value })} />
                  </div>
                );
              })}
              <p className="text-sm text-ink-faint">Cuando la existencia baja del mínimo se notifica a los bodegueros.</p>
            </div>
          </Section>
        )}
      </fieldset>
      {id && <HistorySection table="inventory.product" recordId={id} can={can('core.audit.read')} />}
    </Sheet>
  );
}
