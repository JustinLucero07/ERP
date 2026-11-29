'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { del, get, patch, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Branch, Warehouse } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { formatDateTime } from '@/lib/utils';

interface UserRow { id: string; email: string; fullName: string; isTenantAdmin: boolean; mfaEnabled: boolean; status: string; lastLoginAt: string | null; version: number; inActiveCompany?: boolean }
interface Assignment { id: string; roleId: string; roleName: string; scopeType: 'company' | 'branch' | 'warehouse'; scopeName: string | null }
interface UserDetail extends UserRow { roles: Assignment[]; companies: Array<{ id: string; legalName: string }> }
interface Role { id: string; name: string; code: string }

export default function UsersPage() {
  const t = useTranslations();
  const { can } = useSession();
  const q = useQuery({ queryKey: ['users'], queryFn: () => get<UserRow[]>('/users') });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title="Usuarios" description="Personas con acceso al sistema. Los permisos se otorgan con roles, para toda la empresa o solo para una sucursal o bodega."
        actions={can('core.user.write') && <Button onClick={() => setCreating(true)}><Plus className="size-4" />Nuevo usuario</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(u) => setSelected(u.id)} selectedId={selected} columns={[
          { key: 'n', header: 'Nombre', cell: (u) => <><span className="font-medium">{u.fullName}</span>{u.isTenantAdmin && <Badge tone="primary" className="ml-2">Administrador general</Badge>}</> },
          { key: 'e', header: 'Correo', cell: (u) => u.email },
          { key: 'm', header: 'Doble factor', cell: (u) => (u.mfaEnabled ? <Badge tone="ok">Activo</Badge> : <span className="text-ink-faint">No</span>), className: 'w-28' },
          { key: 'l', header: 'Último ingreso', cell: (u) => (u.lastLoginAt ? <span className="num">{formatDateTime(u.lastLoginAt)}</span> : <span className="text-ink-faint">Nunca</span>) },
          { key: 's', header: 'Estado', cell: (u) => <Badge tone={u.status === 'active' ? 'ok' : 'neutral'}>{t(`status.${u.status}`)}</Badge>, className: 'w-28' },
        ]} />
      )}
      {creating && <NewUser onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setSelected(id); }} />}
      {selected && <UserSheet id={selected} onClose={() => setSelected(null)} />}
    </>
  );
}

