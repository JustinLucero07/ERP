'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { ConditionBuilder } from '@/components/condition-builder';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { conditionFields, useEntityMeta } from '@/lib/meta';
import { useErrorText } from '@/lib/use-error-text';
import { EntityPicker } from '../entity-picker';

type Color = 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
interface State { code: string; label: string; kind: 'draft' | 'open' | 'done' | 'cancelled'; color: Color }
interface Step { role: string; label?: string; when?: unknown }
interface Transition { code: string; label: string; from: string[]; to: string; permission?: string; condition?: unknown; requireComment: boolean; effects: string[]; approval?: { steps: Step[] } }
interface Definition { initialState: string; states: State[]; transitions: Transition[] }
interface Workflow { id: string; entity: string; code: string; name: string; appliesWhen: unknown; definition: Definition; isActive: boolean; version: number }
interface Role { id: string; code: string; name: string }

const COLORS: Array<[Color, string]> = [['neutral', 'Gris'], ['primary', 'Azul'], ['ok', 'Verde'], ['warn', 'Ámbar'], ['danger', 'Rojo']];
const KINDS: Array<[State['kind'], string]> = [['draft', 'Borrador'], ['open', 'En curso'], ['done', 'Terminado'], ['cancelled', 'Anulado']];
const EFFECT_LABELS: Record<string, string> = { activate: 'Activar el registro', block: 'Bloquear el registro', deactivate: 'Desactivar el registro' };

const TEMPLATE: Definition = {
  initialState: 'pending',
  states: [
    { code: 'pending', label: 'Pendiente', kind: 'draft', color: 'warn' },
    { code: 'approved', label: 'Aprobado', kind: 'done', color: 'ok' },
    { code: 'rejected', label: 'Rechazado', kind: 'cancelled', color: 'danger' },
  ],
  transitions: [
    { code: 'approve', label: 'Aprobar', from: ['pending', 'rejected'], to: 'approved', requireComment: false, effects: [], approval: { steps: [{ role: 'admin', label: 'Administración' }] } },
    { code: 'reject', label: 'Rechazar', from: ['pending'], to: 'rejected', requireComment: true, effects: [] },
  ],
};

