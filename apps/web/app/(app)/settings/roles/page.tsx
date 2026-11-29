'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { del, get, patch, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';

interface RoleRow { id: string; code: string; name: string; description: string | null; isSystem: boolean; permissionCount: number; userCount: number; version: number }
interface RoleDetail extends RoleRow { permissions: string[] }
interface Catalog { module: string; label: string; permissions: Array<{ code: string; resource: string; action: string }> }

const resourceLabel: Record<string, string> = {
  company: 'Empresa', module: 'Módulos', branch: 'Sucursales', warehouse: 'Bodegas', user: 'Usuarios', role: 'Roles', party: 'Terceros',
  currency: 'Monedas', exchange_rate: 'Tipos de cambio', tax: 'Impuestos', parameter: 'Parámetros', audit: 'Auditoría',
};

export default function RolesPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['roles'], queryFn: () => get<RoleRow[]>('/roles') });
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Roles y permisos" description="Un rol agrupa permisos. Asígnelo a usuarios desde la pantalla Usuarios, eligiendo si aplica a toda la empresa o a una sucursal."
        actions={can('core.role.write') && <Button onClick={() => setEditing('new')}><Plus className="size-4" />Nuevo rol</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setEditing(r.id)} columns={[
          { key: 'n', header: 'Rol', cell: (r) => <><span className="font-medium">{r.name}</span>{r.isSystem && <Badge className="ml-2">Del sistema</Badge>}</> },
          { key: 'd', header: 'Descripción', cell: (r) => r.description ?? <span className="text-ink-faint">—</span> },
          { key: 'p', header: 'Permisos', cell: (r) => r.permissionCount, align: 'right', className: 'w-24' },
          { key: 'u', header: 'Usuarios', cell: (r) => r.userCount, align: 'right', className: 'w-24' },
        ]} />
      )}
      {editing && <RoleSheet id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function RoleSheet({ id, onClose }: { id: string | null; onClose(): void }) {
  const t = useTranslations();
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const catalog = useQuery({ queryKey: ['permissions'], queryFn: () => get<Catalog[]>('/permissions') });
  const role = useQuery({ queryKey: ['role', id], queryFn: () => get<RoleDetail>(`/roles/${id}`), enabled: !!id });
  const form = useForm({ code: '', name: '', description: '', permissions: [] as string[] });
  useEffect(() => {
    if (role.data) form.setValues({ code: role.data.code, name: role.data.name, description: role.data.description ?? '', permissions: role.data.permissions });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role.data]);
  const v = form.values;
  const locked = role.data?.isSystem || !can('core.role.write');
  const wildcard = v.permissions.includes('*');
  const has = (code: string) => wildcard || v.permissions.includes(code) || v.permissions.some((p) => p.endsWith('.*') && code.startsWith(p.slice(0, -1)));
  const toggle = (code: string, on: boolean) => form.set('permissions', on ? [...v.permissions, code] : v.permissions.filter((p) => p !== code));

  const save = () => form.submit(async () => {
    if (id) {
      await patch(`/roles/${id}`, { name: v.name, description: v.description || null, version: role.data!.version });
      if (!role.data!.isSystem) await put(`/roles/${id}/permissions`, { permissions: v.permissions });
    } else {
      await post('/roles', { code: v.code, name: v.name, description: v.description || null, permissions: v.permissions });
    }
    await qc.invalidateQueries({ queryKey: ['roles'] });
    await qc.invalidateQueries({ queryKey: ['role', id] });
    toast(id ? 'Rol actualizado' : 'Rol creado');
    onClose();
  }, errorText);

  if (id && !role.data) return <Sheet open onClose={onClose} title="Rol"><Spinner /></Sheet>;
  return (
    <Sheet open onClose={onClose} wide title={id ? v.name || 'Rol' : 'Nuevo rol'}
      description={role.data?.isSystem ? 'Rol del sistema: tiene todos los permisos y no se puede modificar.' : 'Marque lo que pueden hacer las personas con este rol.'}
      footer={<>
        {id && !role.data?.isSystem && can('core.role.write') && <Button variant="danger" className="mr-auto" onClick={() => form.submit(async () => { await del(`/roles/${id}`); await qc.invalidateQueries({ queryKey: ['roles'] }); toast('Rol eliminado'); onClose(); }, errorText)}>Eliminar</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        {can('core.role.write') && <Button onClick={save} disabled={form.submitting}>{id ? 'Guardar cambios' : 'Crear rol'}</Button>}
      </>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="mb-5 grid grid-cols-[12rem_1fr] gap-x-4 gap-y-3">
        <Field label="Código" error={form.errors.code} hint="Minúsculas, sin espacios.">{(p) => <Input {...p} value={v.code} disabled={!!id} onChange={(e) => form.set('code', e.target.value.toLowerCase())} />}</Field>
        <Field label="Nombre" error={form.errors.name}>{(p) => <Input {...p} value={v.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
        <Field label="Descripción" className="col-span-2">{(p) => <Input {...p} value={v.description} onChange={(e) => form.set('description', e.target.value)} />}</Field>
      </div>
      {catalog.data?.map((mod) => {
        const resources = [...new Set(mod.permissions.map((p) => p.resource))];
        const actions = [...new Set(mod.permissions.map((p) => p.action))];
        return (
          <table key={mod.module} className="mb-5 w-full border-collapse text-base">
            <caption className="mb-2 text-left font-semibold">{t.has(`module.${mod.module}`) ? t(`module.${mod.module}`) : mod.label}</caption>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="py-1.5 text-left text-sm font-medium text-ink-soft">Recurso</th>
                {actions.map((a) => <th key={a} scope="col" className="w-32 py-1.5 text-center text-sm font-medium text-ink-soft">{t.has(`permAction.${a}`) ? t(`permAction.${a}`) : a}</th>)}
              </tr>
            </thead>
            <tbody>
              {resources.map((r) => (
                <tr key={r} className="border-b border-line">
                  <th scope="row" className="py-1.5 text-left font-normal">{resourceLabel[r] ?? r}</th>
                  {actions.map((a) => {
                    const p = mod.permissions.find((x) => x.resource === r && x.action === a);
                    return (
                      <td key={a} className="text-center">
                        {p && <input type="checkbox" className="size-4 accent-primary" aria-label={`${resourceLabel[r] ?? r}: ${a}`} checked={has(p.code)} disabled={locked || wildcard} onChange={(e) => toggle(p.code, e.target.checked)} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        );
      })}
    </Sheet>
  );
}
