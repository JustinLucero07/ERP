'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Send } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, del, get, post, put } from '@/lib/api';
import type { SavedReport } from '@/lib/reporting';
import { useErrorText } from '@/lib/use-error-text';
import { formatDateTime } from '@/lib/utils';
import { WEEKDAYS } from '@/lib/verticals';

interface Schedule { id: string; reportId: string; reportName: string; frequency: 'daily' | 'weekly' | 'monthly'; time: string; weekday: number | null; monthDay: number | null;
  recipients: string[]; format: 'xlsx' | 'pdf'; subject: string | null; active: boolean; nextRunAt: string; lastRunAt: string | null; lastStatus: string | null }
interface Delivery { id: string; reportName: string; sentAt: string; status: 'sent' | 'failed'; recipients: string[]; rows: number | null; error: string | null; manual: boolean }
const when = (s: Schedule) => (s.frequency === 'daily' ? `Todos los días a las ${s.time}` : s.frequency === 'weekly' ? `Cada ${WEEKDAYS[(s.weekday ?? 1) - 1]![1].toLowerCase()} a las ${s.time}` : `El día ${s.monthDay} de cada mes a las ${s.time}`);

function SchedulesPage() {
  const params = useSearchParams();
  const q = useQuery({ queryKey: ['report-schedules'], queryFn: () => get<Schedule[]>('/reporting/schedules') });
  const log = useQuery({ queryKey: ['report-deliveries'], queryFn: () => get<Delivery[]>('/reporting/deliveries') });
  const [edit, setEdit] = useState<Schedule | 'new' | null>(params.get('report') ? 'new' : null);
  return (
    <>
      <PageHeader title="Envíos programados" description="Reportes que se envían solos por correo en Excel o PDF. Cada envío se ejecuta con los permisos de quien lo programó."
        actions={<Button onClick={() => setEdit('new')}><Plus className="size-4" />Programar envío</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={setEdit} empty={<EmptyState title="Sin envíos programados" />} columns={[
          { key: 'r', header: 'Reporte', cell: (s) => <span className="font-medium">{s.reportName}</span> }, { key: 'w', header: 'Frecuencia', cell: when },
          { key: 't', header: 'Destinatarios', cell: (s) => s.recipients.join(', ') }, { key: 'f', header: 'Formato', cell: (s) => (s.format === 'pdf' ? 'PDF' : 'Excel'), className: 'w-20' },
          { key: 'n', header: 'Próximo envío', cell: (s) => (s.active ? formatDateTime(s.nextRunAt) : '—') },
          { key: 's', header: '', cell: (s) => (!s.active ? <Badge>Inactivo</Badge> : s.lastStatus === 'failed' ? <Badge tone="danger">Último falló</Badge> : s.lastStatus === 'sent' ? <Badge tone="ok">Al día</Badge> : null), className: 'w-28' },
        ]} />
      )}
      <div className="mt-6"><Section title="Historial de envíos">
        <DataTable rows={log.data ?? []} empty={<EmptyState title="Todavía no se ha enviado nada" />} columns={[
          { key: 'd', header: 'Fecha', cell: (d) => formatDateTime(d.sentAt), className: 'w-44' }, { key: 'r', header: 'Reporte', cell: (d) => d.reportName },
          { key: 't', header: 'Destinatarios', cell: (d) => d.recipients.join(', ') }, { key: 'n', header: 'Filas', cell: (d) => d.rows ?? '—', align: 'right' },
          { key: 'm', header: 'Origen', cell: (d) => (d.manual ? 'Manual' : 'Programado') },
          { key: 's', header: 'Resultado', cell: (d) => (d.status === 'sent' ? <Badge tone="ok">Enviado</Badge> : <span title={d.error ?? ''}><Badge tone="danger">Falló</Badge> <span className="text-sm text-ink-soft">{d.error}</span></span>) },
        ]} />
      </Section></div>
      {edit && <ScheduleSheet item={edit === 'new' ? null : edit} presetReport={params.get('report')} onClose={() => setEdit(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><SchedulesPage /></Suspense>; }

function ScheduleSheet({ item, presetReport, onClose }: { item: Schedule | null; presetReport: string | null; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const reports = useQuery({ queryKey: ['saved-reports'], queryFn: () => get<SavedReport[]>('/reporting/reports') });
  const [f, setF] = useState({ reportId: item?.reportId ?? presetReport ?? '', frequency: item?.frequency ?? 'weekly', time: item?.time ?? '07:00', weekday: String(item?.weekday ?? 1),
    monthDay: String(item?.monthDay ?? 1), recipients: item?.recipients.join(', ') ?? '', format: item?.format ?? 'xlsx', subject: item?.subject ?? '', active: item?.active ?? true });
  const [error, setError] = useState<string | null>(null);
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['report-schedules'] }); await qc.invalidateQueries({ queryKey: ['report-deliveries'] }); };
  const save = async () => {
    setError(null);
    const body = { ...f, weekday: Number(f.weekday), monthDay: Number(f.monthDay), subject: f.subject || null, recipients: f.recipients.split(/[,;\s]+/).filter(Boolean) };
    try { await (item ? put(`/reporting/schedules/${item.id}`, body) : post('/reporting/schedules', body)); await refresh(); toast('Envío programado'); onClose(); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={item ? `Envío de ${item.reportName}` : 'Programar envío'}
      footer={<>
        {item && <Button variant="ghost" className="mr-auto" onClick={async () => {
          try { const r = await post<{ status: string; rows: number | null; error: string | null }>(`/reporting/schedules/${item.id}/send`); await refresh();
            toast(r.status === 'sent' ? `Enviado (${r.rows} filas)` : `No se pudo enviar: ${r.error}`, r.status === 'sent' ? 'ok' : 'danger'); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error'); }
        }}><Send className="size-4" />Enviar ahora</Button>}
        {item && <Button variant="danger" onClick={async () => { if (!confirm('¿Quitar este envío programado?')) return; await del(`/reporting/schedules/${item.id}`); await refresh(); onClose(); }}>Quitar</Button>}
        <Button onClick={save}>Guardar</Button>
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Reporte">{(p) => <Select {...p} value={f.reportId} onChange={(e) => setF({ ...f, reportId: e.target.value })}><option value="">Seleccione…</option>{reports.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}</Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Frecuencia">{(p) => <Select {...p} value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value as 'weekly' })}><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="monthly">Mensual</option></Select>}</Field>
          {f.frequency === 'weekly' && <Field label="Día">{(p) => <Select {...p} value={f.weekday} onChange={(e) => setF({ ...f, weekday: e.target.value })}>{WEEKDAYS.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</Select>}</Field>}
          {f.frequency === 'monthly' && <Field label="Día del mes">{(p) => <Select {...p} value={f.monthDay} onChange={(e) => setF({ ...f, monthDay: e.target.value })}>{Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</Select>}</Field>}
          <Field label="Hora">{(p) => <Input {...p} type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />}</Field>
        </div>
        <Field label="Destinatarios" hint="Correos separados por coma">{(p) => <Input {...p} value={f.recipients} onChange={(e) => setF({ ...f, recipients: e.target.value })} />}</Field>
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="Formato">{(p) => <Select {...p} value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as 'xlsx' })}><option value="xlsx">Excel</option><option value="pdf">PDF</option></Select>}</Field>
          <Field label="Asunto">{(p) => <Input {...p} placeholder="Reporte: nombre del reporte" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />}</Field>
        </div>
        <Checkbox label="Activo" checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
      </div>
    </Sheet>
  );
}
