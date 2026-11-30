'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { type ApptType, FIELD_TYPES, type FieldType, type Practitioner, type RecordTemplate, type Section as TplSection, useApptTypes, usePractitioners, useTemplates } from '@/lib/clinic';
import { useErrorText } from '@/lib/use-error-text';
import { WEEKDAYS } from '@/lib/verticals';

type Edit = { kind: 'practitioner'; item: Practitioner | null } | { kind: 'type'; item: ApptType | null } | { kind: 'template'; item: RecordTemplate | null };
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'campo';

export default function SetupPage() {
  const prs = usePractitioners();
  const types = useApptTypes();
  const tpls = useTemplates();
  const [edit, setEdit] = useState<Edit | null>(null);
  return (
    <>
      <PageHeader title="Configuración de la clínica / óptica" description="Profesionales y su horario, tipos de cita y plantillas de historia clínica. Cambiar una plantilla no altera las atenciones ya registradas." />
      <div className="flex flex-col gap-6">
        <Section title="Profesionales" actions={<Button size="sm" onClick={() => setEdit({ kind: 'practitioner', item: null })}><Plus className="size-3.5" />Nuevo profesional</Button>}>
          <DataTable rows={prs.data ?? []} onRowClick={(p) => setEdit({ kind: 'practitioner', item: p })} empty={<EmptyState title="Sin profesionales" />} columns={[
            { key: 'c', header: 'Código', cell: (p) => <span className="num">{p.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (p) => p.name },
            { key: 's', header: 'Especialidad', cell: (p) => p.specialty }, { key: 'l', header: 'Registro', cell: (p) => p.licenseNumber ?? '—' },
            { key: 'h', header: 'Horario', cell: (p) => p.schedule.map((b) => `${WEEKDAYS[b.weekday - 1]![1]} ${b.startTime}–${b.endTime}`).join(' · ') || '—' },
            { key: 'a', header: '', cell: (p) => !p.isActive && <Badge>Inactivo</Badge>, className: 'w-24' },
          ]} />
        </Section>
        <Section title="Tipos de cita" actions={<Button size="sm" onClick={() => setEdit({ kind: 'type', item: null })}><Plus className="size-3.5" />Nuevo tipo</Button>}>
          <DataTable rows={types.data ?? []} onRowClick={(t) => setEdit({ kind: 'type', item: t })} empty={<EmptyState title="Sin tipos de cita" />} columns={[
            { key: 'c', header: 'Código', cell: (t) => <span className="num">{t.code}</span>, className: 'w-24' }, { key: 'n', header: 'Nombre', cell: (t) => t.name },
            { key: 'm', header: 'Duración', cell: (t) => `${t.minutes} min` }, { key: 't', header: 'Plantilla', cell: (t) => tpls.data?.find((x) => x.id === t.recordTemplateId)?.name ?? '—' },
            { key: 's', header: 'Factura', cell: (t) => (t.serviceProductId ? 'Sí' : <span className="text-warn">Sin servicio</span>) },
          ]} />
        </Section>
        <Section title="Plantillas de historia clínica" actions={<Button size="sm" onClick={() => setEdit({ kind: 'template', item: null })}><Plus className="size-3.5" />Nueva plantilla</Button>}>
          <DataTable rows={tpls.data ?? []} onRowClick={(t) => setEdit({ kind: 'template', item: t })} empty={<EmptyState title="Sin plantillas" />} columns={[
            { key: 'c', header: 'Código', cell: (t) => <span className="num">{t.code}</span>, className: 'w-28' }, { key: 'n', header: 'Nombre', cell: (t) => <>{t.name} <span className="text-sm text-ink-faint">v{t.version}</span></> },
            { key: 's', header: 'Especialidad', cell: (t) => t.specialty ?? '—' }, { key: 'f', header: 'Campos', cell: (t) => t.sections.reduce((a, s) => a + s.fields.length, 0) },
            { key: 'a', header: '', cell: (t) => !t.isActive && <Badge>Inactiva</Badge>, className: 'w-24' },
          ]} />
        </Section>
      </div>
      {edit?.kind === 'practitioner' && <PractitionerSheet item={edit.item} onClose={() => setEdit(null)} />}
      {edit?.kind === 'type' && <TypeSheet item={edit.item} onClose={() => setEdit(null)} />}
      {edit?.kind === 'template' && <TemplateSheet item={edit.item} onClose={() => setEdit(null)} />}
    </>
  );
}

function useSave(keys: string[], onDone: () => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const save = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); for (const k of keys) await qc.invalidateQueries({ queryKey: [k] }); toast('Guardado'); onDone(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return { error, save };
}

function PractitionerSheet({ item, onClose }: { item: Practitioner | null; onClose(): void }) {
  const users = useQuery({ queryKey: ['users'], retry: false, queryFn: () => get<Array<{ id: string; fullName: string; email: string }>>('/users').catch(() => []) });
  const [f, setF] = useState({ code: item?.code ?? '', specialty: item?.specialty ?? '', licenseNumber: item?.licenseNumber ?? '', color: item?.color ?? '#0e5a6b', userId: item?.userId ?? '',
    isActive: item?.isActive ?? true, idNumber: '', legalName: '', schedule: item?.schedule ?? [{ weekday: 1, startTime: '09:00', endTime: '13:00' }] });
  const { error, save } = useSave(['clinic-practitioners'], onClose);
  const body = { code: f.code, specialty: f.specialty, licenseNumber: f.licenseNumber || null, color: f.color, userId: f.userId || null, isActive: f.isActive, schedule: f.schedule,
    ...(item ? {} : { party: { idType: 'national_id', idNumber: f.idNumber, legalName: f.legalName } }) };
  return (
    <Sheet open onClose={onClose} title={item ? item.name : 'Nuevo profesional'} footer={<Button onClick={() => void save(() => (item ? put(`/optics/practitioners/${item.id}`, body) : post('/optics/practitioners', body)))}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        {!item && <div className="grid grid-cols-2 gap-3">
          <Field label="Nombre completo">{(p) => <Input {...p} value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} />}</Field>
          <Field label="Cédula">{(p) => <Input {...p} value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} />}</Field>
        </div>}
        <div className="grid grid-cols-3 gap-3">
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Especialidad">{(p) => <Input {...p} value={f.specialty} onChange={(e) => setF({ ...f, specialty: e.target.value })} />}</Field>
          <Field label="Registro profesional">{(p) => <Input {...p} value={f.licenseNumber} onChange={(e) => setF({ ...f, licenseNumber: e.target.value })} />}</Field>
        </div>
        <Field label="Usuario" hint="Solo este usuario podrá firmar sus atenciones">{(p) => <Select {...p} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="">Sin usuario</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.fullName} · {u.email}</option>)}</Select>}</Field>
        <p className="text-sm font-medium text-ink-soft">Horario de atención</p>
        {f.schedule.map((b, i) => (
          <div key={i} className="grid grid-cols-[8rem_8rem_8rem_auto] gap-2">
            <Select aria-label="Día" value={b.weekday} onChange={(e) => setF({ ...f, schedule: f.schedule.map((x, j) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)) })}>{WEEKDAYS.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</Select>
            <Input aria-label="Desde" type="time" value={b.startTime} onChange={(e) => setF({ ...f, schedule: f.schedule.map((x, j) => (j === i ? { ...x, startTime: e.target.value } : x)) })} />
            <Input aria-label="Hasta" type="time" value={b.endTime} onChange={(e) => setF({ ...f, schedule: f.schedule.map((x, j) => (j === i ? { ...x, endTime: e.target.value } : x)) })} />
            <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setF({ ...f, schedule: f.schedule.filter((_, j) => j !== i) })}><X className="size-4" /></button>
          </div>
        ))}
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setF({ ...f, schedule: [...f.schedule, { weekday: 1, startTime: '14:00', endTime: '18:00' }] })}>Agregar bloque</Button>
        <Checkbox label="Activo" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}

