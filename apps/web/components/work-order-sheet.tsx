'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, X } from 'lucide-react';
import { useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments';
import { EntriesPanel } from '@/components/entries-panel';
import { ProductPicker } from '@/components/product-picker';
import { SignaturePad } from '@/components/signature-pad';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, openFile, post } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { useWarehouses } from '@/lib/inventory';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDay, fmtTime, isoToLocal, localToIso, useChecklists, useTechnicians, WO_STATUS } from '@/lib/verticals';

export interface WorkOrder {
  id: string; number: string; contractId: string | null; contractNumber?: string | null; customerId: string; customerName: string; siteAddress: string | null; description: string;
  scheduledStart: string; scheduledEnd: string; status: string; technicianIds: string[]; checklist: Array<{ key: string; label: string; required: boolean; done: boolean; notes?: string | null }>;
  observations: string | null; laborHours: string | null; signedByName: string | null; signedById: string | null; signature?: string | null; signedAt: string | null;
  suppliesCost: string; laborCost: string; billableAmount: string | null; invoiceId: string | null; cancelReason: string | null;
  supplies?: Array<{ id: string; productName: string; uom: string; qty: string; cost: string | null }>;
}

function TechPicker({ value, onChange }: { value: string[]; onChange(v: string[]): void }) {
  const techs = useTechnicians();
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      {techs.data?.filter((t) => t.isActive).map((t) => <Checkbox key={t.id} label={t.name} checked={value.includes(t.id)} onChange={(v) => onChange(v ? [...value, t.id] : value.filter((x) => x !== t.id))} />)}
    </div>
  );
}

