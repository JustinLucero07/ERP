'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { today } from '@/lib/inventory';
import { LEAVE_KIND, useEmployees } from '@/lib/payroll';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Leave { id: string; employeeId: string; employeeName: string; kind: string; startDate: string; endDate: string; days: string; paid: boolean; status: string; notes: string | null }
const STATUS: Record<string, { label: string; tone: 'neutral' | 'ok' | 'warn' | 'danger' }> = {
  requested: { label: 'Solicitado', tone: 'warn' }, approved: { label: 'Aprobado', tone: 'ok' }, rejected: { label: 'Rechazado', tone: 'danger' }, cancelled: { label: 'Cancelado', tone: 'neutral' },
};

export default function LeavesPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['leaves', status], queryFn: () => get<Leave[]>('/payroll/leaves', { status: status || undefined }) });
  const [create, setCreate] = useState(false);
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); await qc.invalidateQueries({ queryKey: ['leaves'] }); await qc.invalidateQueries({ queryKey: ['vacation-balance'] }); toast(msg); }
    catch (e) { toast(e instanceof ApiError ? errorText(e) : 'Error inesperado', 'danger'); }
  };
  return (
    <>
      <PageHeader title="Vacaciones y permisos" description="Las vacaciones descuentan del saldo acumulado; los permisos sin sueldo reducen los días trabajados del rol del mes."
        actions={can('payroll.leave.write') && <Button onClick={() => setCreate(true)}><Plus className="size-4" />Registrar solicitud</Button>} />
      <div className="mb-3 w-56"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin solicitudes" />} columns={[
          { key: 'e', header: 'Empleado', cell: (l) => l.employeeName },
          { key: 'k', header: 'Tipo', cell: (l) => <>{LEAVE_KIND[l.kind]}{!l.paid && <span className="text-sm text-ink-soft"> · sin sueldo</span>}</> },
          { key: 'd', header: 'Fechas', cell: (l) => <span className="num">{formatDate(l.startDate)} – {formatDate(l.endDate)}</span> },
          { key: 'n', header: 'Días', cell: (l) => Number(l.days), align: 'right' },
          { key: 's', header: 'Estado', cell: (l) => <Badge tone={STATUS[l.status]!.tone}>{STATUS[l.status]!.label}</Badge>, className: 'w-32' },
          { key: 'a', header: '', className: 'w-64', cell: (l) => (
            <span className="flex justify-end gap-1">
              {l.status === 'requested' && can('payroll.leave.approve') && <>
                <Button size="sm" onClick={() => act(() => post(`/payroll/leaves/${l.id}/approve`), 'Aprobado')}>Aprobar</Button>
                <Button size="sm" variant="ghost" onClick={() => act(() => post(`/payroll/leaves/${l.id}/reject`), 'Rechazado')}>Rechazar</Button></>}
              {(l.status === 'requested' || l.status === 'approved') && can('payroll.leave.write') && <Button size="sm" variant="ghost" onClick={() => act(() => post(`/payroll/leaves/${l.id}/cancel`), 'Cancelado')}>Cancelar</Button>}
            </span>) },
        ]} />
      )}
      {create && <NewLeave onClose={() => setCreate(false)} />}
    </>
  );
}

function NewLeave({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const employees = useEmployees('active');
  const [f, setF] = useState({ employeeId: '', kind: 'vacation', startDate: today(), endDate: today(), paid: true, notes: '' });
  const balance = useQuery({ queryKey: ['vacation-balance', f.employeeId], enabled: !!f.employeeId && f.kind === 'vacation',
    queryFn: () => get<{ balance: string; requested: string }>(`/payroll/employees/${f.employeeId}/vacation-balance`) });
  const [error, setError] = useState<string | null>(null);
  const days = Math.max(0, Math.round((Date.parse(f.endDate) - Date.parse(f.startDate)) / 86_400_000) + 1);
  const save = async () => {
    setError(null);
    try { await post('/payroll/leaves', { ...f, notes: f.notes || null, paid: f.kind === 'unpaid' ? false : f.paid }); await qc.invalidateQueries({ queryKey: ['leaves'] }); toast('Solicitud registrada'); onClose(); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Vacaciones o permiso" footer={<Button onClick={save} disabled={!f.employeeId}>Registrar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Empleado">{(p) => <Select {...p} value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Seleccione…</option>{employees.data?.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>}</Field>
        <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(LEAVE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Desde">{(p) => <Input {...p} type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />}</Field>
          <Field label="Hasta">{(p) => <Input {...p} type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />}</Field>
        </div>
        <p className="text-sm">{days} días calendario{f.kind === 'vacation' && balance.data ? ` · saldo disponible ${(Number(balance.data.balance) - Number(balance.data.requested)).toFixed(2)} días` : ''}</p>
        {f.kind !== 'unpaid' && f.kind !== 'vacation' && <Checkbox label="Con sueldo" checked={f.paid} onChange={(v) => setF({ ...f, paid: v })} />}
        <Field label="Observaciones">{(p) => <Input {...p} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}
