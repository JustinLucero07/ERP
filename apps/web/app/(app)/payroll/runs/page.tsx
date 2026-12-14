'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, FileText, Mail, Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { EntriesPanel } from '@/components/entries-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useBankAccounts } from '@/lib/accounting';
import { ApiError, get, openFile, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { CONCEPT_KIND, RUN_KIND, RUN_STATUS, useEmployees, useInputs } from '@/lib/payroll';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface RunRow { id: string; number: string | null; kind: string; description: string; periodStart: string; periodEnd: string; payDate: string; status: string; totalNet: string; employees: number; paidAt: string | null }
interface Run extends RunRow {
  kindLabel: string; totalEarnings: string; totalDeductions: string; totalEmployer: string; totalProvisions: string; calculatedBy: string | null; voidReason: string | null;
  employeesDetail: Array<{ id: string; employeeId: string; name: string; idNumber: string; code: string; daysWorked: string; earnings: string; deductions: string; employer: string; provisions: string; net: string;
    lines: Array<{ code: string; name: string; kind: string; amount: string }> }>;
  novelties: Array<{ employeeId: string; inputCode: string; value: string }>;
}
const StatusBadge = ({ status }: { status: string }) => <Badge tone={RUN_STATUS[status]?.tone ?? 'neutral'}>{RUN_STATUS[status]?.label ?? status}</Badge>;

function RunsPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [create, setCreate] = useState(false);
  const q = useQuery({ queryKey: ['payroll-runs'], queryFn: () => get<RunRow[]>('/payroll/runs') });
  return (
    <>
      <PageHeader title="Roles de pago" description="Registre novedades, calcule con las fórmulas de los conceptos, revise y apruebe (otra persona). Al aprobar se contabiliza; al pagar, sale del banco."
        actions={can('payroll.run.write') && <Button onClick={() => setCreate(true)}><Plus className="size-4" />Nuevo rol</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin roles de pago" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? '—'}</span>, className: 'w-32' },
          { key: 'd', header: 'Descripción', cell: (r) => r.description },
          { key: 'k', header: 'Tipo', cell: (r) => RUN_KIND[r.kind] },
          { key: 'p', header: 'Período', cell: (r) => <span className="num">{formatDate(r.periodStart)} – {formatDate(r.periodEnd)}</span> },
          { key: 'e', header: 'Empleados', cell: (r) => r.employees, align: 'right' },
          { key: 't', header: 'Neto', cell: (r) => fmtMoney(r.totalNet), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <span className="flex gap-1"><StatusBadge status={r.status} />{r.paidAt && <Badge tone="primary">Pagado</Badge>}</span>, className: 'w-52' },
        ]} />
      )}
      {create && <NewRun onClose={() => setCreate(false)} onCreated={(id) => { setCreate(false); setSel(id); }} />}
      {sel && <RunSheet id={sel} onClose={() => setSel(null)} />}
    </>
  );
}
export default function Page() { return <Suspense><RunsPage /></Suspense>; }