/** New ad-hoc work order (not from a contract). */
export function NewWorkOrderSheet({ start, onClose, onCreated }: { start?: string; onClose(): void; onCreated(id: string): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const customers = useCustomers();
  const checklists = useChecklists();
  const warehouses = useWarehouses();
  const [f, setF] = useState({ customerId: '', description: '', siteAddress: '', start: start ?? '', end: '', technicianIds: [] as string[], checklistTemplateId: '', warehouseId: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const w = await post<WorkOrder>('/field-services/work-orders', { customerId: f.customerId, description: f.description, siteAddress: f.siteAddress || null, scheduledStart: localToIso(f.start),
        scheduledEnd: localToIso(f.end), technicianIds: f.technicianIds, checklistTemplateId: f.checklistTemplateId || null, warehouseId: f.warehouseId || null });
      await qc.invalidateQueries({ queryKey: ['work-orders'] }); onCreated(w.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  return (
    <Sheet open onClose={onClose} title="Nueva orden de trabajo" footer={<Button onClick={save} disabled={!f.customerId || !f.start || !f.end || f.description.length < 3}>Programar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex flex-col gap-3">
        <Field label="Cliente">{(p) => <Select {...p} value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })}><option value="">Seleccione…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>}</Field>
        <Field label="Trabajo a realizar">{(p) => <Input {...p} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Dirección">{(p) => <Input {...p} value={f.siteAddress} onChange={(e) => setF({ ...f, siteAddress: e.target.value })} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Inicio">{(p) => <Input {...p} type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value, end: f.end && f.end > e.target.value ? f.end : '' })} />}</Field>
          <Field label="Fin">{(p) => <Input {...p} type="datetime-local" min={f.start} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />}</Field>
          <Field label="Checklist">{(p) => <Select {...p} value={f.checklistTemplateId} onChange={(e) => setF({ ...f, checklistTemplateId: e.target.value })}><option value="">Sin checklist</option>{checklists.data?.filter((c) => c.isActive).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          <Field label="Bodega de insumos">{(p) => <Select {...p} value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}><option value="">Predeterminada</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
        </div>
        <div><p className="mb-1 text-sm font-medium text-ink-soft">Técnicos</p><TechPicker value={f.technicianIds} onChange={(technicianIds) => setF({ ...f, technicianIds })} /></div>
      </div>
    </Sheet>
  );
}

type CompleteForm = { checklist: Record<string, boolean>; observations: string; laborHours: string; supplies: Array<{ productId: string; label: string; qty: string }>; signName: string; signId: string;
  signature: string | null; extraProductId: string; extraLabel: string; extraAmount: string };

export function WorkOrderSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const techs = useTechnicians();
  const q = useQuery({ queryKey: ['work-order', id], queryFn: () => get<WorkOrder>(`/field-services/work-orders/${id}`) });
  const w = q.data;
  const [assign, setAssign] = useState<{ start: string; end: string; technicianIds: string[] } | null>(null);
  const [done, setDone] = useState<CompleteForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['work-order', id] }); await qc.invalidateQueries({ queryKey: ['work-orders'] }); await qc.invalidateQueries({ queryKey: ['entries-for', id] });
      toast(ok); return true;
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); return false; }
  };
  const techName = (tid: string) => techs.data?.find((t) => t.id === tid)?.name ?? '—';
  const open = w && ['scheduled', 'in_progress'].includes(w.status);
  const complete = async () => {
    if (!done || !w) return;
    const ok = await run(() => post(`/field-services/work-orders/${id}/complete`, {
      checklist: w.checklist.map((c) => ({ key: c.key, done: Boolean(done.checklist[c.key]) })), observations: done.observations || null, laborHours: done.laborHours || '0',
      supplies: done.supplies.filter((s) => s.productId && Number(s.qty) > 0).map((s) => ({ productId: s.productId, qty: s.qty })),
      signature: { name: done.signName, idNumber: done.signId || null, image: done.signature ?? '' },
      extra: done.extraProductId && Number(done.extraAmount) > 0 ? { productId: done.extraProductId, amount: done.extraAmount } : null,
    }), 'Visita completada');
    if (ok) setDone(null);
  };
  return (
    <Sheet open onClose={onClose} wide title={w ? `Orden de trabajo ${w.number}` : 'Orden de trabajo'} description={w ? `${w.customerName}${w.contractNumber ? ` · contrato ${w.contractNumber}` : ''}` : undefined}
      footer={w && <>
        {w.status === 'completed' && <Button variant="secondary" onClick={() => void openFile(`/field-services/work-orders/${id}/certificate`)}><FileText className="size-4" />Certificado (PDF)</Button>}
        {w.status === 'scheduled' && can('field_services.work_order.execute') && <Button variant="secondary" onClick={() => void run(() => post(`/field-services/work-orders/${id}/start`), 'Visita iniciada')}>Iniciar</Button>}
        {open && can('field_services.work_order.execute') && !done && <Button onClick={() => setDone({ checklist: Object.fromEntries(w.checklist.map((c) => [c.key, c.done])), observations: w.observations ?? '', laborHours: '',
          supplies: [], signName: '', signId: '', signature: null, extraProductId: '', extraLabel: '', extraAmount: '' })}>Completar visita…</Button>}
        {w.status === 'scheduled' && can('field_services.work_order.schedule') && !assign && <Button variant="ghost" onClick={() => setAssign({ start: isoToLocal(w.scheduledStart), end: isoToLocal(w.scheduledEnd), technicianIds: w.technicianIds })}>Reprogramar</Button>}
        {open && can('field_services.work_order.schedule') && <Button variant="danger" onClick={() => { const reason = prompt('Motivo de la cancelación'); if (reason && reason.length >= 3) void run(() => post(`/field-services/work-orders/${id}/cancel`, { reason }), 'Orden cancelada'); }}>Cancelar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!w ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          <div className="flex gap-2"><Badge tone={WO_STATUS[w.status]?.tone}>{WO_STATUS[w.status]?.label}</Badge>{w.invoiceId && <Badge tone="primary">Trabajo adicional facturado</Badge>}</div>
          <dl className="grid grid-cols-3 gap-3 text-base">
            <div><dt className="text-sm text-ink-soft">Fecha</dt><dd>{fmtDay(w.scheduledStart)} · {fmtTime(w.scheduledStart)}–{fmtTime(w.scheduledEnd)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Técnicos</dt><dd>{w.technicianIds.map(techName).join(', ') || <span className="text-warn">Sin asignar</span>}</dd></div>
            <div><dt className="text-sm text-ink-soft">Dirección</dt><dd>{w.siteAddress ?? '—'}</dd></div>
            <div className="col-span-3"><dt className="text-sm text-ink-soft">Trabajo</dt><dd>{w.description}</dd></div>
          </dl>
          {w.cancelReason && <Alert tone="warn">Cancelada: {w.cancelReason}</Alert>}

          {assign && (
            <Section title="Reprogramar y asignar">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Inicio">{(p) => <Input {...p} type="datetime-local" value={assign.start} onChange={(e) => setAssign({ ...assign, start: e.target.value })} />}</Field>
                <Field label="Fin">{(p) => <Input {...p} type="datetime-local" value={assign.end} onChange={(e) => setAssign({ ...assign, end: e.target.value })} />}</Field>
              </div>
              <div className="mt-2"><TechPicker value={assign.technicianIds} onChange={(technicianIds) => setAssign({ ...assign, technicianIds })} /></div>
              <div className="mt-3 flex gap-2">
                <Button onClick={async () => { if (await run(() => post(`/field-services/work-orders/${id}/assign`, { scheduledStart: localToIso(assign.start), scheduledEnd: localToIso(assign.end), technicianIds: assign.technicianIds }), 'Orden reprogramada')) setAssign(null); }}>Guardar</Button>
                <Button variant="ghost" onClick={() => setAssign(null)}>Cancelar</Button>
              </div>
            </Section>
          )}

          {w.checklist.length > 0 && (
            <Section title="Checklist">
              <ul className="flex flex-col gap-1.5">
                {w.checklist.map((c) => (
                  <li key={c.key}>{done
                    ? <Checkbox label={<>{c.label}{c.required && <span className="text-danger"> *</span>}</>} checked={Boolean(done.checklist[c.key])} onChange={(v) => setDone({ ...done, checklist: { ...done.checklist, [c.key]: v } })} />
                    : <span className={c.done ? '' : 'text-ink-faint'}>{c.done ? '✓' : '○'} {c.label}{c.required && !c.done && <span className="text-sm"> (obligatorio)</span>}</span>}</li>
                ))}
              </ul>
            </Section>
          )}

          {done && (
            <Section title="Cierre de la visita">
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-[10rem_1fr] gap-3">
                  <Field label="Horas trabajadas" hint="Por cada técnico asignado">{(p) => <Input {...p} className="num" value={done.laborHours} onChange={(e) => setDone({ ...done, laborHours: e.target.value.replace(',', '.') })} />}</Field>
                  <Field label="Observaciones">{(p) => <Textarea {...p} value={done.observations} onChange={(e) => setDone({ ...done, observations: e.target.value })} />}</Field>
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium text-ink-soft">Insumos utilizados</p>
                  {done.supplies.map((s, i) => (
                    <div key={i} className="mb-2 grid grid-cols-[1fr_8rem_auto] gap-2">
                      <ProductPicker ariaLabel="Insumo" value={s.productId} label={s.label} types={['stockable', 'consumable']} onSelect={(p) => setDone({ ...done, supplies: done.supplies.map((x, j) => (j === i ? { ...x, productId: p.id, label: `${p.code} · ${p.name}` } : x)) })} />
                      <Input aria-label="Cantidad" className="num text-right" value={s.qty} onChange={(e) => setDone({ ...done, supplies: done.supplies.map((x, j) => (j === i ? { ...x, qty: e.target.value.replace(',', '.') } : x)) })} />
                      <button type="button" aria-label="Quitar" className="p-2 text-ink-faint hover:text-ink" onClick={() => setDone({ ...done, supplies: done.supplies.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setDone({ ...done, supplies: [...done.supplies, { productId: '', label: '', qty: '' }] })}>Agregar insumo</Button>
                </div>
                <div className="grid grid-cols-[1fr_8rem] gap-2">
                  <Field label="Trabajo adicional a facturar (opcional)">{(p) => <div {...p}><ProductPicker ariaLabel="Servicio adicional" value={done.extraProductId} label={done.extraLabel} types={['service']} onSelect={(x) => setDone({ ...done, extraProductId: x.id, extraLabel: x.name })} /></div>}</Field>
                  <Field label="Valor">{(p) => <Input {...p} className="num text-right" value={done.extraAmount} onChange={(e) => setDone({ ...done, extraAmount: e.target.value.replace(',', '.') })} />}</Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Recibido a conformidad por">{(p) => <Input {...p} value={done.signName} onChange={(e) => setDone({ ...done, signName: e.target.value })} />}</Field>
                  <Field label="Cédula">{(p) => <Input {...p} value={done.signId} onChange={(e) => setDone({ ...done, signId: e.target.value })} />}</Field>
                </div>
                <SignaturePad onChange={(signature) => setDone({ ...done, signature })} />
                <div className="flex gap-2">
                  <Button onClick={complete} disabled={!done.signature || done.signName.length < 3}>Confirmar visita</Button>
                  <Button variant="ghost" onClick={() => setDone(null)}>Cancelar</Button>
                </div>
              </div>
            </Section>
          )}

          {w.status === 'completed' && (
            <Section title="Resultado">
              <dl className="mb-3 grid grid-cols-4 gap-3 text-base">
                <div><dt className="text-sm text-ink-soft">Horas</dt><dd className="num">{fmtQty(w.laborHours)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Costo de insumos</dt><dd className="num">{fmtMoney(w.suppliesCost)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Costo de mano de obra</dt><dd className="num">{fmtMoney(w.laborCost)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Facturado adicional</dt><dd className="num">{fmtMoney(w.billableAmount)}</dd></div>
              </dl>
              {w.observations && <p className="mb-3 whitespace-pre-wrap">{w.observations}</p>}
              {!!w.supplies?.length && <DataTable rows={w.supplies} columns={[
                { key: 'p', header: 'Insumo', cell: (s) => s.productName }, { key: 'q', header: 'Cantidad', cell: (s) => `${fmtQty(s.qty)} ${s.uom}`, align: 'right' },
                { key: 'c', header: 'Costo', cell: (s) => fmtMoney(s.cost), align: 'right' },
              ]} />}
              <div className="mt-3 flex items-end gap-4">
                {w.signature && <img src={w.signature} alt={`Firma de ${w.signedByName}`} className="h-24 w-auto max-w-sm rounded border border-line bg-white object-contain" />}
                <p className="text-sm text-ink-soft">Recibido a conformidad por {w.signedByName}{w.signedById && ` (${w.signedById})`}</p>
              </div>
            </Section>
          )}
          <AttachmentsPanel entity="field_services.work_order" recordId={w.id} editable={can('field_services.work_order.execute') && w.status !== 'cancelled'} />
          {w.status === 'completed' && <EntriesPanel sourceId={w.id} />}
        </div>
      )}
    </Sheet>
  );
}
