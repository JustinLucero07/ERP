'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PatientPicker } from '@/components/clinic/fields';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast';
import { useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post } from '@/lib/api';
import { type Appointment, APPT_STATUS, type Patient, useApptTypes, usePractitioners } from '@/lib/clinic';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';
import { addDaysIso, dayLabel, fmtDay, fmtTime, localDate, localToIso, mondayOf, PAY_METHODS } from '@/lib/verticals';

function AgendaPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const prs = usePractitioners();
  const [pid, setPid] = useState('');
  const [week, setWeek] = useState(mondayOf(today()));
  const [sel, setSel] = useState<string | null>(params.get('appointment'));
  const [newOn, setNewOn] = useState<string | null>(null);
  const practitionerId = pid || prs.data?.find((p) => p.isActive)?.id || '';
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(week, i));
  const q = useQuery({ queryKey: ['appointments', week, practitionerId], enabled: !!practitionerId,
    queryFn: () => get<Appointment[]>('/optics/appointments', { from: days[0], to: days[6], practitionerId }) });
  const p = prs.data?.find((x) => x.id === practitionerId);
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const canMove = can('optics.appointment.write');
  /** Moves an appointment to another day at the same hour (the server checks the schedule and overlaps). */
  const moveTo = async (id: string, day: string) => {
    const a = q.data?.find((x) => x.id === id);
    if (!a || localDate(a.startsAt) === day) return;
    const startsAt = new Date(Date.parse(a.startsAt) + Date.parse(`${day}T12:00:00Z`) - Date.parse(`${localDate(a.startsAt)}T12:00:00Z`)).toISOString();
    try { await post(`/optics/appointments/${id}/reschedule`, { startsAt }); toast(`Cita de ${a.patientName} movida al ${dayLabel(day)}`); }
    catch (e) { toast(e instanceof ApiError ? errorText(e) : 'No se pudo mover la cita', 'danger'); }
    await qc.invalidateQueries({ queryKey: ['appointments'] });
  };
  return (
    <>
      <PageHeader title="Agenda" description="Citas por profesional, dentro de su horario y sin cruces. Arrastre una cita a otro día para reprogramarla; desde la cita se abre la atención y se factura."
        actions={can('optics.appointment.write') && <Button onClick={() => setNewOn(today())}><Plus className="size-4" />Nueva cita</Button>} />
      <div className="mb-3 flex items-center gap-2">
        <Button variant="secondary" size="sm" aria-label="Semana anterior" onClick={() => setWeek(addDaysIso(week, -7))}><ChevronLeft className="size-4" /></Button>
        <Button variant="secondary" size="sm" onClick={() => setWeek(mondayOf(today()))}>Hoy</Button>
        <Button variant="secondary" size="sm" aria-label="Semana siguiente" onClick={() => setWeek(addDaysIso(week, 7))}><ChevronRight className="size-4" /></Button>
        <span className="ml-2 font-medium">{dayLabel(days[0]!)} – {dayLabel(days[6]!)}</span>
        <div className="ml-auto w-72"><Select aria-label="Profesional" value={practitionerId} onChange={(e) => setPid(e.target.value)}>{prs.data?.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.specialty}</option>)}</Select></div>
      </div>
      {!prs.data?.length ? <Alert tone="warn">Registre los profesionales y su horario en Configuración.</Alert> : (
        <div className="grid grid-cols-7 gap-2">
          {days.map((d, i) => {
            const items = (q.data ?? []).filter((a) => localDate(a.startsAt) === d);
            const works = p?.schedule.filter((b) => b.weekday === i + 1) ?? [];
            return (
              <div key={d} className={cn('flex min-h-72 flex-col gap-1.5 rounded-lg border border-line bg-surface p-2 transition-colors', d === today() && 'border-primary', !works.length && 'bg-paper', over === d && dragging && 'border-primary bg-primary-wash/60')}
                onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(d); } }} onDragLeave={() => setOver((o) => (o === d ? null : o))}
                onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); setOver(null); setDragging(null); if (id) void moveTo(id, d); }}>
                <div className="flex items-center justify-between">
                  <span className={cn('text-sm font-medium capitalize', d === today() ? 'text-primary' : 'text-ink-soft')}>{dayLabel(d)}</span>
                  {can('optics.appointment.write') && <button type="button" aria-label={`Nueva cita el ${dayLabel(d)}`} className="text-ink-faint hover:text-ink" onClick={() => setNewOn(d)}><Plus className="size-3.5" /></button>}
                </div>
                <span className="text-xs text-ink-faint">{works.length ? works.map((b) => `${b.startTime}–${b.endTime}`).join(' · ') : 'Sin atención'}</span>
                {items.map((a) => (
                  <button key={a.id} type="button" onClick={() => setSel(a.id)}
                    draggable={canMove && ['scheduled', 'confirmed'].includes(a.status)} onDragStart={(e) => { e.dataTransfer.setData('text/plain', a.id); e.dataTransfer.effectAllowed = 'move'; setDragging(a.id); }}
                    onDragEnd={() => { setDragging(null); setOver(null); }}
                    className={cn('rounded border border-line border-l-4 bg-paper px-2 py-1 text-left text-sm hover:bg-ink/5', a.status === 'cancelled' && 'opacity-50 line-through',
                      canMove && ['scheduled', 'confirmed'].includes(a.status) && 'cursor-grab active:cursor-grabbing', dragging === a.id && 'opacity-50',
                      { scheduled: 'border-l-primary', confirmed: 'border-l-primary', attended: 'border-l-ok', no_show: 'border-l-warn', cancelled: 'border-l-danger' }[a.status])}>
                    <span className="num font-medium">{fmtTime(a.startsAt)}</span> <span className="text-xs text-ink-faint">{a.typeName}</span>
                    <span className="block truncate">{a.patientName}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {newOn && practitionerId && <NewAppointment date={newOn} practitionerId={practitionerId} onClose={() => setNewOn(null)} onCreated={(id) => { setNewOn(null); setSel(id); }} />}
      {sel && <AppointmentSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><AgendaPage /></Suspense>; }

function Slots({ practitionerId, typeId, date, value, onPick }: { practitionerId: string; typeId: string; date: string; value: string; onPick(iso: string): void }) {
  const q = useQuery({ queryKey: ['slots', practitionerId, typeId, date], enabled: !!typeId && !!date,
    queryFn: () => get<Array<{ start: string }>>('/optics/appointments/slots', { practitionerId, date, appointmentTypeId: typeId }) });
  if (!typeId) return <p className="text-sm text-ink-soft">Elija el tipo de cita.</p>;
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) return <p className="text-sm text-ink-soft">No hay horarios libres ese día.</p>;
  return <div className="flex flex-wrap gap-1.5">{q.data.map((s) => <button key={s.start} type="button" onClick={() => onPick(s.start)}
    className={cn('num rounded-md border px-2.5 py-1 text-sm', value === s.start ? 'border-primary bg-primary text-white' : 'border-line-strong hover:bg-paper')}>{fmtTime(s.start)}</button>)}</div>;
}

function NewAppointment({ date, practitionerId, onClose, onCreated }: { date: string; practitionerId: string; onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const types = useApptTypes();
  const prs = usePractitioners();
  const [f, setF] = useState({ practitionerId, typeId: '', date, startsAt: '', reason: '', extra: false, extraTime: '' });
  const [patient, setPatient] = useState<Patient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const a = await post<Appointment>('/optics/appointments', { patientId: patient!.id, practitionerId: f.practitionerId, appointmentTypeId: f.typeId,
        startsAt: f.extra ? localToIso(`${f.date}T${f.extraTime}`) : f.startsAt, reason: f.reason || null, allowOutsideSchedule: f.extra });
      await qc.invalidateQueries({ queryKey: ['appointments'] }); onCreated(a.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nueva cita" footer={<Button onClick={save} disabled={!patient || !f.typeId || (f.extra ? !f.extraTime : !f.startsAt)}>Agendar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <div><p className="mb-1 text-sm font-medium text-ink-soft">Paciente</p><PatientPicker value={patient} onSelect={setPatient} />
          <Link href="/optics/patients?new=1" className="mt-1 inline-block text-sm text-primary hover:underline">Registrar paciente nuevo</Link></div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Profesional">{(p) => <Select {...p} value={f.practitionerId} onChange={(e) => setF({ ...f, practitionerId: e.target.value, startsAt: '' })}>{prs.data?.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
          <Field label="Tipo de cita">{(p) => <Select {...p} value={f.typeId} onChange={(e) => setF({ ...f, typeId: e.target.value, startsAt: '' })}><option value="">Seleccione…</option>{types.data?.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.minutes} min)</option>)}</Select>}</Field>
          <Field label="Fecha">{(p) => <Input {...p} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value, startsAt: '' })} />}</Field>
        </div>
        {!f.extra && <div><p className="mb-1 text-sm font-medium text-ink-soft">Horarios libres</p><Slots practitionerId={f.practitionerId} typeId={f.typeId} date={f.date} value={f.startsAt} onPick={(s) => setF({ ...f, startsAt: s })} /></div>}
        <Checkbox label="Sobreturno (fuera del horario del profesional)" checked={f.extra} onChange={(v) => setF({ ...f, extra: v })} />
        {f.extra && <Field label="Hora">{(p) => <Input {...p} type="time" className="w-40" value={f.extraTime} onChange={(e) => setF({ ...f, extraTime: e.target.value })} />}</Field>}
        <Field label="Motivo">{(p) => <Textarea {...p} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}

function AppointmentSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const banks = useBankAccounts();
  const q = useQuery({ queryKey: ['appointment', id], queryFn: () => get<Appointment>(`/optics/appointments/${id}`) });
  const a = q.data;
  const [mode, setMode] = useState<'reschedule' | 'invoice' | null>(null);
  const [rs, setRs] = useState({ date: '', startsAt: '' });
  const [pay, setPay] = useState({ method: 'cash', amount: '', bankAccountId: '', charge: true });
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['appointment', id] }); await qc.invalidateQueries({ queryKey: ['appointments'] }); toast(ok); setMode(null); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const open = a && ['scheduled', 'confirmed'].includes(a.status);
  return (
    <Sheet open onClose={onClose} title={a ? `Cita de ${a.patientName}` : 'Cita'} description={a ? `${a.typeName} · ${fmtDay(a.startsAt)} ${fmtTime(a.startsAt)}–${fmtTime(a.endsAt)}` : undefined}
      footer={a && <>
        {a.status === 'scheduled' && can('optics.appointment.write') && <Button variant="secondary" onClick={() => void run(() => post(`/optics/appointments/${id}/status`, { status: 'confirmed' }), 'Cita confirmada')}>Confirmar</Button>}
        {open && can('optics.appointment.write') && <Button variant="secondary" onClick={() => void run(() => post(`/optics/appointments/${id}/status`, { status: 'attended' }), 'Marcada como atendida')}>Atendida</Button>}
        {open && can('optics.appointment.write') && <Button variant="ghost" onClick={() => void run(() => post(`/optics/appointments/${id}/status`, { status: 'no_show' }), 'Registrada la inasistencia')}>No asistió</Button>}
        {open && can('optics.appointment.write') && <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la cancelación'); if (reason) void run(() => post(`/optics/appointments/${id}/status`, { status: 'cancelled', reason }), 'Cita cancelada'); }}>Cancelar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!a ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <div className="flex gap-2"><Badge tone={APPT_STATUS[a.status]?.tone}>{APPT_STATUS[a.status]?.label}</Badge>{a.invoiceNumber && <Badge tone="primary">Factura {a.invoiceNumber}</Badge>}</div>
          <dl className="grid grid-cols-2 gap-3 text-base">
            <div><dt className="text-sm text-ink-soft">Paciente</dt><dd><Link className="text-primary hover:underline" href={`/optics/patients?id=${a.patientId}`}>{a.patientName}</Link> <span className="num text-sm text-ink-soft">{a.recordNumber}</span></dd></div>
            <div><dt className="text-sm text-ink-soft">Motivo</dt><dd>{a.reason ?? '—'}</dd></div>
          </dl>
          {a.cancelReason && <Alert tone="warn">Cancelada: {a.cancelReason}</Alert>}
          <div className="flex flex-wrap gap-2">
            {can('optics.clinical.write') && a.status !== 'cancelled' && <Link href={`/optics/patients?id=${a.patientId}&appointment=${a.id}`}><Button>Abrir atención</Button></Link>}
            {open && can('optics.appointment.write') && <Button variant="secondary" onClick={() => { setMode('reschedule'); setRs({ date: localDate(a.startsAt), startsAt: '' }); }}>Reprogramar</Button>}
            {a.status === 'attended' && !a.invoiceId && can('optics.billing.create') && <Button variant="secondary" onClick={() => setMode('invoice')}>Facturar consulta</Button>}
          </div>
          {mode === 'reschedule' && (
            <Section title="Reprogramar">
              <Field label="Fecha">{(p) => <Input {...p} type="date" className="w-48" value={rs.date} onChange={(e) => setRs({ date: e.target.value, startsAt: '' })} />}</Field>
              <div className="mt-2"><Slots practitionerId={a.practitionerId} typeId={a.appointmentTypeId} date={rs.date} value={rs.startsAt} onPick={(s) => setRs({ ...rs, startsAt: s })} /></div>
              <Button className="mt-3" disabled={!rs.startsAt} onClick={() => void run(() => post(`/optics/appointments/${id}/reschedule`, { startsAt: rs.startsAt }), 'Cita reprogramada')}>Guardar</Button>
            </Section>
          )}
          {mode === 'invoice' && (
            <Section title="Facturar consulta">
              <Checkbox label="Registrar el pago ahora" checked={pay.charge} onChange={(v) => setPay({ ...pay, charge: v })} />
              {pay.charge && <div className="mt-2 grid grid-cols-3 gap-2">
                <Field label="Forma de pago">{(p) => <Select {...p} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{['cash', 'card', 'transfer', 'check'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}</Field>
                <Field label="Monto" hint="Vacío: el total">{(p) => <Input {...p} className="num" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value.replace(',', '.') })} />}</Field>
                <Field label="Caja / banco">{(p) => <Select {...p} value={pay.bankAccountId} onChange={(e) => setPay({ ...pay, bankAccountId: e.target.value })}><option value="">Según forma de pago</option>{banks.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
              </div>}
              <Button className="mt-3" onClick={() => void run(() => post(`/optics/appointments/${id}/invoice`, { payment: pay.charge ? { method: pay.method, amount: pay.amount || null, bankAccountId: pay.bankAccountId || null } : null }), 'Consulta facturada')}>Emitir factura</Button>
            </Section>
          )}
        </div>
      )}
    </Sheet>
  );
}
