'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { del, get, patch, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';

export default function BranchesPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Sucursales" description="Establecimientos de la empresa. En Ecuador el código es el número de establecimiento del SRI (001, 002…)."
        actions={can('core.branch.write') && <Button onClick={() => setEditing('new')}><Plus className="size-4" />Nueva sucursal</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={can('core.branch.write') ? setEditing : undefined} columns={[
          { key: 'code', header: 'Código', cell: (b) => <span className="num font-medium">{b.code}</span>, className: 'w-24' },
          { key: 'name', header: 'Nombre', cell: (b) => <>{b.name}{b.isMain && <Badge tone="primary" className="ml-2">Matriz</Badge>}</> },
          { key: 'address', header: 'Dirección', cell: (b) => b.address?.line1 ?? <span className="text-ink-faint">—</span> },
          { key: 'phone', header: 'Teléfono', cell: (b) => b.phone ?? <span className="text-ink-faint">—</span> },
        ]} />
      )}
      {editing && <BranchSheet branch={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function BranchSheet({ branch, onClose }: { branch: Branch | null; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({ code: branch?.code ?? '', name: branch?.name ?? '', line1: branch?.address?.line1 ?? '', phone: branch?.phone ?? '' });
  const v = form.values;
  const save = () => form.submit(async () => {
    const body = { code: v.code, name: v.name, phone: v.phone || null, address: { line1: v.line1 } };
    if (branch) await patch(`/branches/${branch.id}`, { ...body, version: branch.version });
    else await post('/branches', body);
    await qc.invalidateQueries({ queryKey: ['branches'] });
    toast(branch ? 'Sucursal actualizada' : 'Sucursal creada');
    onClose();
  }, errorText);
  const remove = () => form.submit(async () => {
    await del(`/branches/${branch!.id}`);
    await qc.invalidateQueries({ queryKey: ['branches'] });
    toast('Sucursal eliminada');
    onClose();
  }, errorText);
  return (
    <Sheet open onClose={onClose} title={branch ? `Sucursal ${branch.code}` : 'Nueva sucursal'}
      footer={<>
        {branch && !branch.isMain && <Button variant="danger" className="mr-auto" onClick={remove}>Eliminar</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button onClick={save} disabled={form.submitting}>{branch ? 'Guardar cambios' : 'Crear sucursal'}</Button>
      </>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3">
        <Field label="Código" error={form.errors.code}>{(p) => <Input {...p} className="num" value={v.code} onChange={(e) => form.set('code', e.target.value)} />}</Field>
        <Field label="Nombre" error={form.errors.name}>{(p) => <Input {...p} value={v.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
        <Field label="Dirección" className="col-span-2">{(p) => <Input {...p} value={v.line1} onChange={(e) => form.set('line1', e.target.value)} />}</Field>
        <Field label="Teléfono" className="col-span-2">{(p) => <Input {...p} value={v.phone} onChange={(e) => form.set('phone', e.target.value)} />}</Field>
      </div>
    </Sheet>
  );
}