export default function WorkflowsPage() {
  const [entity, setEntity] = useState('core.party');
  const [editing, setEditing] = useState<Workflow | 'new' | null>(null);
  const q = useQuery({ queryKey: ['workflows', entity], queryFn: () => get<Workflow[]>('/workflows', { entity }) });
  return (
    <>
      <PageHeader title="Flujos de aprobación" description="Estados por los que pasa un registro y quién debe aprobar cada paso. Solo un flujo por tipo de registro puede estar activo."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" />Nuevo flujo</Button>} />
      <div className="mb-3"><EntityPicker value={entity} onChange={setEntity} /></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setEditing}
          empty={<EmptyState title="Sin flujos">Ej.: “Alta de proveedores”: los proveedores nuevos quedan pendientes hasta que el jefe de compras los apruebe.</EmptyState>}
          columns={[
            { key: 'n', header: 'Flujo', cell: (w) => <span className="font-medium">{w.name}</span> },
            { key: 's', header: 'Estados', cell: (w) => <span className="flex flex-wrap gap-1">{w.definition.states.map((s) => <Badge key={s.code} tone={s.color}>{s.label}</Badge>)}</span> },
            { key: 'v', header: 'Versión', cell: (w) => w.version, align: 'right', className: 'w-24' },
            { key: 'a', header: '', cell: (w) => (w.isActive ? <Badge tone="ok">Activo</Badge> : <Badge>Inactivo</Badge>), className: 'w-24' },
          ]} />
      )}
      {editing && <WorkflowEditor entity={entity} wf={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function WorkflowEditor({ entity, wf, onClose }: { entity: string; wf: Workflow | null; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const meta = useEntityMeta(entity);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get<Role[]>('/roles') });
  const [name, setName] = useState(wf?.name ?? 'Alta de proveedores');
  const [code, setCode] = useState(wf?.code ?? 'supplier_onboarding');
  const [appliesWhen, setAppliesWhen] = useState<unknown>(wf ? wf.appliesWhen : { in: ['supplier', { var: 'roles' }] });
  const [def, setDef] = useState<Definition>(wf?.definition ?? TEMPLATE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = conditionFields(meta.data);

  const setState = (i: number, patch: Partial<State>) => setDef({ ...def, states: def.states.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const setTr = (i: number, patch: Partial<Transition>) => setDef({ ...def, transitions: def.transitions.map((t, j) => (j === i ? { ...t, ...patch } : t)) });

  const save = async (activate?: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const saved = wf
        ? await put<Workflow>(`/workflows/${wf.id}`, { name, appliesWhen, definition: def, version: wf.version })
        : await post<Workflow>('/workflows', { entity, code, name, appliesWhen, definition: def });
      if (activate !== undefined) await post(`/workflows/${saved.id}/${activate ? 'activate' : 'deactivate'}`);
      await qc.invalidateQueries({ queryKey: ['workflows'] });
      await qc.invalidateQueries({ queryKey: ['meta'] });
      toast(activate ? 'Flujo guardado y activado' : activate === false ? 'Flujo desactivado' : 'Flujo guardado');
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? errorText(e) : 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} wide title={wf ? wf.name : 'Nuevo flujo'} description={wf ? `Versión ${wf.version}. Los cambios crean una versión nueva; los registros conservan su estado.` : undefined}
      footer={<>
        {wf?.isActive && <Button variant="danger" className="mr-auto" onClick={() => save(false)} disabled={busy}>Desactivar</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button variant="secondary" onClick={() => save()} disabled={busy}>Guardar</Button>
        {!wf?.isActive && <Button onClick={() => save(true)} disabled={busy}>Guardar y activar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Nombre">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Código" hint="Minúsculas y guion bajo">{(p) => <Input {...p} className="num" value={code} disabled={!!wf} onChange={(e) => setCode(e.target.value)} />}</Field>
        </div>
        <Section title="¿A qué registros se aplica?">
          <ConditionBuilder value={appliesWhen} onChange={setAppliesWhen} fields={fields} emptyLabel="A todos los registros nuevos" />
        </Section>

        <Section title="Estados" actions={<Button size="sm" variant="ghost" onClick={() => setDef({ ...def, states: [...def.states, { code: `estado_${def.states.length + 1}`, label: 'Nuevo estado', kind: 'open', color: 'neutral' }] })}><Plus className="size-3.5" />Agregar estado</Button>}>
          <div className="flex flex-col gap-2">
            {def.states.map((s, i) => (
              <div key={i} className="grid grid-cols-[2rem_9rem_1fr_9rem_7rem_auto] items-center gap-2">
                <input type="radio" name="initial" className="accent-primary" checked={def.initialState === s.code} onChange={() => setDef({ ...def, initialState: s.code })} aria-label={`Estado inicial: ${s.label}`} title="Estado inicial" />
                <Input aria-label="Código" className="num" value={s.code} onChange={(e) => setState(i, { code: e.target.value })} />
                <Input aria-label="Nombre" value={s.label} onChange={(e) => setState(i, { label: e.target.value })} />
                <Select aria-label="Tipo" value={s.kind} onChange={(e) => setState(i, { kind: e.target.value as State['kind'] })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                <Select aria-label="Color" value={s.color} onChange={(e) => setState(i, { color: e.target.value as Color })}>{COLORS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</Select>
                <button type="button" aria-label="Quitar estado" className="p-1 text-ink-faint hover:text-ink" onClick={() => setDef({ ...def, states: def.states.filter((_, j) => j !== i) })}><X className="size-4" /></button>
              </div>
            ))}
            <p className="text-sm text-ink-faint">El punto marca el estado con el que empieza cada registro.</p>
          </div>
        </Section>

        <Section title="Acciones (transiciones)" actions={<Button size="sm" variant="ghost" onClick={() => setDef({ ...def, transitions: [...def.transitions, { code: `accion_${def.transitions.length + 1}`, label: 'Nueva acción', from: [def.initialState], to: def.states[0]?.code ?? '', requireComment: false, effects: [] }] })}><Plus className="size-3.5" />Agregar acción</Button>}>
          <div className="flex flex-col gap-4">
            {def.transitions.map((t, i) => (
              <div key={i} className="rounded-md border border-line p-3">
                <div className="grid grid-cols-[9rem_1fr_auto] items-end gap-2">
                  <Field label="Código">{(p) => <Input {...p} className="num" value={t.code} onChange={(e) => setTr(i, { code: e.target.value })} />}</Field>
                  <Field label="Texto del botón">{(p) => <Input {...p} value={t.label} onChange={(e) => setTr(i, { label: e.target.value })} />}</Field>
                  <button type="button" aria-label="Quitar acción" className="mb-2 p-1 text-ink-faint hover:text-ink" onClick={() => setDef({ ...def, transitions: def.transitions.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <Field label="Disponible desde">
                    {(p) => <div className="flex flex-wrap gap-3" {...p}>{def.states.map((s) => <Checkbox key={s.code} label={s.label} checked={t.from.includes(s.code)} onChange={(x) => setTr(i, { from: x ? [...t.from, s.code] : t.from.filter((f) => f !== s.code) })} />)}</div>}
                  </Field>
                  <Field label="Lleva a">{(p) => <Select {...p} value={t.to} onChange={(e) => setTr(i, { to: e.target.value })}>{def.states.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</Select>}</Field>
                </div>
                <div className="mt-3 flex flex-wrap gap-4">
                  <Checkbox label="Pedir comentario" checked={t.requireComment} onChange={(x) => setTr(i, { requireComment: x })} />
                  {(meta.data?.effects ?? []).map((eff) => <Checkbox key={eff} label={EFFECT_LABELS[eff] ?? eff} checked={t.effects.includes(eff)} onChange={(x) => setTr(i, { effects: x ? [...t.effects, eff] : t.effects.filter((e) => e !== eff) })} />)}
                </div>
                <div className="mt-3">
                  <p className="mb-1.5 text-sm font-medium text-ink-soft">Aprobaciones necesarias (en orden)</p>
                  {(t.approval?.steps ?? []).map((st, k) => (
                    <div key={k} className="mb-2 grid grid-cols-[12rem_1fr_auto] gap-2">
                      <Select aria-label="Rol que aprueba" value={st.role} onChange={(e) => setTr(i, { approval: { steps: t.approval!.steps.map((x, j) => (j === k ? { ...x, role: e.target.value } : x)) } })}>
                        {roles.data?.map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}
                      </Select>
                      <ConditionBuilder value={st.when ?? null} fields={fields} emptyLabel="Siempre" onChange={(w) => setTr(i, { approval: { steps: t.approval!.steps.map((x, j) => (j === k ? { ...x, when: w ?? undefined } : x)) } })} />
                      <button type="button" aria-label="Quitar aprobación" className="self-start p-1 text-ink-faint hover:text-ink" onClick={() => {
                        const steps = t.approval!.steps.filter((_, j) => j !== k);
                        setTr(i, { approval: steps.length ? { steps } : undefined });
                      }}><X className="size-4" /></button>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setTr(i, { approval: { steps: [...(t.approval?.steps ?? []), { role: roles.data?.[0]?.code ?? 'admin' }] } })}><Plus className="size-3.5" />Agregar aprobación</Button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </Sheet>
  );
}
