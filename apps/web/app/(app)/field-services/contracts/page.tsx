'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today, useWarehouses } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { CONTRACT_STATUS, fmtDate, FREQ_UNIT, useChecklists, useCrews } from '@/lib/verticals';

interface ContractRow { id: string; number: string; customerName: string; siteName: string; frequencyUnit: string; frequencyEvery: number; amount: string; billingEveryMonths: number; nextBillingDate: string; scheduledUntil: string | null; status: string }
interface Contract extends ContractRow {
  customerId: string; siteAddress: string | null; serviceProductId: string; description: string | null; visitMinutes: number; preferredTime: string; startDate: string; endDate: string | null;
  defaultCrewId: string | null; checklistTemplateId: string | null; warehouseId: string | null;
  areas: Array<{ name: string; size: string | null; unit: string | null; notes: string | null }>;
  billing: Array<{ id: string; periodStart: string; periodEnd: string; amount: string; invoiceId: string; invoiceNumber: string | null }>;
}
const freq = (c: { frequencyUnit: string; frequencyEvery: number }) => (c.frequencyEvery === 1 ? { day: 'Diaria', week: 'Semanal', month: 'Mensual' }[c.frequencyUnit] : `Cada ${c.frequencyEvery} ${FREQ_UNIT[c.frequencyUnit]}`);

function ContractsPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const params = useSearchParams();
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['fs-contracts', status], queryFn: () => get<ContractRow[]>('/field-services/contracts', { status: status || undefined }) });
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const [billDate, setBillDate] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const bill = async () => {
    setError(null);
    try {
      const r = await post<Array<{ number: string }>>('/field-services/billing/run', { date: billDate, issue: true });
      await qc.invalidateQueries({ queryKey: ['fs-contracts'] }); await qc.invalidateQueries({ queryKey: ['fs-contract'] });
      toast(r.length ? `${r.length} factura(s) emitida(s)` : 'No hay períodos pendientes de facturar');
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <>
      <PageHeader title="Contratos de servicio" description="Frecuencia de visitas, áreas, valor y facturación recurrente. Cada período se factura una sola vez."
        actions={<>{can('field_services.billing.run') && <span className="flex items-center gap-2"><Input aria-label="Facturar hasta" type="date" className="w-44" value={billDate} onChange={(e) => setBillDate(e.target.value)} /><Button variant="secondary" onClick={bill}>Facturar períodos</Button></span>}
          {can('field_services.contract.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nuevo contrato</Button>}</>} />
      {error && <div className="mb-3 max-w-3xl"><Alert>{error}</Alert></div>}
      <div className="mb-3 w-56"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos los estados</option>{Object.entries(CONTRACT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin contratos" />} columns={[
          { key: 'n', header: 'Número', cell: (c) => <span className="num font-medium">{c.number}</span>, className: 'w-28' },
          { key: 'c', header: 'Cliente', cell: (c) => c.customerName }, { key: 's', header: 'Sitio', cell: (c) => c.siteName },
          { key: 'f', header: 'Frecuencia', cell: freq },
          { key: 'a', header: 'Valor', cell: (c) => `${fmtMoney(c.amount)}${c.billingEveryMonths > 1 ? ` / ${c.billingEveryMonths} meses` : ' / mes'}`, align: 'right' },
          { key: 'b', header: 'Próxima factura', cell: (c) => fmtDate(c.nextBillingDate) },
          { key: 'u', header: 'Programado hasta', cell: (c) => fmtDate(c.scheduledUntil) },
          { key: 'st', header: 'Estado', cell: (c) => <Badge tone={CONTRACT_STATUS[c.status]?.tone}>{CONTRACT_STATUS[c.status]?.label}</Badge> },
        ]} />
      )}
      {sel && <ContractSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><ContractsPage /></Suspense>; }

type Form = Record<string, string>;
function ContractSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const customers = useCustomers();
  const crews = useCrews();
  const checklists = useChecklists();
  const warehouses = useWarehouses();
  const q = useQuery({ queryKey: ['fs-contract', id], enabled: !!id, queryFn: () => get<Contract>(`/field-services/contracts/${id}`) });
  const c = q.data;
  const [f, setF] = useState<Form | null>(null);
  const [areas, setAreas] = useState<Array<{ name: string; size: string; unit: string }>>([]);
  const [until, setUntil] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!f && (!id || c)) {
    setF(c ? { customerId: c.customerId, siteName: c.siteName, siteAddress: c.siteAddress ?? '', serviceProductId: c.serviceProductId, serviceLabel: '', description: c.description ?? '',
      frequencyUnit: c.frequencyUnit, frequencyEvery: String(c.frequencyEvery), visitMinutes: String(c.visitMinutes), preferredTime: c.preferredTime, startDate: c.startDate, endDate: c.endDate ?? '',
      amount: String(Number(c.amount)), billingEveryMonths: String(c.billingEveryMonths), nextBillingDate: c.nextBillingDate, defaultCrewId: c.defaultCrewId ?? '', checklistTemplateId: c.checklistTemplateId ?? '', warehouseId: c.warehouseId ?? '' }
      : { customerId: '', siteName: '', siteAddress: '', serviceProductId: '', serviceLabel: '', description: '', frequencyUnit: 'month', frequencyEvery: '1', visitMinutes: '60', preferredTime: '08:00',
        startDate: today(), endDate: '', amount: '', billingEveryMonths: '1', nextBillingDate: '', defaultCrewId: '', checklistTemplateId: '', warehouseId: '' });
    setAreas(c ? c.areas.map((a) => ({ name: a.name, size: a.size ? String(Number(a.size)) : '', unit: a.unit ?? '' })) : []);
    if (c) { const d = new Date(`${today()}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 3); setUntil(d.toISOString().slice(0, 10)); }
  }
  const product = useQuery({ queryKey: ['product', f?.serviceProductId], enabled: !!f?.serviceProductId && !f.serviceLabel, queryFn: () => get<{ code: string; name: string }>(`/inventory/products/${f!.serviceProductId}`) });
  const set = (k: string, v: string) => setF({ ...f!, [k]: v });
  const run = async (fn: () => Promise<unknown>, ok: string | ((r: never) => string)) => {
    setError(null);
    try {
      const r = await fn();
      await qc.invalidateQueries({ queryKey: ['fs-contract', id] }); await qc.invalidateQueries({ queryKey: ['fs-contracts'] }); await qc.invalidateQueries({ queryKey: ['work-orders'] });
      toast(typeof ok === 'string' ? ok : ok(r as never));
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const save = async () => {
    if (!f) return;
    setError(null);
    try {
      const body = { customerId: f.customerId, siteName: f.siteName, siteAddress: f.siteAddress || null, serviceProductId: f.serviceProductId, description: f.description || null,
        frequencyUnit: f.frequencyUnit, frequencyEvery: Number(f.frequencyEvery), visitMinutes: Number(f.visitMinutes), preferredTime: f.preferredTime, startDate: f.startDate, endDate: f.endDate || null,
        amount: f.amount, billingEveryMonths: Number(f.billingEveryMonths), nextBillingDate: f.nextBillingDate || null, defaultCrewId: f.defaultCrewId || null, checklistTemplateId: f.checklistTemplateId || null,
        warehouseId: f.warehouseId || null, areas: areas.filter((a) => a.name).map((a) => ({ name: a.name, size: a.size || null, unit: a.unit || null })) };
      const r = id ? await put<Contract>(`/field-services/contracts/${id}`, body) : await post<Contract>('/field-services/contracts', body);
      await qc.invalidateQueries({ queryKey: ['fs-contracts'] }); await qc.invalidateQueries({ queryKey: ['fs-contract', r.id] });
      toast('Contrato guardado'); setF(null);
      if (!id) onSaved(r.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const editable = can('field_services.contract.write') && (!c || c.status !== 'ended');
  return (
    <Sheet open onClose={onClose} wide title={c ? `Contrato ${c.number}` : 'Nuevo contrato'} description={c ? `${c.customerName} · ${c.siteName}` : undefined}
      footer={<>
        {c && can('field_services.contract.write') && <span className="mr-auto flex gap-2">
          {c.status !== 'active' && c.status !== 'ended' && <Button variant="secondary" onClick={() => void run(() => post(`/field-services/contracts/${c.id}/status`, { status: 'active' }), 'Contrato activado')}>Activar</Button>}
          {c.status === 'active' && <Button variant="secondary" onClick={() => void run(() => post(`/field-services/contracts/${c.id}/status`, { status: 'suspended' }), 'Contrato suspendido')}>Suspender</Button>}
          {c.status !== 'ended' && c.status !== 'draft' && <Button variant="danger" onClick={() => { if (confirm('¿Terminar el contrato? Se cancelan las visitas pendientes y no se factura más.')) void run(() => post(`/field-services/contracts/${c.id}/status`, { status: 'ended' }), 'Contrato terminado'); }}>Terminar</Button>}
        </span>}
        {editable && <Button onClick={save}>Guardar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          {c && <div><Badge tone={CONTRACT_STATUS[c.status]?.tone}>{CONTRACT_STATUS[c.status]?.label}</Badge></div>}
          <fieldset disabled={!editable} className="flex flex-col gap-4">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Cliente">{(p) => <Select {...p} value={f.customerId} onChange={(e) => set('customerId', e.target.value)}><option value="">Seleccione…</option>{customers.data?.map((x) => <option key={x.id} value={x.id}>{x.legalName}</option>)}</Select>}</Field>
              <Field label="Sitio">{(p) => <Input {...p} value={f.siteName} onChange={(e) => set('siteName', e.target.value)} />}</Field>
              <Field label="Dirección">{(p) => <Input {...p} value={f.siteAddress} onChange={(e) => set('siteAddress', e.target.value)} />}</Field>
              <Field label="Servicio que se factura" className="col-span-2">{(p) => <div {...p}><ProductPicker ariaLabel="Servicio" value={f.serviceProductId} label={f.serviceLabel || (product.data ? `${product.data.code} · ${product.data.name}` : '')} types={['service']}
                onSelect={(x) => setF({ ...f, serviceProductId: x.id, serviceLabel: `${x.code} · ${x.name}` })} /></div>}</Field>
              <Field label="Valor por período">{(p) => <Input {...p} className="num" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(',', '.'))} />}</Field>
            </div>
            <Section title="Visitas">
              <div className="grid grid-cols-4 gap-3">
                <Field label="Cada">{(p) => <div className="flex gap-2"><Input {...p} className="num w-20" value={f.frequencyEvery} onChange={(e) => set('frequencyEvery', e.target.value.replace(/\D/g, ''))} />
                  <Select aria-label="Unidad" value={f.frequencyUnit} onChange={(e) => set('frequencyUnit', e.target.value)}>{Object.entries(FREQ_UNIT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>}</Field>
                <Field label="Hora preferida">{(p) => <Input {...p} type="time" value={f.preferredTime} onChange={(e) => set('preferredTime', e.target.value)} />}</Field>
                <Field label="Duración (minutos)">{(p) => <Input {...p} className="num" value={f.visitMinutes} onChange={(e) => set('visitMinutes', e.target.value.replace(/\D/g, ''))} />}</Field>
                <Field label="Cuadrilla">{(p) => <Select {...p} value={f.defaultCrewId} onChange={(e) => set('defaultCrewId', e.target.value)}><option value="">Sin asignar</option>{crews.data?.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
                <Field label="Inicio">{(p) => <Input {...p} type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />}</Field>
                <Field label="Fin (opcional)">{(p) => <Input {...p} type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />}</Field>
                <Field label="Checklist">{(p) => <Select {...p} value={f.checklistTemplateId} onChange={(e) => set('checklistTemplateId', e.target.value)}><option value="">Sin checklist</option>{checklists.data?.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
                <Field label="Bodega de insumos">{(p) => <Select {...p} value={f.warehouseId} onChange={(e) => set('warehouseId', e.target.value)}><option value="">Predeterminada</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
              </div>
            </Section>
            <Section title="Facturación">
              <div className="grid grid-cols-4 gap-3">
                <Field label="Facturar cada (meses)">{(p) => <Input {...p} className="num" value={f.billingEveryMonths} onChange={(e) => set('billingEveryMonths', e.target.value.replace(/\D/g, ''))} />}</Field>
                <Field label="Próxima factura" hint="Vacío: fecha de inicio">{(p) => <Input {...p} type="date" value={f.nextBillingDate} onChange={(e) => set('nextBillingDate', e.target.value)} />}</Field>
              </div>
            </Section>
            <Section title="Áreas">
              {areas.map((a, i) => (
                <div key={i} className="mb-2 grid grid-cols-[1fr_8rem_6rem_auto] gap-2">
                  <Input aria-label="Área" placeholder="Bodega, oficinas…" value={a.name} onChange={(e) => setAreas(areas.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <Input aria-label="Tamaño" className="num text-right" value={a.size} onChange={(e) => setAreas(areas.map((x, j) => (j === i ? { ...x, size: e.target.value.replace(',', '.') } : x)))} />
                  <Input aria-label="Unidad" placeholder="m2" value={a.unit} onChange={(e) => setAreas(areas.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} />
                  <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setAreas(areas.filter((_, j) => j !== i))}><X className="size-4" /></button>
                </div>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setAreas([...areas, { name: '', size: '', unit: 'm2' }])}><Plus className="size-3.5" />Agregar área</Button>
            </Section>
            <Field label="Descripción del servicio">{(p) => <Textarea {...p} value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
          </fieldset>
          {c && c.status === 'active' && can('field_services.work_order.schedule') && (
            <Section title="Programar visitas">
              <div className="flex items-end gap-2">
                <Field label="Generar visitas hasta">{(p) => <Input {...p} type="date" value={until} onChange={(e) => setUntil(e.target.value)} />}</Field>
                <Button variant="secondary" onClick={() => void run(() => post(`/field-services/contracts/${c.id}/schedule`, { until }),
                  (r: { created: number; unassigned: unknown[] }) => `${r.created} visita(s) programada(s)${r.unassigned.length ? ` · ${r.unassigned.length} sin cuadrilla por cruce de horario` : ''}`)}>Programar</Button>
                <Link className="pb-2 text-primary hover:underline" href="/field-services/calendar">Ver calendario</Link>
              </div>
              {c.scheduledUntil && <p className="mt-1 text-sm text-ink-soft">Programado hasta {fmtDate(c.scheduledUntil)}.</p>}
            </Section>
          )}
          {c && (
            <Section title="Facturas emitidas">
              <DataTable rows={c.billing} empty={<EmptyState title="Sin facturas todavía" />} columns={[
                { key: 'p', header: 'Período', cell: (b) => `${fmtDate(b.periodStart)} – ${fmtDate(b.periodEnd)}` },
                { key: 'i', header: 'Factura', cell: (b) => <Link className="num text-primary hover:underline" href={`/sales/invoices?id=${b.invoiceId}`}>{b.invoiceNumber ?? 'Borrador'}</Link> },
                { key: 'a', header: 'Valor', cell: (b) => fmtMoney(b.amount), align: 'right' },
              ]} />
            </Section>
          )}
        </div>
      )}
    </Sheet>
  );
}
