'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { CONCEPT_KIND, SETTLEMENT_REASON, useEmployees } from '@/lib/payroll';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Row { id: string; employeeName: string; terminationDate: string; reason: string; net: string; runNumber: string; runId: string }
interface Preview { vacationBalance: string; lines: Array<{ code: string; name: string; kind: string; amount: string }>; earnings: string; deductions: string; net: string }

export default function SettlementsPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['settlements'], queryFn: () => get<Row[]>('/payroll/settlements') });
  const [create, setCreate] = useState(false);
  return (
    <>
      <PageHeader title="Liquidaciones" description="Finiquito al terminar la relación laboral: sueldo de los días trabajados, décimos proporcionales, vacaciones no gozadas, desahucio e indemnización según el motivo."
        actions={can('payroll.run.approve') && <Button onClick={() => setCreate(true)}><Plus className="size-4" />Nueva liquidación</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} empty={<EmptyState title="Sin liquidaciones" />} columns={[
          { key: 'e', header: 'Empleado', cell: (r) => r.employeeName },
          { key: 'd', header: 'Salida', cell: (r) => <span className="num">{formatDate(r.terminationDate)}</span> },
          { key: 'r', header: 'Motivo', cell: (r) => SETTLEMENT_REASON[r.reason] },
          { key: 'n', header: 'Rol', cell: (r) => <Link className="num underline" href={`/payroll/runs?id=${r.runId}`}>{r.runNumber}</Link> },
          { key: 't', header: 'Neto', cell: (r) => fmtMoney(r.net), align: 'right' },
        ]} />
      )}
      {create && <NewSettlement onClose={() => setCreate(false)} />}
    </>
  );
}

function NewSettlement({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const employees = useEmployees('active');
  const [f, setF] = useState({ employeeId: '', terminationDate: today(), reason: 'resignation', notes: '' });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const body = () => ({ ...f, notes: f.notes || null });
  const run = async (fn: () => Promise<void>) => { setError(null); try { await fn(); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } };
  return (
    <Sheet open onClose={onClose} wide title="Liquidación de haberes"
      footer={<><Button variant="secondary" disabled={!f.employeeId} onClick={() => run(async () => setPreview(await post<Preview>('/payroll/settlements/preview', body())))}>Calcular vista previa</Button>
        <Button disabled={!preview} onClick={() => run(async () => { await post('/payroll/settlements', body()); await qc.invalidateQueries({ queryKey: ['settlements'] }); await qc.invalidateQueries({ queryKey: ['employees'] }); toast('Liquidación emitida; el empleado quedó inactivo'); onClose(); })}>Emitir liquidación</Button></>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Field label="Empleado">{(p) => <Select {...p} value={f.employeeId} onChange={(e) => { setF({ ...f, employeeId: e.target.value }); setPreview(null); }}><option value="">Seleccione…</option>{employees.data?.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>}</Field>
        <Field label="Fecha de salida">{(p) => <Input {...p} type="date" value={f.terminationDate} onChange={(e) => { setF({ ...f, terminationDate: e.target.value }); setPreview(null); }} />}</Field>
        <Field label="Motivo">{(p) => <Select {...p} value={f.reason} onChange={(e) => { setF({ ...f, reason: e.target.value }); setPreview(null); }}>{Object.entries(SETTLEMENT_REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        <Field label="Observaciones" className="col-span-3">{(p) => <Input {...p} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
      </div>
      {preview && (
        <>
          <p className="mb-2 text-sm text-ink-soft">Saldo de vacaciones no gozadas: {preview.vacationBalance} días</p>
          <DataTable rows={preview.lines.map((l) => ({ ...l, id: l.code }))} columns={[
            { key: 'n', header: 'Concepto', cell: (l) => l.name }, { key: 'k', header: 'Tipo', cell: (l) => CONCEPT_KIND[l.kind] },
            { key: 'a', header: 'Valor', cell: (l) => fmtMoney(l.amount), align: 'right' },
          ]} />
          <p className="num mt-2 text-right text-lg font-semibold">Ingresos {fmtMoney(preview.earnings)} · descuentos {fmtMoney(preview.deductions)} · neto {fmtMoney(preview.net)}</p>
        </>
      )}
    </Sheet>
  );
}
