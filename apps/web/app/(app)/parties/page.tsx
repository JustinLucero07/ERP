'use client';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Paperclip, Plus, Printer, Search } from 'lucide-react';
import { exportToExcel } from '@/components/list-tools';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments';
import { AuditTimeline } from '@/components/audit-timeline';
import { CustomFieldInputs, formatCustom } from '@/components/custom-fields';
import { WorkflowPanel } from '@/components/workflow-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { type Column, DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, del, get, openFile, patch, post } from '@/lib/api';
import { type CustomFieldDef, useEntityMeta } from '@/lib/meta';
import { useSession } from '@/lib/session';
import type { Page, Party } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { cn } from '@/lib/utils';

const ID_TYPES = ['tax_id', 'national_id', 'passport', 'foreign_id', 'final_consumer'] as const;
const ENTITY = 'core.party';
type Tone = 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
type PartyRow = Party & { code: string | null; custom: Record<string, unknown>; workflowState: { code: string; label: string; color: Tone } | null };

function PartiesPage() {
  const t = useTranslations();
  const { can } = useSession();
  const params = useSearchParams();
  const meta = useEntityMeta(ENTITY);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [selected, setSelected] = useState<string | null>(params.get('id') === 'new' ? null : params.get('id'));
  const [creating, setCreating] = useState(params.get('id') === 'new');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const roles = useQuery({ queryKey: ['party-roles'], queryFn: () => get<string[]>('/parties/roles') });
  const list = useInfiniteQuery({
    queryKey: ['parties', q, role],
    queryFn: ({ pageParam }) => get<Page<PartyRow>>('/parties', { q, role, cursor: pageParam, limit: 50 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const listCustom = (meta.data?.customFields ?? []).filter((f) => f.visibleInList);
  const hasCodes = rows.some((r) => r.code);
  const hasWorkflow = rows.some((r) => r.workflowState);

  const columns: Column<PartyRow>[] = [
    ...(hasCodes ? [{ key: 'code', header: 'Código', cell: (p: PartyRow) => <span className="num text-ink-soft">{p.code ?? '—'}</span>, className: 'w-28', exportAs: { value: (p: PartyRow) => p.code } }] : []),
    { key: 'name', header: 'Nombre', cell: (p) => <><span className="font-medium">{p.legalName}</span>{p.tradeName && <span className="ml-2 text-ink-faint">{p.tradeName}</span>}</>, exportAs: { value: (p) => p.legalName } },
    { key: 'id', header: 'Identificación', cell: (p) => <span className="num">{p.idNumber}</span>, className: 'w-40', exportAs: { value: (p) => p.idNumber } },
    { key: 'roles', header: 'Rol', cell: (p) => <span className="flex gap-1">{p.roles.map((r) => <Badge key={r}>{t(`partyRole.${r}`)}</Badge>)}</span>, exportAs: { value: (p) => p.roles.map((r) => t(`partyRole.${r}`)).join(', ') } },
    ...listCustom.map((f) => ({ key: `cf.${f.key}`, header: f.label.es ?? f.key, cell: (p: PartyRow) => formatCustom(f, p.custom?.[f.key]) })),
    ...(hasWorkflow ? [{ key: 'wf', header: 'Aprobación', cell: (p: PartyRow) => (p.workflowState ? <Badge tone={p.workflowState.color}>{p.workflowState.label}</Badge> : null), className: 'w-32' }] : []),
    { key: 'status', header: 'Estado', cell: (p) => <Badge tone={p.status === 'active' ? 'ok' : p.status === 'blocked' ? 'danger' : 'neutral'}>{t(`status.${p.status}`)}</Badge>, className: 'w-28' },
  ];

  return (
    <>
      <PageHeader
        title="Terceros"
        description="Clientes, proveedores, empleados y cualquier persona o empresa con la que se relaciona. Se registran una sola vez y los usan todos los módulos."
        actions={can('core.party.write') && <Button onClick={() => setCreating(true)}><Plus className="size-4" />Nuevo tercero</Button>}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-80">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-ink-faint" />
          <Input aria-label="Buscar" placeholder="Nombre, identificación o correo" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
        <div className="flex gap-1" role="group" aria-label="Filtrar por rol">
          {['', ...(roles.data ?? [])].map((r) => (
            <button key={r || 'all'} type="button" onClick={() => setRole(r)} aria-pressed={role === r}
              className={cn('h-8 rounded-md px-2.5 text-sm', role === r ? 'bg-ink text-paper' : 'text-ink-soft hover:bg-ink/5')}>
              {r ? t(`partyRole.${r}`) : 'Todos'}
            </button>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-2">
          {picked.size > 0 && <button type="button" className="text-sm text-ink-soft hover:underline" onClick={() => setPicked(new Set())}>Quitar selección ({picked.size})</button>}
          <Button size="sm" variant="secondary" onClick={() => void exportToExcel('Terceros', columns, picked.size ? rows.filter((r) => picked.has(r.id)) : rows)}>
            <Download className="size-4" />{picked.size ? `Exportar ${picked.size}` : 'Exportar'}
          </Button>
        </span>
      </div>
      {list.isLoading ? <Spinner /> : (
        <DataTable
          rows={rows}
          selectedId={selected}
          onRowClick={(r) => setSelected(r.id)}
          selection={{ selected: picked, onChange: setPicked }}
          empty={<EmptyState title={q || role ? 'Sin resultados' : 'Aún no hay terceros'}>{q || role ? 'Pruebe con otra búsqueda o quite el filtro.' : 'Registre su primer cliente o proveedor con el botón Nuevo tercero.'}</EmptyState>}
          columns={columns}
        />
      )}
      {list.hasNextPage && <Button variant="secondary" className="mt-3" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>Cargar más</Button>}
      <PartyForm open={creating} onClose={() => setCreating(false)} roles={roles.data ?? []} customDefs={meta.data?.customFields ?? []} onSaved={(id) => { setCreating(false); setSelected(id); }} />
      {selected && <PartyDetail id={selected} roles={roles.data ?? []} customDefs={meta.data?.customFields ?? []} onClose={() => setSelected(null)} />}
    </>
  );
}

export default function Page() {
  return <Suspense><PartiesPage /></Suspense>;
}

function emptyParty() {
  return {
    kind: 'organization' as 'person' | 'organization', idType: 'tax_id', idNumber: '', legalName: '', tradeName: '', email: '', phone: '',
    website: '', notes: '', status: 'active', roles: ['customer'] as string[], custom: {} as Record<string, unknown>, version: undefined as number | undefined,
  };
}

function PartyFields({ form, roles, editing, customDefs }: { form: ReturnType<typeof useForm<ReturnType<typeof emptyParty>>>; roles: string[]; editing: boolean; customDefs: CustomFieldDef[] }) {
  const t = useTranslations();
  const { values: v, set, errors } = form;
  const [idCheck, setIdCheck] = useState<{ valid: boolean; message?: string; warnings: string[] } | null>(null);
  const checkId = async () => {
    if (!v.idNumber) return setIdCheck(null);
    setIdCheck(await post('/parties/validate-tax-id', { idType: v.idType, idNumber: v.idNumber }).catch(() => null) as never);
  };
  const idHint = idCheck ? (idCheck.valid ? (idCheck.warnings[0] ?? 'Identificación válida') : undefined) : undefined;

  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
      <Field label="Tipo" className="col-span-2">
        {(p) => (
          <div className="flex gap-4" {...p}>
            {(['organization', 'person'] as const).map((k) => (
              <label key={k} className="inline-flex items-center gap-2"><input type="radio" className="accent-primary" checked={v.kind === k} onChange={() => set('kind', k)} />{k === 'organization' ? 'Empresa u organización' : 'Persona'}</label>
            ))}
          </div>
        )}
      </Field>
      <Field label="Tipo de identificación">
        {(p) => <Select {...p} value={v.idType} onChange={(e) => { set('idType', e.target.value); setIdCheck(null); }}>{ID_TYPES.map((i) => <option key={i} value={i}>{t(`idType.${i}`)}</option>)}</Select>}
      </Field>
      <Field label="Número" error={errors.idNumber ?? (idCheck && !idCheck.valid ? idCheck.message : undefined)} hint={idHint}>
        {(p) => <Input {...p} className="num" value={v.idNumber} onChange={(e) => { set('idNumber', e.target.value); setIdCheck(null); }} onBlur={checkId} />}
      </Field>
      <Field label={v.kind === 'person' ? 'Nombres y apellidos' : 'Razón social'} error={errors.legalName} className="col-span-2">
        {(p) => <Input {...p} value={v.legalName} onChange={(e) => set('legalName', e.target.value)} />}
      </Field>
      <Field label="Nombre comercial" error={errors.tradeName} className="col-span-2">
        {(p) => <Input {...p} value={v.tradeName} onChange={(e) => set('tradeName', e.target.value)} />}
      </Field>
      <Field label="Correo" error={errors.email}>{(p) => <Input {...p} type="email" value={v.email} onChange={(e) => set('email', e.target.value)} />}</Field>
      <Field label="Teléfono" error={errors.phone}>{(p) => <Input {...p} value={v.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
      {!editing && (
        <Field label="Roles" error={errors.roles} className="col-span-2">
          {(p) => (
            <div className="flex flex-wrap gap-3" {...p}>
              {roles.map((r) => (
                <label key={r} className="inline-flex items-center gap-2">
                  <input type="checkbox" className="accent-primary" checked={v.roles.includes(r)} onChange={(e) => set('roles', e.target.checked ? [...v.roles, r] : v.roles.filter((x) => x !== r))} />
                  {t(`partyRole.${r}`)}
                </label>
              ))}
            </div>
          )}
        </Field>
      )}
      {editing && (
        <Field label="Estado">
          {(p) => <Select {...p} value={v.status} onChange={(e) => set('status', e.target.value)}>{['active', 'inactive', 'blocked'].map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}</Select>}
        </Field>
      )}
      <Field label="Notas" className="col-span-2">{(p) => <Textarea {...p} value={v.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
      <CustomFieldInputs defs={customDefs} values={v.custom} onChange={(c) => set('custom', c)} errors={errors} />
    </div>
  );
}

const nullIfEmpty = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, val]) => [k, val === '' ? null : val]));

function PartyForm({ open, onClose, roles, customDefs, onSaved }: { open: boolean; onClose(): void; roles: string[]; customDefs: CustomFieldDef[]; onSaved(id: string): void }) {
  const form = useForm(emptyParty());
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const save = () => form.submit(async (v) => {
    const { version: _, status: __, custom, ...body } = v;
    const created = await post<Party>('/parties', { ...nullIfEmpty(body), custom });
    await qc.invalidateQueries({ queryKey: ['parties'] });
    toast(created.warnings?.length ? `Tercero creado. Atención: ${created.warnings.join(' · ')}` : 'Tercero creado');
    form.setValues(emptyParty());
    onSaved(created.id);
  }, errorText);

  return (
    <Sheet open={open} onClose={onClose} title="Nuevo tercero" description="La identificación se valida con las reglas del país de la empresa."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={save} disabled={form.submitting}>Crear tercero</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <PartyFields form={form} roles={roles} editing={false} customDefs={customDefs} />
    </Sheet>
  );
}

function PartyDetail({ id, roles, customDefs, onClose }: { id: string; roles: string[]; customDefs: CustomFieldDef[]; onClose(): void }) {
  const t = useTranslations();
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [tab, setTab] = useState<'data' | 'addresses' | 'contacts' | 'files' | 'history'>('data');
  const party = useQuery({ queryKey: ['party', id], queryFn: () => get<PartyRow>(`/parties/${id}`) });
  const form = useForm(emptyParty());
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  if (party.data && loadedVersion !== party.data.version) {
    const p = party.data;
    form.setValues({ ...emptyParty(), ...Object.fromEntries(Object.entries(p).map(([k, val]) => [k, val ?? ''])), roles: p.roles, custom: p.custom ?? {}, version: p.version } as never);
    setLoadedVersion(p.version);
  }
  const refresh = async (data?: Party) => {
    if (data) qc.setQueryData(['party', id], data);
    else await qc.invalidateQueries({ queryKey: ['party', id] });
    await qc.invalidateQueries({ queryKey: ['parties'] });
    await qc.invalidateQueries({ queryKey: ['audit', 'core.party', id] });
  };
  const save = () => form.submit(async (v) => {
    const { roles: _, custom, ...body } = v;
    const updated = await patch<Party>(`/parties/${id}`, { ...nullIfEmpty(body), custom });
    await refresh(updated);
    toast(updated.warnings?.length ? `Cambios guardados. Atención: ${updated.warnings.join(' · ')}` : 'Cambios guardados');
  }, errorText);
  const toggleRole = async (r: string, on: boolean) => {
    try {
      await refresh(on ? await post<Party>(`/parties/${id}/roles`, { roleCode: r }) : await del<Party>(`/parties/${id}/roles/${r}`));
    } catch (e) { toast(errorText(e as ApiError), 'danger'); }
  };
  const remove = async () => {
    if (!confirm('¿Eliminar este tercero? Dejará de aparecer en las búsquedas. El historial se conserva.')) return;
    try { await del(`/parties/${id}`); await refresh(); toast('Tercero eliminado'); onClose(); } catch (e) { toast(errorText(e as ApiError), 'danger'); }
  };
  const print = async () => {
    try { await openFile(`/records/${ENTITY}/${id}/print`); } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'No se pudo generar el PDF', 'danger'); }
  };
  const editable = can('core.party.write');
  const p = party.data;

  return (
    <Sheet open onClose={onClose} wide title={p?.legalName ?? 'Tercero'}
      description={p ? `${p.code ? `${p.code} · ` : ''}${t(`idType.${p.idType}`)} ${p.idNumber}` : undefined}
      footer={tab === 'data' && editable ? <>
        {can('core.party.delete') && <Button variant="danger" className="mr-auto" onClick={remove}>Eliminar</Button>}
        <Button variant="secondary" onClick={print}><Printer className="size-4" />Imprimir</Button>
        <Button onClick={save} disabled={form.submitting}>Guardar cambios</Button>
      </> : undefined}>
      {!p ? <Spinner /> : (
        <>
          <WorkflowPanel entity={ENTITY} recordId={id} onChanged={() => refresh()} />
          <div className="mb-4 flex gap-1 border-b border-line" role="tablist">
            {([['data', 'Datos'], ['addresses', `Direcciones (${p.addresses?.length ?? 0})`], ['contacts', `Contactos (${p.contacts?.length ?? 0})`], ['files', 'Archivos'], ['history', 'Historial']] as const).map(([k, label]) => (
              <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cn('-mb-px border-b-2 px-3 py-2 text-base', tab === k ? 'border-primary font-medium text-ink' : 'border-transparent text-ink-soft hover:text-ink')}>
                {k === 'files' && <Paperclip className="mr-1 inline size-3.5" />}{label}
              </button>
            ))}
          </div>
          {tab === 'data' && (
            <>
              {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <span className="text-sm text-ink-soft">Roles:</span>
                {roles.map((r) => (
                  <label key={r} className="inline-flex items-center gap-1.5 text-base">
                    <input type="checkbox" className="accent-primary" disabled={!editable} checked={p.roles.includes(r)} onChange={(e) => void toggleRole(r, e.target.checked)} />{t(`partyRole.${r}`)}
                  </label>
                ))}
              </div>
              <fieldset disabled={!editable}><PartyFields form={form} roles={roles} editing customDefs={customDefs} /></fieldset>
            </>
          )}
          {tab === 'addresses' && <AddressList party={p} editable={editable} onChange={refresh} />}
          {tab === 'contacts' && <ContactList party={p} editable={editable} onChange={refresh} />}
          {tab === 'files' && <AttachmentsPanel entity={ENTITY} recordId={id} editable={editable} />}
          {tab === 'history' && <AuditTimeline table="core.party" recordId={id} />}
        </>
      )}
    </Sheet>
  );
}

function AddressList({ party, editable, onChange }: { party: Party; editable: boolean; onChange(p: Party): Promise<void> }) {
  const errorText = useErrorText();
  const form = useForm({ line1: '', city: '', region: '', countryCode: 'EC', isDefault: false });
  const add = () => form.submit(async (v) => { await onChange(await post<Party>(`/parties/${party.id}/addresses`, v)); form.setValues({ line1: '', city: '', region: '', countryCode: 'EC', isDefault: false }); }, errorText);
  return (
    <div className="flex flex-col gap-3">
      {party.addresses?.length ? party.addresses.map((a) => (
        <div key={a.id} className="flex items-start justify-between rounded-md border border-line px-3 py-2">
          <div><p className="font-medium">{a.line1}{a.isDefault && <Badge tone="primary" className="ml-2">Principal</Badge>}</p><p className="text-sm text-ink-soft">{[a.city, a.region, a.countryCode].filter(Boolean).join(', ')}</p></div>
          {editable && <Button size="sm" variant="ghost" onClick={async () => onChange(await del<Party>(`/parties/${party.id}/addresses/${a.id}`))}>Quitar</Button>}
        </div>
      )) : <p className="text-base text-ink-soft">Sin direcciones registradas.</p>}
      {editable && (
        <div className="grid grid-cols-3 gap-2 rounded-md bg-paper p-3">
          <Field label="Dirección" error={form.errors.line1} className="col-span-3">{(p) => <Input {...p} value={form.values.line1} onChange={(e) => form.set('line1', e.target.value)} />}</Field>
          <Field label="Ciudad">{(p) => <Input {...p} value={form.values.city} onChange={(e) => form.set('city', e.target.value)} />}</Field>
          <Field label="Provincia">{(p) => <Input {...p} value={form.values.region} onChange={(e) => form.set('region', e.target.value)} />}</Field>
          <div className="flex items-end"><Button variant="secondary" onClick={add} disabled={form.submitting}>Agregar dirección</Button></div>
        </div>
      )}
    </div>
  );
}

function ContactList({ party, editable, onChange }: { party: Party; editable: boolean; onChange(p: Party): Promise<void> }) {
  const errorText = useErrorText();
  const blank = { name: '', position: '', email: '', phone: '' };
  const form = useForm(blank);
  const add = () => form.submit(async (v) => { await onChange(await post<Party>(`/parties/${party.id}/contacts`, nullIfEmpty(v))); form.setValues(blank); }, errorText);
  return (
    <div className="flex flex-col gap-3">
      {party.contacts?.length ? party.contacts.map((c) => (
        <div key={c.id} className="flex items-start justify-between rounded-md border border-line px-3 py-2">
          <div><p className="font-medium">{c.name}{c.position && <span className="ml-2 font-normal text-ink-soft">{c.position}</span>}</p><p className="text-sm text-ink-soft">{[c.email, c.phone].filter(Boolean).join(' / ') || 'Sin datos de contacto'}</p></div>
          {editable && <Button size="sm" variant="ghost" onClick={async () => onChange(await del<Party>(`/parties/${party.id}/contacts/${c.id}`))}>Quitar</Button>}
        </div>
      )) : <p className="text-base text-ink-soft">Sin contactos registrados.</p>}
      {editable && (
        <div className="grid grid-cols-2 gap-2 rounded-md bg-paper p-3">
          <Field label="Nombre" error={form.errors.name}>{(p) => <Input {...p} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
          <Field label="Cargo">{(p) => <Input {...p} value={form.values.position} onChange={(e) => form.set('position', e.target.value)} />}</Field>
          <Field label="Correo" error={form.errors.email}>{(p) => <Input {...p} type="email" value={form.values.email} onChange={(e) => form.set('email', e.target.value)} />}</Field>
          <Field label="Teléfono">{(p) => <Input {...p} value={form.values.phone} onChange={(e) => form.set('phone', e.target.value)} />}</Field>
          <div className="col-span-2"><Button variant="secondary" onClick={add} disabled={form.submitting}>Agregar contacto</Button></div>
        </div>
      )}
    </div>
  );
}
