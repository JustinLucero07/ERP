'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Printer, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { normalizeValues, RefractionGrid, ValuesForm } from '@/components/clinic/fields';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile, post, put } from '@/lib/api';
import { APPT_STATUS, type Encounter, LAB_STATUS, type LabOrder, type OpticalRx, type Patient, type Prescription, SEX, useTemplates } from '@/lib/clinic';
import { useSuppliers } from '@/lib/purchasing';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDateTime } from '@/lib/utils';
import { fmtDate } from '@/lib/verticals';

type Tab = 'profile' | 'timeline' | 'encounters' | 'prescriptions' | 'measurements' | 'lab';
export interface PatientForm { idType: string; idNumber: string; legalName: string; phone: string; email: string; birthDate: string; sex: string; bloodType: string; allergies: string;
  occupation: string; emergencyContact: string; insurance: string; notes: string }
export const emptyPatient: PatientForm = { idType: 'national_id', idNumber: '', legalName: '', phone: '', email: '', birthDate: '', sex: '', bloodType: '', allergies: '', occupation: '',
  emergencyContact: '', insurance: '', notes: '' };
export const patientBody = (f: PatientForm) => ({ party: { idType: f.idType, idNumber: f.idNumber, legalName: f.legalName, phone: f.phone || null, email: f.email || null },
  birthDate: f.birthDate || null, sex: f.sex || null, bloodType: f.bloodType || null, allergies: f.allergies || null, occupation: f.occupation || null,
  emergencyContact: f.emergencyContact || null, insurance: f.insurance || null, notes: f.notes || null });

