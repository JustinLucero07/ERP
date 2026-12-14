'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { NewWorkOrderSheet, type WorkOrder, WorkOrderSheet } from '@/components/work-order-sheet';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/misc';
import { ApiError, get, post } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { useErrorText } from '@/lib/use-error-text';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { fmtTime, localDate, useTechnicians, WO_STATUS } from '@/lib/verticals';

const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const monday = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return addDays(d, -((x.getUTCDay() + 6) % 7)); };
const dayLabel = (d: string) => new Intl.DateTimeFormat('es-EC', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
const tone: Record<string, string> = { scheduled: 'border-l-primary', in_progress: 'border-l-warn', completed: 'border-l-ok', cancelled: 'border-l-danger opacity-60' };

export default function CalendarPage() {
  const { can } = useSession();
  const [week, setWeek] = useState(monday(today()));
  const [tech, setTech] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [newAt, setNewAt] = useState<string | null>(null);
  const techs = useTechnicians();
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const q = useQuery({ queryKey: ['work-orders', 'week', week, tech], queryFn: () => get<WorkOrder[]>('/field-services/work-orders', { from: days[0], to: days[6], technicianId: tech || undefined }) });
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const canMove = can('field_services.work_order.schedule');
  /** Moves a visit to another day keeping its hours and technicians (the server rejects overlaps). */
  const moveTo = async (id: string, day: string) => {
    const w = q.data?.find((x) => x.id === id);
    if (!w || localDate(w.scheduledStart) === day) return;
    const shift = (Date.parse(`${day}T12:00:00Z`) - Date.parse(`${localDate(w.scheduledStart)}T12:00:00Z`));
    const iso = (v: string) => new Date(Date.parse(v) + shift).toISOString();
    try {
      await post(`/field-services/work-orders/${id}/assign`, { scheduledStart: iso(w.scheduledStart), scheduledEnd: iso(w.scheduledEnd), technicianIds: w.technicianIds });
      toast(`Visita de ${w.customerName} movida al ${dayLabel(day)}`);
    } catch (e) { toast(e instanceof ApiError ? errorText(e) : 'No se pudo mover la visita', 'danger'); }
    await qc.invalidateQueries({ queryKey: ['work-orders'] });
  };
  const techName = (id: string) => techs.data?.find((t) => t.id === id)?.name.split(' ')[0] ?? '';
  return (
    <>
      <PageHeader title="Calendario de servicios" description="Visitas programadas por semana. Arrastre una visita a otro día para reprogramarla; un técnico nunca queda en dos visitas a la misma hora."
        actions={can('field_services.work_order.schedule') && <Button onClick={() => setNewAt(`${today()}T08:00`)}><Plus className="size-4" />Nueva orden</Button>} />
      <div className="mb-3 flex items-center gap-2">
        <Button variant="secondary" size="sm" aria-label="Semana anterior" onClick={() => setWeek(addDays(week, -7))}><ChevronLeft className="size-4" /></Button>
        <Button variant="secondary" size="sm" onClick={() => setWeek(monday(today()))}>Hoy</Button>
        <Button variant="secondary" size="sm" aria-label="Semana siguiente" onClick={() => setWeek(addDays(week, 7))}><ChevronRight className="size-4" /></Button>
        <span className="ml-2 font-medium">{dayLabel(days[0]!)} – {dayLabel(days[6]!)}</span>
        <div className="ml-auto w-60"><Select aria-label="Técnico" value={tech} onChange={(e) => setTech(e.target.value)}><option value="">Todos los técnicos</option>{techs.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></div>
      </div>
      <div className="grid grid-cols-7 gap-2">
        {days.map((d) => {
          const items = (q.data ?? []).filter((w) => localDate(w.scheduledStart) === d);
          return (
            <div key={d} className={cn('flex min-h-64 flex-col gap-1.5 rounded-lg border border-line bg-surface p-2 transition-colors', d === today() && 'border-primary', over === d && dragging && 'border-primary bg-primary-wash/60')}
              onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(d); } }} onDragLeave={() => setOver((o) => (o === d ? null : o))}
              onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); setOver(null); setDragging(null); if (id) void moveTo(id, d); }}>
              <div className="flex items-center justify-between">
                <span className={cn('text-sm font-medium capitalize', d === today() ? 'text-primary' : 'text-ink-soft')}>{dayLabel(d)}</span>
                {can('field_services.work_order.schedule') && <button type="button" aria-label={`Nueva orden el ${dayLabel(d)}`} className="text-ink-faint hover:text-ink" onClick={() => setNewAt(`${d}T08:00`)}><Plus className="size-3.5" /></button>}
              </div>
              {items.map((w) => (
                <button key={w.id} type="button" onClick={() => setSel(w.id)} title={WO_STATUS[w.status]?.label}
                  draggable={canMove && w.status === 'scheduled'} onDragStart={(e) => { e.dataTransfer.setData('text/plain', w.id); e.dataTransfer.effectAllowed = 'move'; setDragging(w.id); }}
                  onDragEnd={() => { setDragging(null); setOver(null); }}
                  className={cn('rounded border border-line border-l-4 bg-paper px-2 py-1 text-left text-sm hover:bg-ink/5', tone[w.status], canMove && w.status === 'scheduled' && 'cursor-grab active:cursor-grabbing', dragging === w.id && 'opacity-50')}>
                  <span className="num font-medium">{fmtTime(w.scheduledStart)}–{fmtTime(w.scheduledEnd)}</span>
                  <span className="block truncate">{w.customerName}</span>
                  <span className={cn('block truncate text-xs', w.technicianIds.length ? 'text-ink-faint' : 'text-warn')}>{w.technicianIds.length ? w.technicianIds.map(techName).join(', ') : 'Sin asignar'}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {newAt && <NewWorkOrderSheet start={newAt} onClose={() => setNewAt(null)} onCreated={(id) => { setNewAt(null); setSel(id); }} />}
      {sel && <WorkOrderSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
