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
import { ApiError, del, get, patch, post } from '@/lib/api';
import { conditionFields, useEntityMeta } from '@/lib/meta';
import { useErrorText } from '@/lib/use-error-text';
import { EntityPicker } from '../entity-picker';

type Action =
  | { type: 'block'; message: string } | { type: 'warn'; message: string } | { type: 'set_field'; field: string; value: unknown }
  | { type: 'notify'; message: string; roles: string[]; users: string[] } | { type: 'require_approval'; role: string; label?: string };
interface Rule { id: string; entity: string; trigger: string; name: string; description: string | null; condition: unknown; actions: Action[]; priority: number; stopProcessing: boolean; isActive: boolean; version: number }
interface Role { id: string; code: string; name: string }

const ACTION_LABELS: Record<Action['type'], string> = {
  block: 'Impedir y mostrar mensaje', warn: 'Mostrar advertencia', set_field: 'Asignar un valor', notify: 'Notificar a un rol', require_approval: 'Exigir aprobación de un rol',
};
const triggerLabel = (t: string) => (t === 'before_save' ? 'Al guardar' : t.startsWith('before_transition:') ? `Antes de “${t.split(':')[1]}”` : `Después de “${t.split(':')[1]}”`);

export default function RulesPage() {
  const [entity, setEntity] = useState('core.party');
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const q = useQuery({ queryKey: ['rules', entity], queryFn: () => get<Rule[]>('/rules', { entity }) });
  return (
    <>
      <PageHeader title="Reglas" description="Si se cumple una condición, el sistema impide la operación, advierte, completa un dato, notifica o pide una aprobación. Se evalúan en orden de prioridad."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" />Nueva regla</Button>} />
      <div className="mb-3"><EntityPicker value={entity} onChange={setEntity} /></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setEditing}
          empty={<EmptyState title="Sin reglas">Ej.: “Un proveedor debe tener correo” o “Advertir si el crédito supera 60 días”.</EmptyState>}
          columns={[
            { key: 'p', header: 'Prioridad', cell: (r) => r.priority, align: 'right', className: 'w-24' },
            { key: 'n', header: 'Regla', cell: (r) => <span className="font-medium">{r.name}</span> },
            { key: 't', header: 'Cuándo', cell: (r) => triggerLabel(r.trigger) },
            { key: 'a', header: 'Acciones', cell: (r) => <span className="flex flex-wrap gap-1">{r.actions.map((a, i) => <Badge key={i} tone={a.type === 'block' ? 'danger' : a.type === 'warn' ? 'warn' : 'neutral'}>{ACTION_LABELS[a.type]}</Badge>)}</span> },
            { key: 's', header: '', cell: (r) => (!r.isActive ? <Badge>Inactiva</Badge> : null), className: 'w-24' },
          ]} />
      )}
      {editing && <RuleEditor entity={entity} rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function RuleEditor({ entity, rule, onClose }: { entity: string; rule: Rule | null; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const meta = useEntityMeta(entity);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get<Role[]>('/roles') });
  const [name, setName] = useState(rule?.name ?? '');
  const [trigger, setTrigger] = useState(rule?.trigger ?? 'before_save');
  const [condition, setCondition] = useState<unknown>(rule?.condition ?? null);
  const [actions, setActions] = useState<Action[]>(rule?.actions ?? [{ type: 'block', message: '' }]);
  const [priority, setPriority] = useState(rule?.priority ?? 100);
  const [stop, setStop] = useState(rule?.stopProcessing ?? false);
  const [active, setActive] = useState(rule?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [testId, setTestId] = useState('');
  const [testResult, setTestResult] = useState<{ matched: boolean; outcome: { blocked: { message: string } | null; warnings: string[]; sets: unknown[] } } | null>(null);
  const fields = conditionFields(meta.data, trigger === 'before_save' ? [{ key: 'isNew', label: 'Es un registro nuevo', type: 'boolean' }] : [{ key: 'state', label: 'Estado actual', type: 'text' }]);
  // fields a rule may assign: a few editable base fields plus every custom field
  const writable = meta.data
    ? [...meta.data.fields.filter((f) => ['status', 'tradeName', 'notes', 'email', 'phone'].includes(f.key)),
       ...meta.data.customFields.map((f) => ({ key: `custom.${f.key}`, label: f.label.es ?? f.key }))]
    : [];
  const setAction = (i: number, a: Action) => setActions(actions.map((x, j) => (j === i ? a : x)));

  const save = async () => {
    setError(null);
    try {
      const body = { name, trigger, condition, actions, priority, stopProcessing: stop, isActive: active };
      if (rule) await patch(`/rules/${rule.id}`, { ...body, version: rule.version });
      else await post('/rules', { ...body, entity });
      await qc.invalidateQueries({ queryKey: ['rules'] });
      toast(rule ? 'Regla actualizada' : 'Regla creada');
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? errorText(e) : 'No se pudo guardar');
    }
  };
  const runTest = async () => {
    if (!rule) return;
    try { setTestResult(await post(`/rules/${rule.id}/test`, { recordId: testId.trim() })); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); }
  };

  return (
    <Sheet open onClose={onClose} wide title={rule ? rule.name : 'Nueva regla'}
      footer={<>
        {rule && <Button variant="danger" className="mr-auto" onClick={async () => { await del(`/rules/${rule.id}`); await qc.invalidateQueries({ queryKey: ['rules'] }); onClose(); }}>Eliminar</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button onClick={save}>{rule ? 'Guardar cambios' : 'Crear regla'}</Button>
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-[1fr_12rem_7rem] gap-3">
          <Field label="Nombre">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej.: Proveedor necesita correo" />}</Field>
          <Field label="Cuándo se evalúa">{(p) => (
            <Select {...p} value={trigger.startsWith('before_transition') ? 'before_transition' : trigger.startsWith('after_transition') ? 'after_transition' : 'before_save'}
              onChange={(e) => setTrigger(e.target.value === 'before_save' ? 'before_save' : `${e.target.value}:${trigger.split(':')[1] ?? 'approve'}`)}>
              <option value="before_save">Al guardar</option><option value="before_transition">Antes de una acción del flujo</option><option value="after_transition">Después de una acción del flujo</option>
            </Select>
          )}</Field>
          <Field label="Prioridad" hint="Menor primero">{(p) => <Input {...p} type="number" value={priority} onChange={(e) => setPriority(Number(e.target.value))} />}</Field>
        </div>
        {trigger.includes(':') && <Field label="Código de la acción del flujo" className="w-64">{(p) => <Input {...p} className="num" value={trigger.split(':')[1]} onChange={(e) => setTrigger(`${trigger.split(':')[0]}:${e.target.value}`)} />}</Field>}
        <Section title="Si…"><ConditionBuilder value={condition} onChange={setCondition} fields={fields} /></Section>
        <Section title="Entonces…" actions={<Button size="sm" variant="ghost" onClick={() => setActions([...actions, { type: 'warn', message: '' }])}><Plus className="size-3.5" />Agregar acción</Button>}>
          <div className="flex flex-col gap-2">
            {actions.map((a, i) => (
              <div key={i} className="grid grid-cols-[14rem_1fr_auto] items-start gap-2">
                <Select aria-label="Tipo de acción" value={a.type} onChange={(e) => {
                  const type = e.target.value as Action['type'];
                  setAction(i, type === 'set_field' ? { type, field: 'status', value: '' } : type === 'notify' ? { type, message: '', roles: [], users: [] } : type === 'require_approval' ? { type, role: roles.data?.[0]?.code ?? '' } : { type, message: '' });
                }}>
                  {(Object.keys(ACTION_LABELS) as Action['type'][]).map((t) => <option key={t} value={t}>{ACTION_LABELS[t]}</option>)}
                </Select>
                {(a.type === 'block' || a.type === 'warn') && <Input aria-label="Mensaje" placeholder="Mensaje. Use {campo} para insertar datos, ej.: {legalName}" value={a.message} onChange={(e) => setAction(i, { ...a, message: e.target.value })} />}
                {a.type === 'notify' && (
                  <div className="grid grid-cols-[1fr_12rem] gap-2">
                    <Input aria-label="Mensaje" placeholder="Mensaje de la notificación" value={a.message} onChange={(e) => setAction(i, { ...a, message: e.target.value })} />
                    <Select aria-label="Rol" value={a.roles[0] ?? ''} onChange={(e) => setAction(i, { ...a, roles: [e.target.value] })}><option value="">Rol…</option>{roles.data?.map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}</Select>
                  </div>
                )}
                {a.type === 'require_approval' && <Select aria-label="Rol" value={a.role} onChange={(e) => setAction(i, { ...a, role: e.target.value })}>{roles.data?.map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}</Select>}
                {a.type === 'set_field' && (
                  <div className="grid grid-cols-2 gap-2">
                    <Select aria-label="Campo" value={a.field} onChange={(e) => setAction(i, { ...a, field: e.target.value })}>{writable.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</Select>
                    <Input aria-label="Valor" value={String(a.value ?? '')} onChange={(e) => setAction(i, { ...a, value: e.target.value === 'true' ? true : e.target.value === 'false' ? false : e.target.value })} />
                  </div>
                )}
                <button type="button" aria-label="Quitar acción" className="p-2 text-ink-faint hover:text-ink" onClick={() => setActions(actions.filter((_, j) => j !== i))}><X className="size-4" /></button>
              </div>
            ))}
          </div>
        </Section>
        <div className="flex gap-6">
          <Checkbox label="No evaluar reglas siguientes si esta se cumple" checked={stop} onChange={setStop} />
          <Checkbox label="Activa" checked={active} onChange={setActive} />
        </div>
        {rule && (
          <Section title="Probar con un registro real">
            <div className="flex items-end gap-2">
              <Field label="Identificador del registro" className="flex-1">{(p) => <Input {...p} className="num" value={testId} onChange={(e) => setTestId(e.target.value)} placeholder="Copie el id desde la ficha del registro" />}</Field>
              <Button variant="secondary" onClick={runTest} disabled={!testId.trim()}>Probar</Button>
            </div>
            {testResult && (
              <p className="mt-2 text-base">
                {!testResult.matched ? 'La condición no se cumple para este registro.' : testResult.outcome.blocked ? `Se impediría: “${testResult.outcome.blocked.message}”.` : `Se cumple. Advertencias: ${testResult.outcome.warnings.join(', ') || 'ninguna'}.`}
              </p>
            )}
          </Section>
        )}
      </div>
    </Sheet>
  );
}
