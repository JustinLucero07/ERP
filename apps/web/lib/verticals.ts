'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { formatDate } from './utils';

export interface ProductRow { id: string; code: string; name: string; type: string; baseUom: string; tracking: string }
/** Products for selectors (first 200, active). */
export const useProducts = (types?: string[]) => useQuery({
  queryKey: ['products-all', types?.join(',') ?? ''], staleTime: 60_000,
  queryFn: async () => (await get<{ items: ProductRow[] }>('/inventory/products', { limit: 200, active: true })).items.filter((p) => !types || types.includes(p.type)),
});
export const ORDER_STATUS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger' }> = {
  draft: { label: 'Borrador', tone: 'neutral' }, released: { label: 'Liberada', tone: 'primary' }, posted: { label: 'Cerrada', tone: 'ok' }, cancelled: { label: 'Anulada', tone: 'danger' },
  voided: { label: 'Reversada', tone: 'danger' },
};
export const QC_STATUS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger' }> = {
  pending: { label: 'Calidad pendiente', tone: 'warn' }, passed: { label: 'Calidad aprobada', tone: 'ok' }, failed: { label: 'Calidad rechazada', tone: 'danger' }, waived: { label: 'Dispensa de calidad', tone: 'warn' },
};
export const WO_STATUS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger' }> = {
  scheduled: { label: 'Programada', tone: 'neutral' }, in_progress: { label: 'En curso', tone: 'primary' }, completed: { label: 'Completada', tone: 'ok' }, cancelled: { label: 'Cancelada', tone: 'danger' },
};
export const CONTRACT_STATUS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger' }> = {
  draft: { label: 'Borrador', tone: 'neutral' }, active: { label: 'Activo', tone: 'ok' }, suspended: { label: 'Suspendido', tone: 'warn' }, ended: { label: 'Terminado', tone: 'danger' },
};
export const FREQ_UNIT: Record<string, string> = { day: 'días', week: 'semanas', month: 'meses' };
export const fmtTime = (iso: string) => new Intl.DateTimeFormat('es-EC', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Guayaquil' }).format(new Date(iso));
export const fmtDay = (iso: string) => new Intl.DateTimeFormat('es-EC', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'America/Guayaquil' }).format(new Date(iso));
export const localDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date(iso));
export const fmtDate = (d: string | null | undefined) => (d ? formatDate(d) : '—');

// ---------- field services ----------
export interface Technician { id: string; code: string; name: string; idNumber: string; email: string | null; userId: string | null; hourlyCost: string; skills: string[]; isActive: boolean; partyId: string }
export interface Crew { id: string; code: string; name: string; isActive: boolean; technicianIds: string[] }
export interface ChecklistTpl { id: string; code: string; name: string; isActive: boolean; items: Array<{ key: string; label: string; required: boolean }> }
export const useTechnicians = () => useQuery({ queryKey: ['fs-technicians'], staleTime: 60_000, queryFn: () => get<Technician[]>('/field-services/technicians') });
export const useCrews = () => useQuery({ queryKey: ['fs-crews'], staleTime: 60_000, queryFn: () => get<Crew[]>('/field-services/crews') });
export const useChecklists = () => useQuery({ queryKey: ['fs-checklists'], staleTime: 60_000, queryFn: () => get<ChecklistTpl[]>('/field-services/checklists') });
/** `datetime-local` value (company time, Ecuador mainland UTC−5) → ISO with offset, and back. */
export const localToIso = (v: string) => `${v}:00-05:00`;
export const isoToLocal = (iso: string) => {
  const d = new Date(new Date(iso).getTime() - 5 * 3_600_000);
  return d.toISOString().slice(0, 16);
};

// ---------- shared date helpers (calendar weeks) ----------
export const addDaysIso = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const mondayOf = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return addDaysIso(d, -((x.getUTCDay() + 6) % 7)); };
export const dayLabel = (d: string) => new Intl.DateTimeFormat('es-EC', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
export const WEEKDAYS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [7, 'Dom']] as const;
type Tone = 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
export const PAY_METHODS: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia', check: 'Cheque', other: 'Otro' };
export const statusMap = (m: Record<string, [string, Tone]>) => Object.fromEntries(Object.entries(m).map(([k, [label, tone]]) => [k, { label, tone }])) as Record<string, { label: string; tone: Tone }>;
