'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Alert, PageHeader, Section } from '@/components/ui/misc';
import { DataTable } from '@/components/ui/table';
import { get, post } from '@/lib/api';
import { useUoms, useWarehouses } from '@/lib/inventory';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';

export default function InventoryConfigPage() {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const uoms = useUoms();
  const warehouses = useWarehouses();
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => get<Array<{ id: string; code: string; name: string }>>('/inventory/categories') });
  const locations = useQuery({ queryKey: ['locations'], queryFn: () => get<Array<{ id: string; code: string; name: string; warehouseId: string }>>('/inventory/locations') });
  const uomForm = useForm({ code: '', name: '', decimals: 2 });
  const catForm = useForm({ code: '', name: '' });
  const locForm = useForm({ warehouseId: '', code: '', name: '' });
  return (
    <>
      <PageHeader title="Unidades, categorías y ubicaciones" description="Catálogos que usan los productos y las bodegas." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Unidades de medida">
          <DataTable rows={uoms.data ?? []} columns={[{ key: 'c', header: 'Código', cell: (u) => <span className="font-medium">{u.code}</span> }, { key: 'n', header: 'Nombre', cell: (u) => u.name }, { key: 'd', header: 'Decimales', cell: (u) => u.decimals, align: 'right' }]} />
          <div className="mt-3 grid grid-cols-[5rem_1fr_4rem_auto] gap-2">
            <Input aria-label="Código" placeholder="Código" value={uomForm.values.code} onChange={(e) => uomForm.set('code', e.target.value.toUpperCase())} />
            <Input aria-label="Nombre" placeholder="Nombre" value={uomForm.values.name} onChange={(e) => uomForm.set('name', e.target.value)} />
            <Input aria-label="Decimales" type="number" value={uomForm.values.decimals} onChange={(e) => uomForm.set('decimals', Number(e.target.value))} />
            <Button variant="secondary" onClick={() => uomForm.submit(async (v) => { await post('/inventory/uoms', v); uomForm.setValues({ code: '', name: '', decimals: 2 }); await qc.invalidateQueries({ queryKey: ['uoms'] }); }, errorText)}>Agregar</Button>
          </div>
          {uomForm.formError && <div className="mt-2"><Alert>{uomForm.formError}</Alert></div>}
        </Section>
        <Section title="Categorías">
          <DataTable rows={categories.data ?? []} columns={[{ key: 'c', header: 'Código', cell: (c) => <span className="font-medium">{c.code}</span> }, { key: 'n', header: 'Nombre', cell: (c) => c.name }]} />
          <div className="mt-3 grid grid-cols-[6rem_1fr_auto] gap-2">
            <Input aria-label="Código" placeholder="Código" value={catForm.values.code} onChange={(e) => catForm.set('code', e.target.value.toUpperCase())} />
            <Input aria-label="Nombre" placeholder="Nombre" value={catForm.values.name} onChange={(e) => catForm.set('name', e.target.value)} />
            <Button variant="secondary" onClick={() => catForm.submit(async (v) => { await post('/inventory/categories', v); catForm.setValues({ code: '', name: '' }); await qc.invalidateQueries({ queryKey: ['categories'] }); }, errorText)}>Agregar</Button>
          </div>
          {catForm.formError && <div className="mt-2"><Alert>{catForm.formError}</Alert></div>}
        </Section>
        <Section title="Ubicaciones (perchas, pasillos)">
          <DataTable rows={locations.data ?? []} columns={[{ key: 'w', header: 'Bodega', cell: (l) => warehouses.data?.find((w) => w.id === l.warehouseId)?.code }, { key: 'c', header: 'Código', cell: (l) => <span className="font-medium">{l.code}</span> }, { key: 'n', header: 'Nombre', cell: (l) => l.name }]} />
          <div className="mt-3 grid grid-cols-[7rem_5rem_1fr_auto] gap-2">
            <Select aria-label="Bodega" value={locForm.values.warehouseId} onChange={(e) => locForm.set('warehouseId', e.target.value)}><option value="">Bodega</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</Select>
            <Input aria-label="Código" placeholder="A-01" value={locForm.values.code} onChange={(e) => locForm.set('code', e.target.value.toUpperCase())} />
            <Input aria-label="Nombre" placeholder="Nombre" value={locForm.values.name} onChange={(e) => locForm.set('name', e.target.value)} />
            <Button variant="secondary" onClick={() => locForm.submit(async (v) => { await post('/inventory/locations', v); locForm.setValues({ warehouseId: v.warehouseId, code: '', name: '' }); await qc.invalidateQueries({ queryKey: ['locations'] }); }, errorText)}>Agregar</Button>
          </div>
          {locForm.formError && <div className="mt-2"><Alert>{locForm.formError}</Alert></div>}
        </Section>
      </div>
    </>
  );
}