function TypeSheet({ item, onClose }: { item: ApptType | null; onClose(): void }) {
  const tpls = useTemplates();
  const [f, setF] = useState({ code: item?.code ?? '', name: item?.name ?? '', minutes: String(item?.minutes ?? 30), serviceProductId: item?.serviceProductId ?? '', serviceLabel: '',
    recordTemplateId: item?.recordTemplateId ?? '', isActive: item?.isActive ?? true });
  const product = useQuery({ queryKey: ['product', f.serviceProductId], enabled: !!f.serviceProductId && !f.serviceLabel, queryFn: () => get<{ code: string; name: string }>(`/inventory/products/${f.serviceProductId}`) });
  const { error, save } = useSave(['clinic-types'], onClose);
  const body = { code: f.code, name: f.name, minutes: Number(f.minutes), serviceProductId: f.serviceProductId || null, recordTemplateId: f.recordTemplateId || null, isActive: f.isActive };
  return (
    <Sheet open onClose={onClose} title={item ? item.name : 'Nuevo tipo de cita'} footer={<Button onClick={() => void save(() => (item ? put(`/optics/appointment-types/${item.id}`, body) : post('/optics/appointment-types', body)))}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-[8rem_1fr_8rem] gap-3">
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Minutos">{(p) => <Input {...p} className="num" value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value.replace(/\D/g, '') })} />}</Field>
        </div>
        <Field label="Servicio que se factura">{(p) => <div {...p}><ProductPicker ariaLabel="Servicio" types={['service']} value={f.serviceProductId} label={f.serviceLabel || (product.data ? `${product.data.code} · ${product.data.name}` : '')}
          onSelect={(x) => setF({ ...f, serviceProductId: x.id, serviceLabel: `${x.code} · ${x.name}` })} /></div>}</Field>
        <Field label="Plantilla de historia que abre">{(p) => <Select {...p} value={f.recordTemplateId} onChange={(e) => setF({ ...f, recordTemplateId: e.target.value })}><option value="">—</option>{tpls.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>
        <Checkbox label="Activo" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}

function TemplateSheet({ item, onClose }: { item: RecordTemplate | null; onClose(): void }) {
  const [f, setF] = useState({ code: item?.code ?? '', name: item?.name ?? '', specialty: item?.specialty ?? '', isActive: item?.isActive ?? true });
  const [sections, setSections] = useState<TplSection[]>(item?.sections ?? [{ key: 'general', title: 'General', fields: [{ key: 'reason', label: 'Motivo de consulta', type: 'textarea', required: true }] }]);
  const { error, save } = useSave(['clinic-templates'], onClose);
  const setField = (si: number, fi: number, patch: Record<string, unknown>) => setSections(sections.map((s, i) => (i === si ? { ...s, fields: s.fields.map((x, j) => (j === fi ? { ...x, ...patch } : x)) } : s)));
  const body = { ...f, specialty: f.specialty || null, sections };
  return (
    <Sheet open onClose={onClose} wide title={item ? item.name : 'Nueva plantilla de historia'} description="Las atenciones guardan una copia de la plantilla: editarla no cambia lo ya registrado."
      footer={<Button onClick={() => void save(() => (item ? put(`/optics/record-templates/${item.id}`, body) : post('/optics/record-templates', body)))}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-[8rem_1fr_1fr] gap-3">
          <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nombre">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Especialidad">{(p) => <Input {...p} value={f.specialty} onChange={(e) => setF({ ...f, specialty: e.target.value })} />}</Field>
        </div>
        {sections.map((s, si) => (
          <Section key={si} title={s.title || 'Sección'} actions={<button type="button" aria-label="Quitar sección" className="text-ink-faint hover:text-ink" onClick={() => setSections(sections.filter((_, i) => i !== si))}><X className="size-4" /></button>}>
            <Field label="Título de la sección">{(p) => <Input {...p} className="mb-2 max-w-md" value={s.title} onChange={(e) => setSections(sections.map((x, i) => (i === si ? { ...x, title: e.target.value, key: item ? x.key : slug(e.target.value) } : x)))} />}</Field>
            <div className="flex flex-col gap-2">
              {s.fields.map((fl, fi) => (
                <div key={fi} className="grid grid-cols-[1fr_11rem_7rem_1fr_auto_auto] items-center gap-2">
                  <Input aria-label="Etiqueta" value={fl.label} onChange={(e) => setField(si, fi, { label: e.target.value, ...(fl.key.startsWith('campo') || !item ? { key: slug(e.target.value) } : {}) })} />
                  <Select aria-label="Tipo" value={fl.type} onChange={(e) => setField(si, fi, { type: e.target.value as FieldType })}>{Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                  <Input aria-label="Unidad" placeholder="Unidad" value={fl.unit ?? ''} disabled={fl.type !== 'number'} onChange={(e) => setField(si, fi, { unit: e.target.value || null })} />
                  <Input aria-label="Opciones" placeholder={fl.type === 'select' ? 'Opciones separadas por coma' : ''} disabled={fl.type !== 'select'} value={(fl.options ?? []).join(', ')}
                    onChange={(e) => setField(si, fi, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                  <Checkbox label="Obligatorio" checked={!!fl.required} onChange={(v) => setField(si, fi, { required: v })} />
                  <button type="button" aria-label="Quitar campo" className="p-2 text-ink-faint hover:text-ink" onClick={() => setSections(sections.map((x, i) => (i === si ? { ...x, fields: x.fields.filter((_, j) => j !== fi) } : x)))}><X className="size-4" /></button>
                </div>
              ))}
              <Button size="sm" variant="ghost" className="self-start" onClick={() => setSections(sections.map((x, i) => (i === si ? { ...x, fields: [...x.fields, { key: `campo_${x.fields.length + 1}`, label: '', type: 'text' }] } : x)))}>Agregar campo</Button>
            </div>
          </Section>
        ))}
        <Button size="sm" variant="secondary" className="self-start" onClick={() => setSections([...sections, { key: `seccion_${sections.length + 1}`, title: '', fields: [] }])}>Agregar sección</Button>
        <Checkbox label="Activa" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
      </div>
    </Sheet>
  );
}
