'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { type ChecklistTpl, type Crew, type Technician, useChecklists, useCrews, useTechnicians } from '@/lib/verticals';

type Edit =
  | { kind: 'tech'; id: string | null; f: { code: string; idType: string; idNumber: string; legalName: string; email: string; userId: string; hourlyCost: string; skills: string; isActive: boolean } }
  | { kind: 'crew'; id: string | null; f: { code: string; name: string; technicianIds: string[]; isActive: boolean } }
  | { kind: 'check'; id: string | null; f: { code: string; name: string; isActive: boolean; items: Array<{ key: string; label: string; required: boolean }> } };

export default function ResourcesPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const techs = useTechnicians();
  const crews = useCrews();
  const checklists = useChecklists();
  const users = useQuery({ queryKey: ['users'], enabled: can('core.user.read'), retry: false, queryFn: () => get<Array<{ id: string; fullName: string; email: string }>>('/users').catch(() => []) });
  const [edit, setEdit] = useState<Edit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const manage = can('field_services.resource.manage');
  const techName = (id: string) => techs.data?.find((t) => t.id === id)?.name ?? '—';
  const openTech = (t?: Technician) => { setError(null); setEdit({ kind: 'tech', id: t?.id ?? null, f: { code: t?.code ?? '', idType: 'national_id', idNumber: t?.idNumber ?? '', legalName: t?.name ?? '', email: t?.email ?? '',
    userId: t?.userId ?? '', hourlyCost: t ? String(Number(t.hourlyCost)) : '', skills: t?.skills.join(', ') ?? '', isActive: t?.isActive ?? true } }); };
  const openCrew = (c?: Crew) => { setError(null); setEdit({ kind: 'crew', id: c?.id ?? null, f: { code: c?.code ?? '', name: c?.name ?? '', technicianIds: c?.technicianIds ?? [], isActive: c?.isActive ?? true } }); };
  const openCheck = (c?: ChecklistTpl) => { setError(null); setEdit({ kind: 'check', id: c?.id ?? null, f: { code: c?.code ?? '', name: c?.name ?? '', isActive: c?.isActive ?? true, items: c?.items ?? [{ key: '', label: '', required: true }] } }); };
  const save = async () => {
    if (!edit) return;
    setError(null);
    try {
      if (edit.kind === 'tech') {
        const f = edit.f;
        const body = { code: f.code, userId: f.userId || null, hourlyCost: f.hourlyCost || '0', skills: f.skills.split(',').map((s) => s.trim()).filter(Boolean), isActive: f.isActive,
          party: edit.id ? null : { idType: f.idType, idNumber: f.idNumber, legalName: f.legalName, email: f.email || null } };
        await (edit.id ? put(`/field-services/technicians/${edit.id}`, body) : post('/field-services/technicians', body));
        await qc.invalidateQueries({ queryKey: ['fs-technicians'] });
      } else if (edit.kind === 'crew') {
        await (edit.id ? put(`/field-services/crews/${edit.id}`, edit.f) : post('/field-services/crews', edit.f));
        await qc.invalidateQueries({ queryKey: ['fs-crews'] });
      } else {
        const items = edit.f.items.filter((i) => i.label).map((i, n) => ({ ...i, key: i.key || `item${n + 1}` }));
        await (edit.id ? put(`/field-services/checklists/${edit.id}`, { ...edit.f, items }) : post('/field-services/checklists', { ...edit.f, items }));
        await qc.invalidateQueries({ queryKey: ['fs-checklists'] });
      }
      toast('Guardado'); setEdit(null);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <>
      <PageHeader title="Técnicos, cuadrillas y checklists" description="Recursos para programar las visitas. El costo por hora de cada técnico alimenta el costo de mano de obra de las órdenes de trabajo." />
      <div className="flex flex-col gap-6">
        <Section title="Técnicos" actions={manage && <Button size="sm" onClick={() => openTech()}><Plus className="size-3.5" />Nuevo técnico</Button>}>
          <DataTable rows={techs.data ?? []} onRowClick={manage ? openTech : undefined} empty={<EmptyState title="Sin técnicos" />} columns={[
            { key: 'c', header: 'Código', cell: (t) => <span className="num">{t.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (t) => t.name },
            { key: 'i', header: 'Identificación', cell: (t) => <span className="num">{t.idNumber}</span> },
            { key: 'h', header: 'Costo por hora', cell: (t) => fmtMoney(t.hourlyCost), align: 'right' },
            { key: 'u', header: 'App móvil', cell: (t) => (t.userId ? <Badge tone="ok">Con usuario</Badge> : <span className="text-ink-faint">—</span>) },
            { key: 's', header: 'Especialidades', cell: (t) => t.skills.join(', ') || '—' }, { key: 'a', header: '', cell: (t) => !t.isActive && <Badge>Inactivo</Badge>, className: 'w-24' },
          ]} />
        </Section>
        <Section title="Cuadrillas" actions={manage && <Button size="sm" onClick={() => openCrew()}><Plus className="size-3.5" />Nueva cuadrilla</Button>}>
          <DataTable rows={crews.data ?? []} onRowClick={manage ? openCrew : undefined} empty={<EmptyState title="Sin cuadrillas" />} columns={[
            { key: 'c', header: 'Código', cell: (c) => <span className="num">{c.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (c) => c.name },
            { key: 'm', header: 'Integrantes', cell: (c) => c.technicianIds.map(techName).join(', ') || '—' }, { key: 'a', header: '', cell: (c) => !c.isActive && <Badge>Inactiva</Badge>, className: 'w-24' },
          ]} />
        </Section>
        <Section title="Checklists" actions={manage && <Button size="sm" onClick={() => openCheck()}><Plus className="size-3.5" />Nuevo checklist</Button>}>
          <DataTable rows={checklists.data ?? []} onRowClick={manage ? openCheck : undefined} empty={<EmptyState title="Sin checklists" />} columns={[
            { key: 'c', header: 'Código', cell: (c) => <span className="num">{c.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (c) => c.name },
            { key: 'i', header: 'Puntos', cell: (c) => `${c.items.length} (${c.items.filter((i) => i.required).length} obligatorios)` }, { key: 'a', header: '', cell: (c) => !c.isActive && <Badge>Inactivo</Badge>, className: 'w-24' },
          ]} />
        </Section>
      </div>
      {edit && (
        <Sheet open onClose={() => setEdit(null)} title={{ tech: 'Técnico', crew: 'Cuadrilla', check: 'Checklist' }[edit.kind]} footer={<Button onClick={save}>Guardar</Button>}>
          {error && <div className="mb-3"><Alert>{error}</Alert></div>}
          {edit.kind === 'tech' && (() => { const f = edit.f; const set = (k: keyof typeof f, v: string | boolean) => setEdit({ ...edit, f: { ...f, [k]: v } }); return (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase())} />}</Field>
                <Field label="Costo por hora">{(p) => <Input {...p} className="num" value={f.hourlyCost} onChange={(e) => set('hourlyCost', e.target.value.replace(',', '.'))} />}</Field>
              </div>
              {!edit.id && <>
                <Field label="Nombre completo">{(p) => <Input {...p} value={f.legalName} onChange={(e) => set('legalName', e.target.value)} />}</Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Tipo de identificación">{(p) => <Select {...p} value={f.idType} onChange={(e) => set('idType', e.target.value)}><option value="national_id">Cédula</option><option value="passport">Pasaporte</option><option value="foreign_id">Identificación del exterior</option></Select>}</Field>
                  <Field label="Número">{(p) => <Input {...p} value={f.idNumber} onChange={(e) => set('idNumber', e.target.value)} />}</Field>
                </div>
                <Field label="Correo">{(p) => <Input {...p} type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
              </>}
              <Field label="Usuario de la app móvil" hint="Con rol Técnico de campo: solo ve y cierra sus propias órdenes">{(p) => <Select {...p} value={f.userId} onChange={(e) => set('userId', e.target.value)}><option value="">Sin usuario</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.fullName} · {u.email}</option>)}</Select>}</Field>
              <Field label="Especialidades" hint="Separadas por coma">{(p) => <Input {...p} value={f.skills} onChange={(e) => set('skills', e.target.value)} />}</Field>
              <Checkbox label="Activo" checked={f.isActive} onChange={(v) => set('isActive', v)} />
            </div>
          ); })()}
          {edit.kind === 'crew' && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-[8rem_1fr] gap-3">
                <Field label="Código">{(p) => <Input {...p} value={edit.f.code} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, code: e.target.value.toUpperCase() } })} />}</Field>
                <Field label="Nombre">{(p) => <Input {...p} value={edit.f.name} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, name: e.target.value } })} />}</Field>
              </div>
              <p className="text-sm font-medium text-ink-soft">Integrantes</p>
              {techs.data?.filter((t) => t.isActive).map((t) => <Checkbox key={t.id} label={t.name} checked={edit.f.technicianIds.includes(t.id)}
                onChange={(v) => setEdit({ ...edit, f: { ...edit.f, technicianIds: v ? [...edit.f.technicianIds, t.id] : edit.f.technicianIds.filter((x) => x !== t.id) } })} />)}
              <Checkbox label="Activa" checked={edit.f.isActive} onChange={(v) => setEdit({ ...edit, f: { ...edit.f, isActive: v } })} />
            </div>
          )}
          {edit.kind === 'check' && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-[8rem_1fr] gap-3">
                <Field label="Código">{(p) => <Input {...p} value={edit.f.code} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, code: e.target.value.toUpperCase() } })} />}</Field>
                <Field label="Nombre">{(p) => <Input {...p} value={edit.f.name} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, name: e.target.value } })} />}</Field>
              </div>
              <p className="text-sm font-medium text-ink-soft">Puntos a verificar</p>
              {edit.f.items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
                  <Input aria-label="Punto" value={it.label} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, items: edit.f.items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) } })} />
                  <Checkbox label="Obligatorio" checked={it.required} onChange={(v) => setEdit({ ...edit, f: { ...edit.f, items: edit.f.items.map((x, j) => (j === i ? { ...x, required: v } : x)) } })} />
                  <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setEdit({ ...edit, f: { ...edit.f, items: edit.f.items.filter((_, j) => j !== i) } })}><X className="size-4" /></button>
                </div>
              ))}
              <Button size="sm" variant="ghost" className="self-start" onClick={() => setEdit({ ...edit, f: { ...edit.f, items: [...edit.f.items, { key: '', label: '', required: true }] } })}><Plus className="size-3.5" />Agregar punto</Button>
              <Checkbox label="Activo" checked={edit.f.isActive} onChange={(v) => setEdit({ ...edit, f: { ...edit.f, isActive: v } })} />
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
