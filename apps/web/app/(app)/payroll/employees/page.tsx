'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { CONTRACT_KIND, RUN_KIND, useEmployees, usePositions } from '@/lib/payroll';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

interface Employee {
  id: string; code: string; partyId: string; name: string; idNumber: string; email: string | null; hireDate: string; terminationDate: string | null; terminationReason: string | null;
  status: string; positionId: string | null; positionName: string | null; branchId: string; salary: string; monthly13th: boolean; monthly14th: boolean; monthlyReserveFund: boolean;
  paymentMethod: 'transfer' | 'check' | 'cash'; bankName: string | null; bankAccountNumber: string | null; bankAccountType: 'checking' | 'savings' | null;
  contracts: Array<{ id: string; kind: string; startDate: string; endDate: string | null; salary: string; status: string; weeklyHours: string }>;
}

function EmployeesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [status, setStatus] = useState<'active' | 'terminated' | ''>('active');
  const [search, setSearch] = useState('');
  const q = useEmployees(status);
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const [positions, setPositions] = useState(false);
  const rows = (q.data ?? []).filter((e) => !search || `${e.name} ${e.idNumber} ${e.code}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <PageHeader title="Empleados" description="Ficha laboral sobre el tercero: contrato, sueldo, cargo, sucursal (centro de costo), mensualización de beneficios y forma de pago."
        actions={can('payroll.employee.write') && <div className="flex gap-2"><Button variant="secondary" onClick={() => setPositions(true)}>Cargos</Button><Button onClick={() => setSel('new')}><Plus className="size-4" />Nuevo empleado</Button></div>} />
      <div className="mb-3 flex gap-3">
        <div className="w-80"><Input aria-label="Buscar empleado" placeholder="Nombre, cédula o código" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="w-48"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as 'active')}><option value="active">Activos</option><option value="terminated">Liquidados</option><option value="">Todos</option></Select></div>
      </div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin empleados" />} columns={[
          { key: 'c', header: 'Código', cell: (e) => <span className="num">{e.code}</span>, className: 'w-28' },
          { key: 'n', header: 'Nombre', cell: (e) => <>{e.name} <span className="num text-sm text-ink-faint">{e.idNumber}</span></> },
          { key: 'p', header: 'Cargo', cell: (e) => e.positionName ?? '—' },
          { key: 'b', header: 'Sucursal', cell: (e) => e.branchName },
          { key: 'h', header: 'Ingreso', cell: (e) => <span className="num">{formatDate(e.hireDate)}</span> },
          { key: 's', header: 'Sueldo', cell: (e) => fmtMoney(e.salary), align: 'right' },
          { key: 'st', header: '', cell: (e) => (e.status === 'terminated' ? <Badge>Liquidado {e.terminationDate ? formatDate(e.terminationDate) : ''}</Badge> : null), className: 'w-40' },
        ]} />
      )}
      {sel && <EmployeeSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
      {positions && <PositionsSheet onClose={() => setPositions(false)} />}
    </>
  );
}
export default function Page() { return <Suspense><EmployeesPage /></Suspense>; }

function EmployeeSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const positions = usePositions();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const q = useQuery({ queryKey: ['employee', id], queryFn: () => get<Employee>(`/payroll/employees/${id}`), enabled: !!id });
  const balance = useQuery({ queryKey: ['vacation-balance', id], queryFn: () => get<{ accrued: string; taken: string; requested: string; balance: string }>(`/payroll/employees/${id}/vacation-balance`), enabled: !!id });
  const history = useQuery({ queryKey: ['employee-history', id], queryFn: () => get<Array<{ runId: string; number: string; description: string; periodEnd: string; kind: string; net: string }>>(`/payroll/employees/${id}/history`), enabled: !!id && can('payroll.run.read') });
  const [f, setF] = useState<Record<string, string | boolean> | null>(null);
  const [contract, setContract] = useState<{ kind: string; startDate: string; endDate: string; salary: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const e = q.data;
  if (!f && (!id || e)) {
    setF(e ? { code: e.code, hireDate: e.hireDate, positionId: e.positionId ?? '', branchId: e.branchId, salary: String(Number(e.salary)), monthly13th: e.monthly13th, monthly14th: e.monthly14th,
      monthlyReserveFund: e.monthlyReserveFund, paymentMethod: e.paymentMethod, bankName: e.bankName ?? '', bankAccountNumber: e.bankAccountNumber ?? '', bankAccountType: e.bankAccountType ?? 'savings' }
      : { idType: 'national_id', idNumber: '', legalName: '', email: '', code: '', hireDate: today(), positionId: '', branchId: branches.data?.[0]?.id ?? '', salary: '', monthly13th: false,
        monthly14th: false, monthlyReserveFund: false, paymentMethod: 'transfer', bankName: '', bankAccountNumber: '', bankAccountType: 'savings', contractKind: 'indefinite' });
  }
  const set = (k: string, v: string | boolean) => setF({ ...f!, [k]: v });
  const s = (k: string) => String(f?.[k] ?? '');
  const save = async () => {
    setError(null);
    try {
      const common = { code: s('code') || null, hireDate: s('hireDate'), positionId: s('positionId') || null, branchId: s('branchId') || branches.data?.[0]?.id, salary: s('salary'),
        monthly13th: Boolean(f!.monthly13th), monthly14th: Boolean(f!.monthly14th), monthlyReserveFund: Boolean(f!.monthlyReserveFund), paymentMethod: s('paymentMethod'),
        bankName: s('bankName') || null, bankAccountNumber: s('bankAccountNumber') || null, bankAccountType: s('paymentMethod') === 'transfer' ? s('bankAccountType') : null };
      const r = id ? await put<Employee>(`/payroll/employees/${id}`, common)
        : await post<Employee>('/payroll/employees', { ...common, contractKind: s('contractKind'), party: { idType: s('idType'), idNumber: s('idNumber'), legalName: s('legalName'), email: s('email') || null } });
      await qc.invalidateQueries({ queryKey: ['employees'] }); await qc.invalidateQueries({ queryKey: ['employee', r.id] });
      toast('Empleado guardado');
      if (!id) onSaved(r.id);
    } catch (err) { setError(err instanceof ApiError ? errorText(err) : 'Error inesperado'); }
  };
  const addContract = async () => {
    setError(null);
    try {
      await post(`/payroll/employees/${id}/contracts`, { kind: contract!.kind, startDate: contract!.startDate, endDate: contract!.endDate || null, salary: contract!.salary });
      await qc.invalidateQueries({ queryKey: ['employee', id] }); await qc.invalidateQueries({ queryKey: ['employees'] });
      setContract(null); setF(null); toast('Contrato registrado; el nuevo sueldo rige desde su fecha');
    } catch (err) { setError(err instanceof ApiError ? errorText(err) : 'Error inesperado'); }
  };
  const editable = can('payroll.employee.write') && (!e || e.status === 'active');
  return (
    <Sheet open onClose={onClose} wide title={e ? e.name : 'Nuevo empleado'} description={e ? `${e.code} · ${e.idNumber}${e.status === 'terminated' ? ` · liquidado el ${formatDate(e.terminationDate!)}` : ''}` : undefined}
      footer={editable ? <Button onClick={save}>Guardar</Button> : undefined}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <fieldset disabled={!editable} className="flex flex-col gap-4">
          {!id && <div className="grid grid-cols-4 gap-3">
            <Field label="Identificación">{(p) => <Select {...p} value={s('idType')} onChange={(ev) => set('idType', ev.target.value)}><option value="national_id">Cédula</option><option value="passport">Pasaporte</option><option value="foreign_id">Extranjero</option></Select>}</Field>
            <Field label="Número">{(p) => <Input {...p} className="num" value={s('idNumber')} onChange={(ev) => set('idNumber', ev.target.value)} />}</Field>
            <Field label="Nombres y apellidos" className="col-span-2">{(p) => <Input {...p} value={s('legalName')} onChange={(ev) => set('legalName', ev.target.value)} />}</Field>
            <Field label="Correo" className="col-span-2" hint="Para enviar el rol de pagos">{(p) => <Input {...p} type="email" value={s('email')} onChange={(ev) => set('email', ev.target.value)} />}</Field>
            <Field label="Tipo de contrato" className="col-span-2">{(p) => <Select {...p} value={s('contractKind')} onChange={(ev) => set('contractKind', ev.target.value)}>{Object.entries(CONTRACT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
          </div>}
          <div className="grid grid-cols-4 gap-3">
            <Field label="Código" hint={id ? undefined : 'Vacío = automático'}>{(p) => <Input {...p} value={s('code')} onChange={(ev) => set('code', ev.target.value)} />}</Field>
            <Field label="Fecha de ingreso">{(p) => <Input {...p} type="date" value={s('hireDate')} onChange={(ev) => set('hireDate', ev.target.value)} />}</Field>
            <Field label="Sueldo mensual" hint={id ? 'Cambia con un nuevo contrato' : undefined}>{(p) => <Input {...p} className="num" disabled={!!id} value={s('salary')} onChange={(ev) => set('salary', ev.target.value.replace(',', '.'))} />}</Field>
            <Field label="Cargo">{(p) => <Select {...p} value={s('positionId')} onChange={(ev) => set('positionId', ev.target.value)}><option value="">—</option>{positions.data?.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
            <Field label="Sucursal" hint="Define el centro de costo">{(p) => <Select {...p} value={s('branchId')} onChange={(ev) => set('branchId', ev.target.value)}>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
            <Field label="Forma de pago">{(p) => <Select {...p} value={s('paymentMethod')} onChange={(ev) => set('paymentMethod', ev.target.value)}><option value="transfer">Transferencia</option><option value="check">Cheque</option><option value="cash">Efectivo</option></Select>}</Field>
            {s('paymentMethod') === 'transfer' && <>
              <Field label="Banco">{(p) => <Input {...p} value={s('bankName')} onChange={(ev) => set('bankName', ev.target.value)} />}</Field>
              <Field label="Cuenta">{(p) => <Input {...p} className="num" value={s('bankAccountNumber')} onChange={(ev) => set('bankAccountNumber', ev.target.value)} />}</Field>
              <Field label="Tipo de cuenta">{(p) => <Select {...p} value={s('bankAccountType')} onChange={(ev) => set('bankAccountType', ev.target.value)}><option value="savings">Ahorros</option><option value="checking">Corriente</option></Select>}</Field>
            </>}
          </div>
          <div className="flex flex-wrap gap-6">
            <Checkbox label="Décimo tercero mensualizado" checked={Boolean(f.monthly13th)} onChange={(v) => set('monthly13th', v)} />
            <Checkbox label="Décimo cuarto mensualizado" checked={Boolean(f.monthly14th)} onChange={(v) => set('monthly14th', v)} />
            <Checkbox label="Fondos de reserva mensualizados" checked={Boolean(f.monthlyReserveFund)} onChange={(v) => set('monthlyReserveFund', v)} />
          </div>
        </fieldset>
      )}
      {e && <>
        <div className="mt-5 grid grid-cols-4 gap-2">
          {[['Vacaciones acumuladas', balance.data?.accrued], ['Gozadas', balance.data?.taken], ['Solicitadas', balance.data?.requested], ['Saldo disponible', balance.data?.balance]].map(([l, v]) => (
            <div key={l} className="rounded-md border border-line px-3 py-2"><p className="text-sm text-ink-soft">{l}</p><p className="num text-lg font-semibold">{v ?? '—'} días</p></div>
          ))}
        </div>
        <div className="mt-5"><Section title="Contratos" actions={editable && !contract && <Button size="sm" variant="ghost" onClick={() => setContract({ kind: 'indefinite', startDate: today(), endDate: '', salary: String(Number(e.salary)) })}>Nuevo contrato / adenda</Button>}>
          <DataTable rows={e.contracts} columns={[
            { key: 'k', header: 'Tipo', cell: (c) => CONTRACT_KIND[c.kind] },
            { key: 'd', header: 'Vigencia', cell: (c) => <span className="num">{formatDate(c.startDate)} – {c.endDate ? formatDate(c.endDate) : 'indefinida'}</span> },
            { key: 's', header: 'Sueldo', cell: (c) => fmtMoney(c.salary), align: 'right' },
            { key: 'st', header: '', cell: (c) => (c.status === 'active' ? <Badge tone="ok">Vigente</Badge> : <Badge>Terminado</Badge>), className: 'w-28' },
          ]} />
          {contract && (
            <div className="mt-3 grid grid-cols-[1fr_10rem_10rem_8rem_auto] items-end gap-2">
              <Field label="Tipo">{(p) => <Select {...p} value={contract.kind} onChange={(ev) => setContract({ ...contract, kind: ev.target.value })}>{Object.entries(CONTRACT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
              <Field label="Desde">{(p) => <Input {...p} type="date" value={contract.startDate} onChange={(ev) => setContract({ ...contract, startDate: ev.target.value })} />}</Field>
              <Field label="Hasta">{(p) => <Input {...p} type="date" value={contract.endDate} onChange={(ev) => setContract({ ...contract, endDate: ev.target.value })} />}</Field>
              <Field label="Sueldo">{(p) => <Input {...p} className="num" value={contract.salary} onChange={(ev) => setContract({ ...contract, salary: ev.target.value.replace(',', '.') })} />}</Field>
              <Button onClick={addContract}>Registrar</Button>
            </div>
          )}
        </Section></div>
        {(history.data?.length ?? 0) > 0 && <div className="mt-5"><Section title="Roles de pago">
          <DataTable rows={history.data!.map((h) => ({ ...h, id: h.runId }))} columns={[
            { key: 'n', header: 'Rol', cell: (h) => <Link className="num underline" href={`/payroll/runs?id=${h.runId}`}>{h.number}</Link> },
            { key: 'd', header: 'Descripción', cell: (h) => `${h.description} · ${RUN_KIND[h.kind]}` },
            { key: 'net', header: 'Neto', cell: (h) => fmtMoney(h.net), align: 'right' },
          ]} />
        </Section></div>}
      </>}
    </Sheet>
  );
}

function PositionsSheet({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const q = usePositions();
  const [f, setF] = useState({ code: '', name: '', department: '' });
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setError(null);
    try { await post('/payroll/positions', { ...f, department: f.department || null }); setF({ code: '', name: '', department: '' }); await qc.invalidateQueries({ queryKey: ['positions'] }); }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Cargos">
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <DataTable rows={q.data ?? []} empty={<p className="p-3 text-ink-soft">Sin cargos.</p>} columns={[
        { key: 'c', header: 'Código', cell: (p) => <span className="num">{p.code}</span> }, { key: 'n', header: 'Cargo', cell: (p) => p.name }, { key: 'd', header: 'Área', cell: (p) => p.department ?? '—' },
      ]} />
      <div className="mt-3 grid grid-cols-[6rem_1fr_1fr_auto] items-end gap-2">
        <Field label="Código">{(p) => <Input {...p} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
        <Field label="Cargo">{(p) => <Input {...p} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Área">{(p) => <Input {...p} value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} />}</Field>
        <Button onClick={add} disabled={!f.code || !f.name}>Agregar</Button>
      </div>
    </Sheet>
  );
}