function NewUser({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const { me } = useSession();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const form = useForm({ fullName: '', email: '', password: '', isTenantAdmin: false });
  const v = form.values;
  const create = () => form.submit(async () => {
    const u = await post<{ id: string }>('/users', { ...v, isTenantAdmin: me.user.isTenantAdmin ? v.isTenantAdmin : undefined });
    await qc.invalidateQueries({ queryKey: ['users'] });
    onCreated(u.id);
  }, errorText);
  return (
    <Sheet open onClose={onClose} title="Nuevo usuario" description="Queda asociado a la empresa activa. Después asígnele uno o más roles."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={create} disabled={form.submitting}>Crear usuario</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Nombre completo" error={form.errors.fullName}>{(p) => <Input {...p} value={v.fullName} onChange={(e) => form.set('fullName', e.target.value)} />}</Field>
        <Field label="Correo" error={form.errors.email}>{(p) => <Input {...p} type="email" value={v.email} onChange={(e) => form.set('email', e.target.value)} />}</Field>
        <Field label="Contraseña inicial" error={form.errors.password} hint="Mínimo 8 caracteres, con letras y números. Entréguela de forma segura.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={v.password} onChange={(e) => form.set('password', e.target.value)} />}
        </Field>
        {me.user.isTenantAdmin && <Checkbox label="Administrador general (acceso total a todas las empresas)" checked={v.isTenantAdmin} onChange={(x) => form.set('isTenantAdmin', x)} />}
      </div>
    </Sheet>
  );
}

function UserSheet({ id, onClose }: { id: string; onClose(): void }) {
  const t = useTranslations();
  const { can, me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const user = useQuery({ queryKey: ['user', id], queryFn: () => get<UserDetail>(`/users/${id}`) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get<Role[]>('/roles'), enabled: can('core.role.read') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => get<Warehouse[]>('/warehouses') });
  const assign = useForm({ roleId: '', scopeType: 'company' as 'company' | 'branch' | 'warehouse', scopeId: '' });
  const [password, setPassword] = useState('');
  const editable = can('core.user.write');
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['user', id] }); await qc.invalidateQueries({ queryKey: ['users'] }); };

  if (!user.data) return <Sheet open onClose={onClose} title="Usuario"><Spinner /></Sheet>;
  const u = user.data;
  const a = assign.values;
  const targets = a.scopeType === 'branch' ? branches.data ?? [] : a.scopeType === 'warehouse' ? warehouses.data ?? [] : [];

  const doAssign = () => assign.submit(async () => {
    await post(`/users/${id}/roles`, { roleId: a.roleId, scopeType: a.scopeType, scopeId: a.scopeType === 'company' ? null : a.scopeId });
    assign.setValues({ roleId: '', scopeType: 'company', scopeId: '' });
    await refresh();
    toast('Rol asignado');
  }, errorText);
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); await refresh(); toast(msg); } catch (e) { toast(errorText(e as never), 'danger'); }
  };

  return (
    <Sheet open onClose={onClose} wide title={u.fullName} description={u.email}>
      <div className="flex flex-col gap-4">
        <Section title="Roles en esta empresa">
          {u.roles.length === 0 ? <p className="text-base text-ink-soft">{u.isTenantAdmin ? 'Es administrador general: tiene acceso total sin necesidad de roles.' : 'Sin roles: no puede ver ni hacer nada en esta empresa.'}</p> : (
            <ul className="divide-y divide-line">
              {u.roles.map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2">
                  <span><span className="font-medium">{r.roleName}</span> <span className="text-ink-soft">· {r.scopeType === 'company' ? t('scope.company') : `${t(`scope.${r.scopeType}`)} ${r.scopeName}`}</span></span>
                  {editable && <Button size="sm" variant="ghost" onClick={() => act(() => del(`/users/${id}/roles/${r.id}`), 'Rol quitado')}>Quitar</Button>}
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <div className="mt-3 grid grid-cols-[1fr_10rem_1fr_auto] items-end gap-2 rounded-md bg-paper p-3">
              <Field label="Rol">{(p) => <Select {...p} value={a.roleId} onChange={(e) => assign.set('roleId', e.target.value)}><option value="">Seleccione…</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}</Field>
              <Field label="Alcance">{(p) => <Select {...p} value={a.scopeType} onChange={(e) => { assign.set('scopeType', e.target.value as never); assign.set('scopeId', ''); }}>{(['company', 'branch', 'warehouse'] as const).map((s) => <option key={s} value={s}>{t(`scope.${s}`)}</option>)}</Select>}</Field>
              <Field label="Dónde" error={assign.errors.scopeId}>{(p) => <Select {...p} disabled={a.scopeType === 'company'} value={a.scopeId} onChange={(e) => assign.set('scopeId', e.target.value)}><option value="">{a.scopeType === 'company' ? 'Todas' : 'Seleccione…'}</option>{targets.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select>}</Field>
              <Button onClick={doAssign} disabled={!a.roleId || assign.submitting}>Asignar</Button>
              {assign.formError && <div className="col-span-4"><Alert>{assign.formError}</Alert></div>}
            </div>
          )}
        </Section>
        {editable && (!u.isTenantAdmin || me.user.isTenantAdmin) && (
          <Section title="Acceso">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Nueva contraseña" hint="Mínimo 8 caracteres con letras y números.">{(p) => <Input {...p} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-64" />}</Field>
              <Button variant="secondary" disabled={password.length < 8} onClick={() => act(async () => { await put(`/users/${id}/password`, { password }); setPassword(''); }, 'Contraseña cambiada')}>Cambiar contraseña</Button>
              <span className="flex-1" />
              {u.id !== me.user.id && (
                <Button variant={u.status === 'active' ? 'danger' : 'secondary'}
                  onClick={() => act(() => patch(`/users/${id}`, { version: u.version, status: u.status === 'active' ? 'disabled' : 'active' }), u.status === 'active' ? 'Usuario deshabilitado' : 'Usuario habilitado')}>
                  {u.status === 'active' ? 'Deshabilitar usuario' : 'Habilitar usuario'}
                </Button>
              )}
            </div>
          </Section>
        )}
      </div>
    </Sheet>
  );
}