export function PatientFields({ f, set, existing, errors }: { f: PatientForm; set(k: keyof PatientForm, v: string): void; existing?: boolean; errors?: Record<string, string> }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      <Field label="Nombre completo" className="col-span-2" error={errors?.['party.legalName']}>{(p) => <Input {...p} value={f.legalName} onChange={(e) => set('legalName', e.target.value)} />}</Field>
      <Field label="Tipo de identificación">{(p) => <Select {...p} disabled={existing} value={f.idType} onChange={(e) => set('idType', e.target.value)}><option value="national_id">Cédula</option><option value="passport">Pasaporte</option><option value="foreign_id">Identificación del exterior</option></Select>}</Field>
      <Field label="Número" error={errors?.['party.idNumber']}>{(p) => <Input {...p} disabled={existing} value={f.idNumber} onChange={(e) => set('idNumber', e.target.value)} />}</Field>
      <Field label="Teléfono">{(p) => <Input {...p} value={f.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
      <Field label="Correo">{(p) => <Input {...p} type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
      <Field label="Fecha de nacimiento">{(p) => <Input {...p} type="date" value={f.birthDate} onChange={(e) => set('birthDate', e.target.value)} />}</Field>
      <Field label="Sexo">{(p) => <Select {...p} value={f.sex} onChange={(e) => set('sex', e.target.value)}><option value="">—</option>{Object.entries(SEX).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
      <Field label="Grupo sanguíneo">{(p) => <Input {...p} value={f.bloodType} onChange={(e) => set('bloodType', e.target.value.toUpperCase())} />}</Field>
      <Field label="Ocupación">{(p) => <Input {...p} value={f.occupation} onChange={(e) => set('occupation', e.target.value)} />}</Field>
      <Field label="Seguro / convenio">{(p) => <Input {...p} value={f.insurance} onChange={(e) => set('insurance', e.target.value)} />}</Field>
      <Field label="Contacto de emergencia">{(p) => <Input {...p} value={f.emergencyContact} onChange={(e) => set('emergencyContact', e.target.value)} />}</Field>
      <Field label="Alergias" className="col-span-3">{(p) => <Textarea {...p} value={f.allergies} onChange={(e) => set('allergies', e.target.value)} />}</Field>
      <Field label="Notas" className="col-span-3">{(p) => <Textarea {...p} value={f.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
    </div>
  );
}

export function PatientSheet({ id, appointmentId, onClose }: { id: string; appointmentId?: string | null; onClose(): void }) {
  const { can } = useSession();
  const clinical = can('optics.clinical.read');
  const q = useQuery({ queryKey: ['patient', id], queryFn: () => get<Patient>(`/optics/patients/${id}`) });
  const [tab, setTab] = useState<Tab>(appointmentId && clinical ? 'encounters' : 'timeline');
  const [encounter, setEncounter] = useState<string | 'new' | null>(appointmentId && clinical ? 'new' : null);
  const p = q.data;
  const tabs: Array<[Tab, string, boolean]> = [['timeline', 'Línea de tiempo', true], ['profile', 'Ficha', true], ['encounters', 'Atenciones', clinical], ['prescriptions', 'Recetas', clinical],
    ['measurements', 'Mediciones', clinical], ['lab', 'Órdenes de laboratorio', can('optics.lab.read')]];
  return (
    <Sheet open onClose={onClose} wide title={p ? p.name : 'Paciente'} description={p ? `${p.recordNumber} · ${p.idNumber}${p.age !== null ? ` · ${p.age} años` : ''}${p.sex ? ` · ${SEX[p.sex]}` : ''}` : undefined}>
      {!p ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          {p.allergies && <Alert tone="warn">Alergias: {p.allergies}</Alert>}
          <div role="tablist" className="flex gap-1 border-b border-line">
            {tabs.filter(([, , ok]) => ok).map(([k, label]) => (
              <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => { setTab(k); setEncounter(null); }}
                className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-ink-soft hover:text-ink')}>{label}</button>
            ))}
          </div>
          {tab === 'profile' && <ProfileTab patient={p} />}
          {tab === 'timeline' && <TimelineTab patientId={id} onOpen={(kind, rid) => { if (kind === 'encounter') { setTab('encounters'); setEncounter(rid); } else if (kind === 'prescription') setTab('prescriptions'); else if (kind === 'lab_order') setTab('lab'); }} />}
          {tab === 'encounters' && (encounter
            ? <EncounterEditor patientId={id} id={encounter === 'new' ? null : encounter} appointmentId={encounter === 'new' ? appointmentId ?? null : null} onBack={() => setEncounter(null)} onCreated={setEncounter} />
            : <EncountersTab patientId={id} onOpen={setEncounter} />)}
          {tab === 'prescriptions' && <PrescriptionsTab patientId={id} />}
          {tab === 'measurements' && <MeasurementsTab patientId={id} />}
          {tab === 'lab' && <LabTab patientId={id} />}
        </div>
      )}
    </Sheet>
  );
}

function ProfileTab({ patient }: { patient: Patient }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [f, setF] = useState<PatientForm>({ ...emptyPatient, idType: patient.idType ?? 'national_id', idNumber: patient.idNumber, legalName: patient.name, phone: patient.phone ?? '', email: patient.email ?? '',
    birthDate: patient.birthDate ?? '', sex: patient.sex ?? '', bloodType: patient.bloodType ?? '', allergies: patient.allergies ?? '', occupation: patient.occupation ?? '',
    emergencyContact: patient.emergencyContact ?? '', insurance: patient.insurance ?? '', notes: patient.notes ?? '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try { await put(`/optics/patients/${patient.id}`, patientBody(f)); await qc.invalidateQueries({ queryKey: ['patient', patient.id] }); await qc.invalidateQueries({ queryKey: ['patients'] }); toast('Ficha actualizada'); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <fieldset disabled={!can('optics.patient.write')} className="flex flex-col gap-3">
      {error && <Alert>{error}</Alert>}
      <PatientFields f={f} set={(k, v) => setF({ ...f, [k]: v })} existing />
      {can('optics.patient.write') && <Button className="self-start" onClick={save}>Guardar ficha</Button>}
    </fieldset>
  );
}

const KIND_LABEL: Record<string, string> = { appointment: 'Cita', encounter: 'Atención', prescription: 'Receta', lab_order: 'Laboratorio' };
function TimelineTab({ patientId, onOpen }: { patientId: string; onOpen(kind: string, id: string): void }) {
  const q = useQuery({ queryKey: ['patient-timeline', patientId], queryFn: () => get<Array<{ date: string; kind: string; id: string; title: string; detail: string | null; status: string }>>(`/optics/patients/${patientId}/timeline`) });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <EmptyState title="Sin movimientos todavía" />;
  return (
    <ol className="flex flex-col">
      {q.data.map((t) => (
        <li key={`${t.kind}-${t.id}`} className="flex gap-3 border-l-2 border-line py-2 pl-4">
          <span className="num w-28 shrink-0 text-sm text-ink-soft">{t.date.length > 10 ? formatDateTime(t.date) : fmtDate(t.date)}</span>
          <button type="button" className="text-left hover:underline" onClick={() => onOpen(t.kind, t.id)}>
            <Badge>{KIND_LABEL[t.kind]}</Badge> <span className="font-medium">{t.title}</span>{t.detail && <span className="text-ink-soft"> · {t.detail}</span>}
          </button>
          <span className="ml-auto text-sm text-ink-faint">{t.kind === 'appointment' ? APPT_STATUS[t.status]?.label : t.kind === 'lab_order' ? LAB_STATUS[t.status]?.label : t.status === 'signed' ? 'Firmada' : t.status === 'draft' ? 'Borrador' : t.status === 'voided' ? 'Anulada' : ''}</span>
        </li>
      ))}
    </ol>
  );
}

function EncountersTab({ patientId, onOpen }: { patientId: string; onOpen(id: string): void }) {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['encounters', patientId], queryFn: () => get<Encounter[]>(`/optics/patients/${patientId}/encounters`) });
  return (
    <div className="flex flex-col gap-2">
      {can('optics.clinical.write') && <Button className="self-start" size="sm" onClick={() => onOpen('new')}><Plus className="size-3.5" />Nueva atención</Button>}
      <DataTable rows={q.data ?? []} onRowClick={(e) => onOpen(e.id)} empty={<EmptyState title="Sin atenciones" />} columns={[
        { key: 'd', header: 'Fecha', cell: (e) => fmtDate(e.encounterDate), className: 'w-28' }, { key: 't', header: 'Tipo', cell: (e) => e.templateName },
        { key: 'p', header: 'Profesional', cell: (e) => e.practitionerName }, { key: 'dx', header: 'Diagnóstico', cell: (e) => e.diagnosis ?? '—' },
        { key: 's', header: '', cell: (e) => <Badge tone={e.status === 'signed' ? 'ok' : 'warn'}>{e.status === 'signed' ? 'Firmada' : 'Borrador'}</Badge>, className: 'w-24' },
      ]} />
    </div>
  );
}

function EncounterEditor({ patientId, id, appointmentId, onBack, onCreated }: { patientId: string; id: string | null; appointmentId: string | null; onBack(): void; onCreated(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const templates = useTemplates();
  const q = useQuery({ queryKey: ['encounter', id], enabled: !!id, queryFn: () => get<Encounter>(`/optics/encounters/${id}`) });
  const [templateId, setTemplateId] = useState('');
  const [form, setForm] = useState<{ values: Record<string, unknown>; chiefComplaint: string; diagnosisCode: string; diagnosis: string; plan: string } | null>(null);
  const [addendum, setAddendum] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const e = q.data;
  useEffect(() => {
    if (e) setForm({ values: e.values, chiefComplaint: e.chiefComplaint ?? '', diagnosisCode: e.diagnosisCode ?? '', diagnosis: e.diagnosis ?? '', plan: e.plan ?? '' });
  }, [e]);
  // opening from an appointment creates the encounter right away (the appointment type decides the template)
  useEffect(() => {
    if (!id && appointmentId) {
      post<Encounter>('/optics/encounters', { patientId, appointmentId }).then((r) => onCreated(r.id)).catch((x) => setError(x instanceof ApiError ? errorText(x) : 'Error'));
    }
  }, [id, appointmentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const fail = (x: unknown) => { setError(x instanceof ApiError ? errorText(x) : 'Error inesperado'); setFieldErrors(x instanceof ApiError ? x.fieldErrors : {}); };
  const refresh = async (eid: string) => { await qc.invalidateQueries({ queryKey: ['encounter', eid] }); await qc.invalidateQueries({ queryKey: ['encounters', patientId] }); await qc.invalidateQueries({ queryKey: ['patient-timeline', patientId] }); };
  const save = async () => {
    if (!e || !form) return false;
    setError(null); setFieldErrors({});
    try {
      await put(`/optics/encounters/${e.id}`, { values: normalizeValues(e.templateSnapshot, form.values), chiefComplaint: form.chiefComplaint || null, diagnosisCode: form.diagnosisCode || null,
        diagnosis: form.diagnosis || null, plan: form.plan || null });
      await refresh(e.id); return true;
    } catch (x) { fail(x); return false; }
  };
  if (!id) {
    if (appointmentId) return error ? <Alert>{error}</Alert> : <Spinner />;
    return (
      <div className="flex max-w-xl flex-col gap-3">
        {error && <Alert>{error}</Alert>}
        <Field label="Plantilla de historia">{(p) => <Select {...p} value={templateId} onChange={(x) => setTemplateId(x.target.value)}><option value="">Seleccione…</option>{templates.data?.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>
        <div className="flex gap-2">
          <Button disabled={!templateId} onClick={() => void post<Encounter>('/optics/encounters', { patientId, templateId }).then((r) => onCreated(r.id)).catch(fail)}>Crear atención</Button>
          <Button variant="ghost" onClick={onBack}>Volver</Button>
        </div>
      </div>
    );
  }
  if (!e || !form) return <Spinner />;
  const signed = e.status === 'signed';
  const editable = !signed && can('optics.clinical.write');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={onBack}>← Atenciones</Button>
        <span className="font-medium">{e.templateName}</span><span className="text-ink-soft">· {fmtDate(e.encounterDate)} · {e.practitionerName}</span>
        <Badge tone={signed ? 'ok' : 'warn'}>{signed ? `Firmada ${e.signedAt ? formatDateTime(e.signedAt) : ''}` : 'Borrador'}</Badge>
      </div>
      {error && <Alert>{error}</Alert>}
      {/* the general reason is asked only when the template does not have its own */}
      {!e.templateSnapshot.some((sec) => sec.fields.some((fl) => fl.key === 'reason')) && (
  <Field label="Motivo de consulta">{(p) => <Input {...p} disabled={!editable} value={form.chiefComplaint} onChange={(x) => setForm({ ...form, chiefComplaint: x.target.value })} />}</Field>
      )}
      <ValuesForm sections={e.templateSnapshot} values={form.values} disabled={!editable} errors={fieldErrors} onChange={(values) => setForm({ ...form, values })} />
      <Section title="Diagnóstico y plan">
        <div className="grid grid-cols-[10rem_1fr] gap-3">
          <Field label="Código (CIE-10)">{(p) => <Input {...p} disabled={!editable} value={form.diagnosisCode} onChange={(x) => setForm({ ...form, diagnosisCode: x.target.value.toUpperCase() })} />}</Field>
          <Field label="Diagnóstico" error={fieldErrors.diagnosis}>{(p) => <Input {...p} disabled={!editable} value={form.diagnosis} onChange={(x) => setForm({ ...form, diagnosis: x.target.value })} />}</Field>
          <Field label="Plan / indicaciones" className="col-span-2">{(p) => <Textarea {...p} disabled={!editable} value={form.plan} onChange={(x) => setForm({ ...form, plan: x.target.value })} />}</Field>
        </div>
      </Section>
      {editable && (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={async () => { if (await save()) toast('Borrador guardado'); }}>Guardar borrador</Button>
          <Button onClick={async () => {
            if (!(await save()) || !confirm('Al firmar, la atención ya no se puede modificar (solo agregar adendas). ¿Firmar?')) return;
            try { await post(`/optics/encounters/${e.id}/sign`); await refresh(e.id); toast('Atención firmada'); } catch (x) { fail(x); }
          }}>Firmar atención</Button>
        </div>
      )}
      {signed && (
        <Section title="Adendas">
          {e.addenda?.length ? <ul className="mb-3 flex flex-col gap-2">{e.addenda.map((a) => <li key={a.id} className="rounded-md bg-paper p-2 text-base"><span className="text-sm text-ink-soft">{formatDateTime(a.createdAt)}</span><p className="whitespace-pre-wrap">{a.text}</p></li>)}</ul>
            : <p className="mb-2 text-sm text-ink-soft">La atención firmada no se modifica: las correcciones se agregan como adendas.</p>}
          {can('optics.clinical.write') && <div className="flex gap-2"><Textarea aria-label="Nueva adenda" value={addendum} onChange={(x) => setAddendum(x.target.value)} />
            <Button disabled={addendum.trim().length < 3} onClick={async () => { try { await post(`/optics/encounters/${e.id}/addenda`, { text: addendum }); setAddendum(''); await refresh(e.id); toast('Adenda agregada'); } catch (x) { fail(x); } }}>Agregar</Button></div>}
          <NewPrescriptionButton patientId={patientId} encounterId={e.id} />
        </Section>
      )}
    </div>
  );
}

function NewPrescriptionButton({ patientId, encounterId }: { patientId: string; encounterId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const hasRx = (e: Encounter | undefined) => !!e?.templateSnapshot.some((s) => s.fields.some((f) => f.type === 'refraction'));
  const enc = useQuery({ queryKey: ['encounter', encounterId], queryFn: () => get<Encounter>(`/optics/encounters/${encounterId}`) });
  if (!hasRx(enc.data)) return null;
  return <Button className="mt-3" variant="secondary" onClick={async () => {
    try {
      const r = await post<Prescription>('/optics/prescriptions', { kind: 'optical', patientId, encounterId });
      await qc.invalidateQueries({ queryKey: ['prescriptions', patientId] }); toast(`Receta ${r.number} emitida`);
      void openFile(`/records/optics.prescription/${r.id}/print`);
    } catch (x) { toast(x instanceof ApiError ? errorText(x) : 'Error', 'danger'); }
  }}><FileText className="size-4" />Emitir receta óptica con esta refracción</Button>;
}

function PrescriptionsTab({ patientId }: { patientId: string }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['prescriptions', patientId], queryFn: () => get<Prescription[]>(`/optics/patients/${patientId}/prescriptions`) });
  const [f, setF] = useState<{ kind: 'optical' | 'medication'; optical: OpticalRx; items: Array<{ drug: string; dose: string; frequency: string; duration: string }>; notes: string; validUntil: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!f) return;
    setError(null);
    try {
      const r = await post<Prescription>('/optics/prescriptions', { kind: f.kind, patientId, optical: f.kind === 'optical' ? f.optical : null, notes: f.notes || null, validUntil: f.validUntil || null,
        items: f.kind === 'medication' ? f.items.filter((i) => i.drug).map((i) => ({ drug: i.drug, dose: i.dose || null, frequency: i.frequency || null, duration: i.duration || null })) : [] });
      await qc.invalidateQueries({ queryKey: ['prescriptions', patientId] }); setF(null); toast(`Receta ${r.number} emitida`);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <div className="flex flex-col gap-3">
      {can('optics.clinical.write') && !f && <div className="flex gap-2">
        <Button size="sm" onClick={() => setF({ kind: 'optical', optical: { od: {}, oi: {} }, items: [], notes: '', validUntil: '' })}><Plus className="size-3.5" />Receta óptica</Button>
        <Button size="sm" variant="secondary" onClick={() => setF({ kind: 'medication', optical: { od: {}, oi: {} }, items: [{ drug: '', dose: '', frequency: '', duration: '' }], notes: '', validUntil: '' })}><Plus className="size-3.5" />Receta de medicamentos</Button>
      </div>}
      {f && (
        <Section title={f.kind === 'optical' ? 'Nueva receta óptica' : 'Nueva receta de medicamentos'}>
          {error && <div className="mb-2"><Alert>{error}</Alert></div>}
          {f.kind === 'optical' ? <RefractionGrid value={f.optical} onChange={(optical) => setF({ ...f, optical })} /> : (
            <div className="flex flex-col gap-2">
              {f.items.map((it, i) => (
                <div key={i} className="grid grid-cols-[2fr_1fr_1fr_1fr] gap-2">
                  {(['drug', 'dose', 'frequency', 'duration'] as const).map((k) => <Input key={k} aria-label={k} placeholder={{ drug: 'Medicamento y presentación', dose: 'Dosis', frequency: 'Frecuencia', duration: 'Duración' }[k]}
                    value={it[k]} onChange={(e) => setF({ ...f, items: f.items.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)) })} />)}
                </div>
              ))}
              <Button size="sm" variant="ghost" className="self-start" onClick={() => setF({ ...f, items: [...f.items, { drug: '', dose: '', frequency: '', duration: '' }] })}>Agregar medicamento</Button>
            </div>
          )}
          <div className="mt-2 grid grid-cols-[12rem_1fr] gap-2">
            <Field label="Válida hasta">{(p) => <Input {...p} type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} />}</Field>
            <Field label="Indicaciones">{(p) => <Input {...p} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
          </div>
          <div className="mt-3 flex gap-2"><Button onClick={save}>Emitir</Button><Button variant="ghost" onClick={() => setF(null)}>Cancelar</Button></div>
        </Section>
      )}
      <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin recetas" />} columns={[
        { key: 'n', header: 'Número', cell: (r) => <span className="num">{r.number}</span>, className: 'w-36' }, { key: 'd', header: 'Fecha', cell: (r) => fmtDate(r.issuedDate), className: 'w-28' },
        { key: 'k', header: 'Tipo', cell: (r) => (r.kind === 'optical' ? 'Óptica' : 'Medicamentos') },
        { key: 'x', header: 'Detalle', cell: (r) => (r.kind === 'optical' && r.optical ? <span className="num text-sm">OD {r.optical.od.sphere ?? '—'} {r.optical.od.cylinder ?? ''}×{r.optical.od.axis ?? ''} · OI {r.optical.oi.sphere ?? '—'} {r.optical.oi.cylinder ?? ''}×{r.optical.oi.axis ?? ''}</span> : r.items.map((i) => i.drug).join(', ')) },
        { key: 's', header: '', cell: (r) => (r.status === 'voided' ? <Badge tone="danger">Anulada</Badge> : <span className="flex gap-1">
          <Button size="sm" variant="ghost" aria-label="Imprimir" onClick={() => void openFile(`/records/optics.prescription/${r.id}/print`)}><Printer className="size-3.5" /></Button>
          {can('optics.clinical.write') && <Button size="sm" variant="ghost" onClick={async () => { const reason = prompt('Motivo de la anulación'); if (!reason) return; try { await post(`/optics/prescriptions/${r.id}/void`, { reason }); await qc.invalidateQueries({ queryKey: ['prescriptions', patientId] }); } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error', 'danger'); } }}>Anular</Button>}
        </span>), className: 'w-40' },
      ]} />
    </div>
  );
}

function MeasurementsTab({ patientId }: { patientId: string }) {
  const q = useQuery({ queryKey: ['measurements', patientId], queryFn: () => get<Array<{ key: string; label: string; unit: string | null; points: Array<{ date: string; value: number }> }>>(`/optics/patients/${patientId}/measurements`) });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <EmptyState title="Sin mediciones registradas" />;
  return (
    <div className="grid grid-cols-2 gap-3">
      {q.data.map((s) => {
        const vals = s.points.map((p) => p.value);
        const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
        const pts = s.points.map((p, i) => `${s.points.length === 1 ? 50 : (i / (s.points.length - 1)) * 100},${36 - ((p.value - min) / span) * 30}`).join(' ');
        const last = s.points.at(-1)!;
        return (
          <div key={s.key} className="rounded-lg border border-line bg-surface p-3">
            <div className="flex items-baseline justify-between"><span className="font-medium">{s.label}</span><span className="num text-lg">{last.value} <span className="text-sm text-ink-soft">{s.unit}</span></span></div>
            <svg viewBox="0 0 100 40" className="mt-1 h-12 w-full" preserveAspectRatio="none" role="img" aria-label={`Evolución de ${s.label}`}>
              <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-primary" vectorEffect="non-scaling-stroke" />
            </svg>
            <p className="text-xs text-ink-faint">{s.points.length} medición(es) · última {fmtDate(last.date)}</p>
          </div>
        );
      })}
    </div>
  );
}

function LabTab({ patientId }: { patientId: string }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const labs = useSuppliers();
  const q = useQuery({ queryKey: ['lab-orders', { patientId }], queryFn: () => get<LabOrder[]>('/optics/lab-orders', { patientId }) });
  const rx = useQuery({ queryKey: ['prescriptions', patientId], enabled: can('optics.clinical.read'), queryFn: () => get<Prescription[]>(`/optics/patients/${patientId}/prescriptions`) });
  const [f, setF] = useState<{ kind: 'optical' | 'clinical'; prescriptionId: string; labPartyId: string; dueDate: string; items: Array<{ kind: string; description: string }>; instructions: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!f) return;
    setError(null);
    try {
      const o = await post<LabOrder>('/optics/lab-orders', { kind: f.kind, patientId, prescriptionId: f.prescriptionId || null, labPartyId: f.labPartyId || null, dueDate: f.dueDate || null,
        instructions: f.instructions || null, items: f.items.filter((i) => i.description) });
      await qc.invalidateQueries({ queryKey: ['lab-orders'] }); setF(null); toast(`Orden ${o.number} creada`);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <div className="flex flex-col gap-3">
      {can('optics.lab.write') && !f && <Button size="sm" className="self-start" onClick={() => setF({ kind: 'optical', prescriptionId: rx.data?.find((r) => r.kind === 'optical' && r.status === 'active')?.id ?? '', labPartyId: '', dueDate: '',
        items: [{ kind: 'frame', description: '' }, { kind: 'lens', description: '' }], instructions: '' })}><Plus className="size-3.5" />Nueva orden de laboratorio</Button>}
      {f && (
        <Section title="Nueva orden de laboratorio">
          {error && <div className="mb-2"><Alert>{error}</Alert></div>}
          <div className="grid grid-cols-4 gap-2">
            <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'optical', items: e.target.value === 'optical' ? [{ kind: 'frame', description: '' }, { kind: 'lens', description: '' }] : [{ kind: 'exam', description: '' }] })}><option value="optical">Óptica (lentes)</option><option value="clinical">Exámenes clínicos</option></Select>}</Field>
            <Field label="Receta">{(p) => <Select {...p} value={f.prescriptionId} onChange={(e) => setF({ ...f, prescriptionId: e.target.value })}><option value="">—</option>{rx.data?.filter((r) => r.status === 'active').map((r) => <option key={r.id} value={r.id}>{r.number}</option>)}</Select>}</Field>
            <Field label="Laboratorio">{(p) => <Select {...p} value={f.labPartyId} onChange={(e) => setF({ ...f, labPartyId: e.target.value })}><option value="">—</option>{labs.data?.map((l) => <option key={l.id} value={l.id}>{l.legalName}</option>)}</Select>}</Field>
            <Field label="Fecha prometida">{(p) => <Input {...p} type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />}</Field>
          </div>
          <div className="mt-2 flex flex-col gap-2">
            {f.items.map((it, i) => <div key={i} className="grid grid-cols-[10rem_1fr] gap-2">
              <Select aria-label="Tipo de ítem" value={it.kind} onChange={(e) => setF({ ...f, items: f.items.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)) })}>
                {(f.kind === 'optical' ? [['frame', 'Armazón'], ['lens', 'Lunas'], ['treatment', 'Tratamiento']] : [['exam', 'Examen']]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
              <Input aria-label="Descripción" value={it.description} onChange={(e) => setF({ ...f, items: f.items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })} />
            </div>)}
            <Button size="sm" variant="ghost" className="self-start" onClick={() => setF({ ...f, items: [...f.items, { kind: f.kind === 'optical' ? 'treatment' : 'exam', description: '' }] })}>Agregar ítem</Button>
            <Field label="Instrucciones">{(p) => <Textarea {...p} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />}</Field>
          </div>
          <div className="mt-3 flex gap-2"><Button onClick={save}>Crear orden</Button><Button variant="ghost" onClick={() => setF(null)}>Cancelar</Button></div>
        </Section>
      )}
      <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin órdenes" />} columns={[
        { key: 'n', header: 'Número', cell: (o) => <a className="num text-primary hover:underline" href={`/optics/lab-orders?id=${o.id}`}>{o.number}</a>, className: 'w-36' },
        { key: 'd', header: 'Fecha', cell: (o) => fmtDate(o.orderDate), className: 'w-28' }, { key: 'l', header: 'Laboratorio', cell: (o) => o.labName ?? '—' },
        { key: 'i', header: 'Ítems', cell: (o) => o.items.map((i) => i.description).join(', ') },
        { key: 's', header: 'Estado', cell: (o) => <span className="flex gap-1"><Badge tone={LAB_STATUS[o.status]?.tone}>{LAB_STATUS[o.status]?.label}</Badge>{o.overdue && <Badge tone="danger">Atrasada</Badge>}</span> },
      ]} />
    </div>
  );
}
