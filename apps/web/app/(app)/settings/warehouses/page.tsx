'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { del, get, patch, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Branch, Warehouse } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';

const KINDS = ['storage', 'store', 'transit', 'production', 'quarantine', 'virtual'];

export default function WarehousesPage() {
  const t = useTranslations('warehouseKind');
  const { can } = useSession();
  const q = useQuery({ queryKey: ['warehouses'], queryFn: () => get<Warehouse[]>('/warehouses') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const [editing, setEditing] = useState<Warehouse | 'new' | null>(null);
  const branchName = (id: string) => branches.data?.find((b) => b.id === id)?.name ?? '—';
  return (
    <>
      <PageHeader title="Bodegas" description="Lugares donde se guarda inventario. Cada bodega pertenece a una sucursal."
        actions={can('core.warehouse.write') && <Button onClick={() => setEditing('new')}><Plus className="size-4" />Nueva bodega</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={can('core.warehouse.write') ? setEditing : undefined} columns={[
          { key: 'code', header: 'Código', cell: (w) => <span className="num font-medium">{w.code}</span>, className: 'w-28' },
          { key: 'name', header: 'Nombre', cell: (w) => w.name },
          { key: 'branch', header: 'Sucursal', cell: (w) => branchName(w.branchId) },
          { key: 'kind', header: 'Uso', cell: (w) => t(w.kind) },
          { key: 'active', header: 'Estado', cell: (w) => <Badge tone={w.isActive ? 'ok' : 'neutral'}>{w.isActive ? 'Activa' : 'Inactiva'}</Badge>, className: 'w-24' },
        ]} />
      )}
      {editing && <WarehouseSheet warehouse={editing === 'new' ? null : editing} branches={branches.data ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function WarehouseSheet({ warehouse, branches, onClose }: { warehouse: Warehouse | null; branches: Branch[]; onClose(): void }) {
  const t = useTranslations('warehouseKind');
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({ code: warehouse?.code ?? '', name: warehouse?.name ?? '', branchId: warehouse?.branchId ?? branches[0]?.id ?? '', kind: warehouse?.kind ?? 'storage', isActive: warehouse?.isActive ?? true });
  const v = form.values;
  const done = async (msg: string) => { await qc.invalidateQueries({ queryKey: ['warehouses'] }); toast(msg); onClose(); };
  const save = () => form.submit(async () => {
    if (warehouse) await patch(`/warehouses/${warehouse.id}`, { ...v, version: warehouse.version });
    else await post('/warehouses', v);
    await done(warehouse ? 'Bodega actualizada' : 'Bodega creada');
  }, errorText);
  return (
    <Sheet open onClose={onClose} title={warehouse ? `Bodega ${warehouse.code}` : 'Nueva bodega'}
      footer={<>
        {warehouse && <Button variant="danger" className="mr-auto" onClick={() => form.submit(async () => { await del(`/warehouses/${warehouse.id}`); await done('Bodega eliminada'); }, errorText)}>Eliminar</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button onClick={save} disabled={form.submitting}>{warehouse ? 'Guardar cambios' : 'Crear bodega'}</Button>
      </>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Código" error={form.errors.code}>{(p) => <Input {...p} className="num" value={v.code} onChange={(e) => form.set('code', e.target.value)} />}</Field>
        <Field label="Nombre" error={form.errors.name}>{(p) => <Input {...p} value={v.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
        <Field label="Sucursal">{(p) => <Select {...p} value={v.branchId} onChange={(e) => form.set('branchId', e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Select>}</Field>
        <Field label="Uso">{(p) => <Select {...p} value={v.kind} onChange={(e) => form.set('kind', e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{t(k)}</option>)}</Select>}</Field>
        <div className="col-span-2"><Checkbox label="Bodega activa" checked={v.isActive} onChange={(x) => form.set('isActive', x)} /></div>
      </div>
    </Sheet>
  );
}
