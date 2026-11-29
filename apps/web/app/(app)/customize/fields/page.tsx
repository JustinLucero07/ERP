'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, patch, post } from '@/lib/api';
import type { CustomFieldDef } from '@/lib/meta';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { EntityPicker } from '../entity-picker';

const TYPES = ['text', 'long_text', 'number', 'money', 'date', 'datetime', 'boolean', 'select', 'multiselect', 'relation', 'file'];

export default function CustomFieldsPage() {
  const t = useTranslations('fieldType');
  const [entity, setEntity] = useState('core.party');
  const [editing, setEditing] = useState<CustomFieldDef | 'new' | null>(null);
  const q = useQuery({ queryKey: ['custom-fields', entity], queryFn: () => get<CustomFieldDef[]>('/custom-fields', { entity }) });
  return (
    <>
      <PageHeader title="Campos personalizados" description="Agregue datos propios de su negocio a cualquier registro. Aparecen solos en los formularios y se pueden usar en reglas, flujos y plantillas."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" />Nuevo campo</Button>} />
      <div className="mb-3"><EntityPicker value={entity} onChange={setEntity} /></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setEditing}
          empty={<EmptyState title="Sin campos personalizados">Ej.: “Registro sanitario” para una fábrica o “Graduación” para una óptica.</EmptyState>}
          columns={[
            { key: 'l', header: 'Nombre', cell: (f) => <><span className="font-medium">{f.label.es}</span>{f.required && <Badge tone="warn" className="ml-2">Obligatorio</Badge>}</> },
            { key: 'k', header: 'Clave', cell: (f) => <span className="num text-ink-soft">custom.{f.key}</span> },
            { key: 't', header: 'Tipo', cell: (f) => t(f.type) },
            { key: 'g', header: 'Grupo', cell: (f) => f.groupName ?? <span className="text-ink-faint">—</span> },
            { key: 'v', header: 'En listas', cell: (f) => (f.visibleInList ? 'Sí' : 'No'), className: 'w-24' },
            { key: 'a', header: 'Estado', cell: (f) => <Badge tone={f.isActive ? 'ok' : 'neutral'}>{f.isActive ? 'Activo' : 'Inactivo'}</Badge>, className: 'w-24' },
          ]} />
      )}
      {editing && <FieldSheet entity={entity} def={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function FieldSheet({ entity, def, onClose }: { entity: string; def: CustomFieldDef | null; onClose(): void }) {
  const t = useTranslations('fieldType');
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({
    label: def?.label.es ?? '', key: def?.key ?? '', type: def?.type ?? 'text', required: def?.required ?? false,
    groupName: def?.groupName ?? '', sortOrder: def?.sortOrder ?? 0, visibleInList: def?.visibleInList ?? false, filterable: def?.filterable ?? false,
    isActive: def?.isActive ?? true, options: def?.options ?? [] as Array<{ value: string; label: string }>,
    min: def?.validation.min as number | undefined, max: def?.validation.max as number | undefined, pattern: (def?.validation.pattern as string) ?? '',
    relationEntity: def?.relationEntity ?? 'core.party',
  });
  const v = form.values;
  const autoKey = (label: string) => label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 50);
  const save = () => form.submit(async () => {
    const validation: Record<string, unknown> = {};
    if (v.min !== undefined && !Number.isNaN(v.min)) validation.min = v.min;
    if (v.max !== undefined && !Number.isNaN(v.max)) validation.max = v.max;
    if (v.pattern) validation.pattern = v.pattern;
    const body = {
      label: { es: v.label }, required: v.required, groupName: v.groupName || null, sortOrder: v.sortOrder, visibleInList: v.visibleInList,
      filterable: v.filterable, isActive: v.isActive, options: v.options.filter((o) => o.value), validation,
      relationEntity: v.type === 'relation' ? v.relationEntity : null,
    };
    if (def) await patch(`/custom-fields/${def.id}`, { ...body, version: def.version });
    else await post('/custom-fields', { ...body, entity, key: v.key, type: v.type });
    await qc.invalidateQueries({ queryKey: ['custom-fields'] });
    await qc.invalidateQueries({ queryKey: ['meta'] });
    toast(def ? 'Campo actualizado' : 'Campo creado');
    onClose();
  }, errorText);
  const hasOptions = v.type === 'select' || v.type === 'multiselect';
  return (
    <Sheet open onClose={onClose} title={def ? def.label.es ?? def.key : 'Nuevo campo'} description={def ? 'La clave y el tipo no se pueden cambiar una vez creado el campo.' : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={save} disabled={form.submitting}>{def ? 'Guardar cambios' : 'Crear campo'}</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Nombre visible" error={form.errors['label'] ?? form.errors['label.es']} className="col-span-2">
          {(p) => <Input {...p} value={v.label} onChange={(e) => { form.set('label', e.target.value); if (!def) form.set('key', autoKey(e.target.value)); }} />}
        </Field>
        <Field label="Clave interna" error={form.errors.key} hint="Se usa en reglas y plantillas: custom.clave">
          {(p) => <Input {...p} className="num" value={v.key} disabled={!!def} onChange={(e) => form.set('key', e.target.value)} />}
        </Field>
        <Field label="Tipo">{(p) => <Select {...p} value={v.type} disabled={!!def} onChange={(e) => form.set('type', e.target.value)}>{TYPES.map((x) => <option key={x} value={x}>{t(x)}</option>)}</Select>}</Field>
        {hasOptions && (
          <Field label="Opciones" error={form.errors.options} className="col-span-2">
            {(p) => (
              <div className="flex flex-col gap-1.5" {...p}>
                {v.options.map((o, i) => (
                  <div key={i} className="grid grid-cols-[8rem_1fr_auto] gap-2">
                    <Input aria-label="Valor" placeholder="valor" value={o.value} onChange={(e) => form.set('options', v.options.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                    <Input aria-label="Texto" placeholder="Texto visible" value={o.label} onChange={(e) => form.set('options', v.options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                    <button type="button" aria-label="Quitar opción" className="p-1 text-ink-faint hover:text-ink" onClick={() => form.set('options', v.options.filter((_, j) => j !== i))}><X className="size-4" /></button>
                  </div>
                ))}
                <Button size="sm" variant="ghost" className="self-start" onClick={() => form.set('options', [...v.options, { value: '', label: '' }])}><Plus className="size-3.5" />Agregar opción</Button>
              </div>
            )}
          </Field>
        )}
        {(v.type === 'number') && <>
          <Field label="Mínimo">{(p) => <Input {...p} type="number" value={v.min ?? ''} onChange={(e) => form.set('min', e.target.value === '' ? undefined : Number(e.target.value))} />}</Field>
          <Field label="Máximo">{(p) => <Input {...p} type="number" value={v.max ?? ''} onChange={(e) => form.set('max', e.target.value === '' ? undefined : Number(e.target.value))} />}</Field>
        </>}
        {v.type === 'text' && <Field label="Formato (expresión regular)" error={form.errors['validation.pattern']} hint="Opcional. Ej.: ^[A-Z]{3}-\d{4}$" className="col-span-2">{(p) => <Input {...p} className="num" value={v.pattern} onChange={(e) => form.set('pattern', e.target.value)} />}</Field>}
        {v.type === 'relation' && <Field label="Se relaciona con" error={form.errors.relationEntity}>{(p) => <Select {...p} value={v.relationEntity} disabled={!!def} onChange={(e) => form.set('relationEntity', e.target.value)}><option value="core.party">Terceros</option></Select>}</Field>}
        <Field label="Grupo en el formulario" hint="Ej.: Datos sanitarios">{(p) => <Input {...p} value={v.groupName} onChange={(e) => form.set('groupName', e.target.value)} />}</Field>
        <Field label="Orden">{(p) => <Input {...p} type="number" value={v.sortOrder} onChange={(e) => form.set('sortOrder', Number(e.target.value))} />}</Field>
        <div className="col-span-2 flex flex-col gap-2">
          <Checkbox label="Obligatorio" checked={v.required} onChange={(x) => form.set('required', x)} />
          <Checkbox label="Mostrar como columna en las listas" checked={v.visibleInList} onChange={(x) => form.set('visibleInList', x)} />
          <Checkbox label="Activo (si lo desactiva, los datos guardados se conservan)" checked={v.isActive} onChange={(x) => form.set('isActive', x)} />
        </div>
      </div>
    </Sheet>
  );
}