function NewRun({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const t = today();
  const first = `${t.slice(0, 8)}01`;
  const last = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const [f, setF] = useState({ kind: 'regular', periodStart: first, periodEnd: last, payDate: last });
  const [error, setError] = useState<string | null>(null);
  const setKind = (kind: string) => {
    const y = Number(t.slice(0, 4));
    // legal accrual periods: 13th Dec–Nov (paid by Dec 24); 14th per region (default Mar–Feb, Costa/Galápagos)
    if (kind === 'd13') setF({ kind, periodStart: `${y - 1}-12-01`, periodEnd: `${y}-11-30`, payDate: `${y}-12-20` });
    else if (kind === 'd14') setF({ kind, periodStart: `${y - 1}-03-01`, periodEnd: `${y}-02-28`, payDate: `${y}-03-15` });
    else setF({ kind, periodStart: first, periodEnd: last, payDate: last });
  };
  const save = async () => {
    setError(null);
    try { const r = await post<{ id: string }>('/payroll/runs', f); await qc.invalidateQueries({ queryKey: ['payroll-runs'] }); onCreated(r.id); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nuevo rol de pagos" footer={<Button onClick={save}>Crear</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Tipo">{(p) => <Select {...p} value={f.kind} onChange={(e) => setKind(e.target.value)}><option value="regular">Rol mensual</option><option value="d13">Pago del décimo tercero</option><option value="d14">Pago del décimo cuarto</option></Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Desde">{(p) => <Input {...p} type="date" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} />}</Field>
          <Field label="Hasta">{(p) => <Input {...p} type="date" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} />}</Field>
        </div>
        <Field label="Fecha de pago">{(p) => <Input {...p} type="date" value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} />}</Field>
        {f.kind !== 'regular' && <p className="text-sm text-ink-soft">Paga lo provisionado en los roles mensuales aprobados a quienes no lo cobran mensualizado.</p>}
      </div>
    </Sheet>
  );
}

function RunSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['payroll-run', id], queryFn: () => get<Run>(`/payroll/runs/${id}`) });
  const [tab, setTab] = useState<'results' | 'novelties'>('results');
  const router = useRouter();
  const [pay, setPay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = q.data;
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try { await fn(); await q.refetch(); await qc.invalidateQueries({ queryKey: ['payroll-runs'] }); toast(msg); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const editable = r && (r.status === 'draft' || r.status === 'calculated');
  const footer = !r ? undefined : <>
    {r.status === 'posted' && !r.paidAt && r.kind !== 'settlement' && can('payroll.run.approve') && <VoidButton onVoid={(reason) => run(() => post(`/payroll/runs/${id}/void`, { reason }), 'Rol anulado; su asiento fue revertido')} />}
    {editable && r.kind === 'regular' && can('payroll.run.write') && <Button variant="ghost" onClick={() => router.push(`/settings/import?importer=payroll.novelties&run=${id}&ref=${encodeURIComponent(r.description)}`)}><FileSpreadsheet className="size-4" />Novedades desde Excel</Button>}
    {editable && can('payroll.run.write') && <Button variant={r.status === 'calculated' ? 'secondary' : 'primary'} onClick={() => run(() => post(`/payroll/runs/${id}/calculate`), 'Rol calculado')}>{r.status === 'calculated' ? 'Recalcular' : 'Calcular'}</Button>}
    {r.status === 'calculated' && can('payroll.run.approve') && <Button onClick={() => run(() => post(`/payroll/runs/${id}/approve`), 'Rol aprobado y contabilizado')}>Aprobar</Button>}
    {r.status === 'posted' && <Button variant="secondary" onClick={() => void openFile(`/payroll/runs/${id}/bank-file`, { download: `pagos-${r.number}.csv` })}><Download className="size-4" />Archivo bancario</Button>}
    {r.status === 'posted' && can('payroll.run.approve') && <Button variant="secondary" onClick={() => run(async () => {
      const x = await post<{ sent: number; withoutEmail: string[]; failed: Array<{ name: string }> }>(`/payroll/runs/${id}/email-payslips`);
      if (x.withoutEmail.length || x.failed.length) setError(`Enviados ${x.sent}. Sin correo: ${x.withoutEmail.join(', ') || '—'}${x.failed.length ? ` · con error: ${x.failed.map((f) => f.name).join(', ')}` : ''}`);
    }, 'Roles enviados por correo')}><Mail className="size-4" />Enviar roles por correo</Button>}
    {r.status === 'posted' && !r.paidAt && can('payroll.run.approve') && <Button onClick={() => setPay(true)}>Registrar pago</Button>}
  </>;
  return (
    <Sheet open onClose={onClose} wide title={r ? `${r.description}${r.number ? ` · ${r.number}` : ''}` : 'Rol de pagos'} description={r ? `${r.kindLabel} · ${formatDate(r.periodStart)} – ${formatDate(r.periodEnd)} · pago ${formatDate(r.payDate)}` : undefined} footer={footer}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!r ? <Spinner /> : (
        <>
          <div className="mb-3 flex items-center gap-2"><StatusBadge status={r.status} />{r.paidAt && <Badge tone="primary">Pagado</Badge>}{r.voidReason && <span className="text-sm text-ink-soft">Anulado: {r.voidReason}</span>}
            {r.status === 'calculated' && <span className="text-sm text-ink-soft">Debe aprobarlo una persona distinta de quien lo calculó.</span>}</div>
          <div className="mb-4 grid grid-cols-5 gap-2">
            {[['Ingresos', r.totalEarnings], ['Descuentos', r.totalDeductions], ['Neto a pagar', r.totalNet], ['Aportes patronales', r.totalEmployer], ['Provisiones', r.totalProvisions]].map(([l, v]) => (
              <div key={l} className="rounded-md border border-line px-3 py-2"><p className="text-sm text-ink-soft">{l}</p><p className="num text-lg font-semibold">{fmtMoney(v)}</p></div>
            ))}
          </div>
          <div role="tablist" className="mb-3 flex gap-1 border-b border-line">
            {([['results', `Resultados (${r.employeesDetail.length})`], ...(r.kind === 'regular' ? [['novelties', 'Novedades']] : [])] as Array<[string, string]>).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k as 'results')} className={cn('-mb-px border-b-2 px-3 py-2', tab === k ? 'border-primary font-medium' : 'border-transparent text-ink-soft')}>{l}</button>
            ))}
          </div>
          {tab === 'results' ? <Results run={r} /> : <Novelties run={r} editable={Boolean(editable) && can('payroll.run.write')} onSaved={() => void q.refetch()} />}
          {r.status !== 'draft' && <EntriesPanel sourceId={r.id} />}
        </>
      )}
      {pay && r && <PaySheet run={r} onClose={() => setPay(false)} onPaid={async () => { setPay(false); await q.refetch(); await qc.invalidateQueries({ queryKey: ['payroll-runs'] }); }} />}
    </Sheet>
  );
}

