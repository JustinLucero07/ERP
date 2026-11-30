'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useSuppliers } from '@/lib/purchasing';
import { CHARGE_TO, MNT_STATUS, PRIORITY, useProperties } from '@/lib/real-estate';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate } from '@/lib/verticals';

interface Job { id: string; number: string; propertyId: string; propertyCode: string; propertyName: string; leaseId: string | null; title: string; description: string | null; priority: string; status: string;
  supplierPartyId: string | null; supplierName: string | null; reportedDate: string; completedDate: string | null; cost: string | null; chargeTo: string; invoiceId: string | null; invoiceNumber: string | null }

function MaintenancePage() {
  const { can } = useSession();
  const params = useSearchParams();
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['re-maintenance', status], queryFn: () => get<Job[]>('/real-estate/maintenance', { status: status || undefined }) });
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  return (
    <>
      <PageHeader title="Mantenimiento" description="Solicitudes por propiedad con prioridad, proveedor, costo y fotos; si son a cargo del inquilino se le facturan."
        actions={can('real_estate.maintenance.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva solicitud</Button>} />
      <div className="mb-3 w-56"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos</option>{Object.entries(MNT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel} empty={<EmptyState title="Sin solicitudes" />} columns={[
          { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number}</span>, className: 'w-28' }, { key: 'd', header: 'Fecha', cell: (r) => fmtDate(r.reportedDate), className: 'w-28' },
          { key: 'p', header: 'Propiedad', cell: (r) => `${r.propertyCode} · ${r.propertyName}` }, { key: 't', header: 'Trabajo', cell: (r) => r.title },
          { key: 'pr', header: 'Prioridad', cell: (r) => <Badge tone={PRIORITY[r.priority]?.tone}>{PRIORITY[r.priority]?.label}</Badge> },
          { key: 'c', header: 'A cargo de', cell: (r) => CHARGE_TO[r.chargeTo] }, { key: 'co', header: 'Costo', cell: (r) => fmtMoney(r.cost), align: 'right' },
          { key: 's', header: 'Estado', cell: (r) => <Badge tone={MNT_STATUS[r.status]?.tone}>{MNT_STATUS[r.status]?.label}</Badge> },
        ]} />
      )}
      {sel && <JobSheet id={sel === 'new' ? null : sel} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><MaintenancePage /></Suspense>; }

function JobSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const props = useProperties();
  const suppliers = useSuppliers();
  const q = useQuery({ queryKey: ['re-job', id], enabled: !!id, queryFn: () => get<Job>(`/real-estate/maintenance/${id}`) });
  const j = q.data;
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [done, setDone] = useState<{ cost: string } | null>(null);
  const [charge, setCharge] = useState<{ productId: string; label: string; amount: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!f && (!id || j)) setF({ propertyId: j?.propertyId ?? '', title: j?.title ?? '', description: j?.description ?? '', priority: j?.priority ?? 'medium', supplierPartyId: j?.supplierPartyId ?? '',
    cost: j?.cost ? String(Number(j.cost)) : '', chargeTo: j?.chargeTo ?? 'company' });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try { const r = await fn() as Job; await qc.invalidateQueries({ queryKey: ['re-maintenance'] }); await qc.invalidateQueries({ queryKey: ['re-job', r.id] }); toast(ok); setDone(null); setCharge(null); return r; }
    catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); return null; }
  };
  const editable = can('real_estate.maintenance.write') && (!j || ['open', 'in_progress'].includes(j.status)) && !j?.invoiceId;
  const save = async () => {
    const body = { ...f!, description: f!.description || null, supplierPartyId: f!.supplierPartyId || null, cost: f!.cost || null };
    const r = await run(() => (id ? put(`/real-estate/maintenance/${id}`, body) : post('/real-estate/maintenance', body)), 'Solicitud guardada');
    if (r) { setF(null); if (!id) onSaved(r.id); }
  };
  return (
    <Sheet open onClose={onClose} wide title={j ? `Mantenimiento ${j.number}` : 'Nueva solicitud de mantenimiento'} description={j ? `${j.propertyCode} · ${j.propertyName}` : undefined}
      footer={<>
        {j?.status === 'open' && can('real_estate.maintenance.write') && <Button variant="secondary" className="mr-auto" onClick={() => void run(() => post(`/real-estate/maintenance/${j.id}/status`, { status: 'in_progress' }), 'En curso')}>Iniciar</Button>}
        {j && ['open', 'in_progress'].includes(j.status) && can('real_estate.maintenance.write') && !done && <Button variant="secondary" onClick={() => setDone({ cost: j.cost ? String(Number(j.cost)) : '' })}>Terminar…</Button>}
        {editable && <Button onClick={save}>Guardar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          {j && <div className="flex gap-2"><Badge tone={MNT_STATUS[j.status]?.tone}>{MNT_STATUS[j.status]?.label}</Badge>{j.invoiceNumber && <Badge tone="primary">Facturada {j.invoiceNumber}</Badge>}</div>}
          <fieldset disabled={!editable} className="grid grid-cols-3 gap-3">
            <Field label="Propiedad">{(p) => <Select {...p} value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value })}><option value="">Seleccione…</option>{props.data?.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select>}</Field>
            <Field label="Trabajo" className="col-span-2">{(p) => <Input {...p} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
            <Field label="Prioridad">{(p) => <Select {...p} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>}</Field>
            <Field label="Proveedor">{(p) => <Select {...p} value={f.supplierPartyId} onChange={(e) => setF({ ...f, supplierPartyId: e.target.value })}><option value="">—</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.legalName}</option>)}</Select>}</Field>
            <Field label="A cargo de">{(p) => <Select {...p} value={f.chargeTo} onChange={(e) => setF({ ...f, chargeTo: e.target.value })}>{Object.entries(CHARGE_TO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
            <Field label="Costo estimado">{(p) => <Input {...p} className="num" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(',', '.') })} />}</Field>
            <Field label="Descripción" className="col-span-3">{(p) => <Textarea {...p} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
          </fieldset>
          {done && j && (
            <Section title="Terminar el trabajo">
              <Field label="Costo final">{(p) => <Input {...p} className="num w-40" value={done.cost} onChange={(e) => setDone({ cost: e.target.value.replace(',', '.') })} />}</Field>
              <Button className="mt-2" onClick={() => void run(() => post(`/real-estate/maintenance/${j.id}/status`, { status: 'done', cost: done.cost || null }), 'Trabajo terminado')}>Confirmar</Button>
            </Section>
          )}
          {j?.status === 'done' && j.chargeTo === 'tenant' && !j.invoiceId && can('real_estate.collection.write') && (charge ? (
            <Section title="Facturar al inquilino">
              <div className="grid grid-cols-[1fr_10rem] gap-2">
                <ProductPicker ariaLabel="Servicio" types={['service']} value={charge.productId} label={charge.label} onSelect={(p) => setCharge({ ...charge, productId: p.id, label: `${p.code} · ${p.name}` })} />
                <Input aria-label="Valor" className="num" value={charge.amount} onChange={(e) => setCharge({ ...charge, amount: e.target.value.replace(',', '.') })} />
              </div>
              <Button className="mt-2" disabled={!charge.productId} onClick={() => void run(() => post(`/real-estate/maintenance/${j.id}/charge`, { productId: charge.productId, amount: charge.amount || null }), 'Facturado al inquilino')}>Emitir factura</Button>
            </Section>
          ) : <Button variant="secondary" className="self-start" onClick={() => setCharge({ productId: '', label: '', amount: j.cost ? String(Number(j.cost)) : '' })}>Facturar al inquilino…</Button>)}
          {j && <p className="text-sm text-ink-soft">Reportada el {fmtDate(j.reportedDate)}{j.completedDate && ` · terminada el ${fmtDate(j.completedDate)}`}. La factura del proveedor se registra en Compras.</p>}
          {j && <AttachmentsPanel entity="real_estate.maintenance_request" recordId={j.id} editable={can('real_estate.maintenance.write')} />}
        </div>
      )}
    </Sheet>
  );
}