function Results({ run }: { run: Run }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!run.employeesDetail.length) return <p className="text-ink-soft">{run.status === 'draft' ? 'Calcule el rol para ver los resultados.' : 'Sin valores.'}</p>;
  return (
    <table className="w-full text-base">
      <thead><tr className="border-b border-line text-left text-sm text-ink-soft"><th className="w-6" /><th className="py-2">Empleado</th><th className="text-right">Días</th><th className="text-right">Ingresos</th><th className="text-right">Descuentos</th><th className="text-right">Neto</th><th className="w-24" /></tr></thead>
      <tbody>
        {run.employeesDetail.map((e) => (
          <Fragment key={e.id}>
            <tr className="cursor-pointer border-b border-line/60 hover:bg-paper" onClick={() => setOpen(open === e.id ? null : e.id)}>
              <td>{open === e.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
              <td className="py-1.5">{e.name} <span className="num text-sm text-ink-faint">{e.code}</span></td>
              <td className="num text-right">{Number(e.daysWorked)}</td><td className="num text-right">{fmtMoney(e.earnings)}</td><td className="num text-right">{fmtMoney(e.deductions)}</td>
              <td className="num text-right font-semibold">{fmtMoney(e.net)}</td>
              <td className="text-right">{run.status !== 'draft' && <Button size="sm" variant="ghost" onClick={(ev) => { ev.stopPropagation(); void openFile(`/payroll/runs/${run.id}/payslips/${e.employeeId}`); }}><FileText className="size-3.5" />Rol</Button>}</td>
            </tr>
            {open === e.id && (
              <tr><td /><td colSpan={6} className="pb-3">
                <div className="grid grid-cols-2 gap-x-8 gap-y-0.5 text-sm">
                  {e.lines.map((l) => <div key={l.code} className="flex justify-between border-b border-line/40 py-0.5"><span><span className="text-ink-faint">{CONCEPT_KIND[l.kind]} · </span>{l.name}</span><span className="num">{fmtMoney(l.amount)}</span></div>)}
                </div>
              </td></tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

function Novelties({ run, editable, onSaved }: { run: Run; editable: boolean; onSaved(): void }) {
  const toast = useToast();
  const errorText = useErrorText();
  const employees = useEmployees('active');
  const inputs = useInputs();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(run.novelties.map((n) => [`${n.employeeId}|${n.inputCode}`, String(Number(n.value))])));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const items = Object.entries(values).map(([k, v]) => { const [employeeId, inputCode] = k.split('|'); return { employeeId: employeeId!, inputCode: inputCode!, value: v || '0' }; });
      await put(`/payroll/runs/${run.id}/novelties`, { items });
      toast('Novedades guardadas: vuelva a calcular el rol'); onSaved();
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  if (!employees.data || !inputs.data) return <Spinner />;
  return (
    <>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead><tr className="text-left text-ink-soft"><th className="sticky left-0 bg-surface py-2 pr-3">Empleado</th>{inputs.data.map((i) => <th key={i.code} className="min-w-28 px-1" title={i.description ?? ''}>{i.name}<span className="block text-xs font-normal">{i.unit === 'hours' ? 'horas' : i.unit === 'days' ? 'días' : 'valor'}</span></th>)}</tr></thead>
          <tbody>
            {employees.data.map((e) => (
              <tr key={e.id} className="border-t border-line/60">
                <td className="sticky left-0 bg-surface py-1 pr-3">{e.name}</td>
                {inputs.data.map((i) => (
                  <td key={i.code} className="px-1"><Input aria-label={`${i.name} de ${e.name}`} disabled={!editable} className="num h-8 text-right" value={values[`${e.id}|${i.code}`] ?? ''}
                    onChange={(ev) => setValues({ ...values, [`${e.id}|${i.code}`]: ev.target.value.replace(',', '.') })} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && <Button className="mt-3" onClick={save}>Guardar novedades</Button>}
    </>
  );
}

function PaySheet({ run, onClose, onPaid }: { run: Run; onClose(): void; onPaid(): Promise<void> }) {
  const toast = useToast();
  const errorText = useErrorText();
  const banks = useBankAccounts();
  const [f, setF] = useState({ date: run.payDate, method: 'transfer', bankAccountId: '', reference: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try { await post(`/payroll/runs/${run.id}/pay`, { ...f, bankAccountId: f.bankAccountId || null, reference: f.reference || null }); toast('Pago registrado'); await onPaid(); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title={`Pagar ${run.number}`} description={`Neto ${fmtMoney(run.totalNet)}`} footer={<Button onClick={save}>Registrar pago</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Fecha">{(p) => <Input {...p} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>
        <Field label="Forma de pago">{(p) => <Select {...p} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="transfer">Transferencia</option><option value="check">Cheque</option><option value="cash">Efectivo</option></Select>}</Field>
        {(banks.data?.length ?? 0) > 0 && <Field label="Sale de">{(p) => <Select {...p} value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })}><option value="">Según forma de pago</option>{banks.data!.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.name} · {fmtMoney(b.balance)}</option>)}</Select>}</Field>}
        <Field label="Referencia">{(p) => <Input {...p} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
      </div>
    </Sheet>
  );
}
