'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Truck } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { VoidButton } from '@/components/doc-sheet';
import { DocStatus } from '@/components/doc-status';
import { EdocPanel } from '@/components/edoc-panel';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { today } from '@/lib/inventory';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { formatDate } from '@/lib/utils';

type IdType = 'tax_id' | 'national_id' | 'passport' | 'foreign_id';
interface Line { productId?: string | null; code?: string | null; auxCode?: string | null; description: string; qty: string }
interface Recipient {
  partyId?: string | null; idNumber: string; name: string; address: string; reason: string; route?: string | null; destEstablishment?: string | null;
  support?: { number: string; date: string; authorization?: string | null } | null; lines: Line[];
}
interface WaybillInput {
  branchId: string; issueDate: string; startDate: string; endDate: string; departureAddress: string;
  carrier: { partyId?: string | null; idType: IdType; idNumber: string; name: string; plate: string };
  sourceKind?: 'manual' | 'delivery' | 'invoice'; sourceId?: string | null; notes?: string | null; recipients: Recipient[];
}
interface Row { id: string; number: string | null; status: string; issueDate: string; carrierName: string; plate: string; recipients: string[] }
interface WaybillFull extends Omit<Row, 'recipients'> {
  branchId: string; startDate: string; endDate: string; departureAddress: string; carrierIdType: IdType; carrierIdNumber: string; notes: string | null; voidReason: string | null;
  sourceKind: 'manual' | 'delivery' | 'invoice'; sourceId: string | null;
  recipients: Array<{ partyId: string | null; idNumber: string; name: string; address: string; reason: string; route: string | null; destEstablishment: string | null;
    supportNumber: string | null; supportDate: string | null; supportAuthorization: string | null; lines: Line[] }>;
}

const REASONS = ['Venta', 'Traslado entre establecimientos de la empresa', 'Devolución', 'Consignación', 'Importación', 'Exportación', 'Transformación', 'Otro'];
const ID_TYPES: Array<[IdType, string]> = [['tax_id', 'RUC'], ['national_id', 'Cédula'], ['passport', 'Pasaporte'], ['foreign_id', 'Identificación del exterior']];
const emptyRecipient = (): Recipient => ({ idNumber: '', name: '', address: '', reason: 'Venta', lines: [{ description: '', qty: '1' }] });

function WaybillsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const [sel, setSel] = useState<string | null>(params.get('id'));
  const [creating, setCreating] = useState<{ invoiceId?: string; deliveryId?: string } | null>(
    params.get('invoice') ? { invoiceId: params.get('invoice')! } : params.get('delivery') ? { deliveryId: params.get('delivery')! } : null);
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['waybills', status], queryFn: () => get<Row[]>('/ec/waybills', { status: status || undefined }) });
  const close = () => { setSel(null); setCreating(null); router.replace('/ec/waybills'); };
  return (
    <>
      <PageHeader title="Guías de remisión" description="Documento que acompaña a la mercadería en tránsito: transportista, placa, fechas del traslado y destinatarios con su factura. Se envía al SRI al emitirla."
        actions={can('ec.waybill.write') && <Button onClick={() => setCreating({})}><Plus className="size-4" />Nueva guía</Button>} />
      <div className="mb-3 w-56">
        <Field label="Estado">{(p) => <Select {...p} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todas</option><option value="draft">Borrador</option><option value="posted">Emitida</option><option value="voided">Anulada</option></Select>}</Field>
      </div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={(r) => setSel(r.id)} selectedId={sel}
          empty={<EmptyState title="Sin guías de remisión" action={can('ec.waybill.write') ? <Button onClick={() => setCreating({})}><Truck className="size-4" />Crear la primera</Button> : undefined}>
            También puede generarlas desde una factura o un despacho.</EmptyState>}
          columns={[
            { key: 'n', header: 'Número', cell: (r) => <span className="num font-medium">{r.number ?? 'Borrador'}</span>, className: 'w-44' },
            { key: 'd', header: 'Emisión', cell: (r) => <span className="num">{formatDate(r.issueDate)}</span>, className: 'w-28' },
            { key: 'r', header: 'Destinatarios', cell: (r) => r.recipients.join(', ') },
            { key: 'c', header: 'Transportista', cell: (r) => r.carrierName },
            { key: 'p', header: 'Placa', cell: (r) => <span className="num">{r.plate}</span>, className: 'w-28' },
            { key: 's', header: 'Estado', cell: (r) => <DocStatus status={r.status === 'posted' ? 'issued' : r.status} />, className: 'w-32' },
          ]} />
      )}
      {(sel || creating) && <WaybillSheet id={sel} source={creating} onClose={close} onSaved={(id) => { setCreating(null); setSel(id); }} />}
    </>
  );
}
export default function Page() { return <Suspense><WaybillsPage /></Suspense>; }

function fromApi(w: WaybillFull): WaybillInput {
  return {
    branchId: w.branchId, issueDate: w.issueDate, startDate: w.startDate, endDate: w.endDate, departureAddress: w.departureAddress,
    carrier: { idType: w.carrierIdType, idNumber: w.carrierIdNumber, name: w.carrierName, plate: w.plate }, sourceKind: w.sourceKind, sourceId: w.sourceId, notes: w.notes,
    recipients: w.recipients.map((r) => ({
      partyId: r.partyId, idNumber: r.idNumber, name: r.name, address: r.address, reason: r.reason, route: r.route, destEstablishment: r.destEstablishment,
      support: r.supportNumber && r.supportDate ? { number: r.supportNumber, date: r.supportDate, authorization: r.supportAuthorization } : null,
      lines: r.lines.map((l) => ({ productId: l.productId, code: l.code, auxCode: l.auxCode, description: l.description, qty: String(Number(l.qty)) })),
    })),
  };
}

function WaybillSheet({ id, source, onClose, onSaved }: { id: string | null; source: { invoiceId?: string; deliveryId?: string } | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const existing = useQuery({ queryKey: ['waybill', id], queryFn: () => get<WaybillFull>(`/ec/waybills/${id}`), enabled: Boolean(id) });
  const prefill = useQuery({
    queryKey: ['waybill-prefill', source], enabled: Boolean(!id && (source?.invoiceId || source?.deliveryId)),
    queryFn: () => get<WaybillInput>('/ec/waybills/prefill', { invoiceId: source?.invoiceId, deliveryId: source?.deliveryId }),
  });
  const [w, setW] = useState<WaybillInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (w) return;
    if (existing.data) setW(fromApi(existing.data));
    else if (prefill.data) setW(prefill.data);
    else if (!id && !source?.invoiceId && !source?.deliveryId && branches.data?.length) {
      const t = today();
      setW({ branchId: branches.data[0]!.id, issueDate: t, startDate: t, endDate: t, departureAddress: '', carrier: { idType: 'national_id', idNumber: '', name: '', plate: '' }, recipients: [emptyRecipient()] });
    }
  }, [w, existing.data, prefill.data, branches.data, id, source]);
  const d = existing.data;
  const draft = !d || d.status === 'draft';
  const setR = (i: number, patch: Partial<Recipient>) => setW((x) => x && { ...x, recipients: x.recipients.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const run = async (fn: () => Promise<void>) => {
    setError(null); setBusy(true);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['waybills'] }); } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); } finally { setBusy(false); }
  };
  const save = (issue: boolean) => run(async () => {
    const saved = id ? await put<{ id: string }>(`/ec/waybills/${id}`, w) : await post<{ id: string }>('/ec/waybills', w);
    if (issue) {
      const i = await post<{ number: string }>(`/ec/waybills/${saved.id}/issue`);
      toast(`Guía ${i.number} emitida: se envía al SRI en segundo plano`);
    } else toast('Borrador guardado');
    await qc.invalidateQueries({ queryKey: ['waybill', saved.id] });
    if (!id) onSaved(saved.id); else await existing.refetch();
  });
  const title = d ? `Guía de remisión ${d.number ?? '(borrador)'}` : 'Nueva guía de remisión';
  if (prefill.isError) return <Sheet open onClose={onClose} title={title}><Alert>{errorText(prefill.error as ApiError)}</Alert></Sheet>;
  if (!w) return <Sheet open onClose={onClose} title={title}><Spinner /></Sheet>;
  const valid = w.departureAddress.trim().length >= 3 && w.carrier.idNumber.trim() && w.carrier.name.trim() && w.carrier.plate.trim().length >= 3
    && w.recipients.every((r) => r.idNumber.trim() && r.name.trim() && r.address.trim() && r.reason.trim() && r.lines.every((l) => l.description.trim() && Number(l.qty) > 0));
  const footer = draft
    ? <>{can('ec.waybill.write') && <Button variant="secondary" disabled={busy || !valid} onClick={() => save(false)}>Guardar borrador</Button>}
      {can('ec.waybill.write') && <Button disabled={busy || !valid} onClick={() => save(true)}>Emitir guía</Button>}</>
    : d?.status === 'posted' && can('ec.waybill.write')
      ? <VoidButton onVoid={(reason) => run(async () => { await post(`/ec/waybills/${id}/void`, { reason }); toast('Guía anulada en el ERP'); await existing.refetch(); })} />
      : undefined;
  return (
    <Sheet open onClose={onClose} wide title={title} description={d?.voidReason ? `Anulada: ${d.voidReason}` : 'Datos del traslado según la ficha técnica del SRI (guía de remisión 1.1.0)'} footer={footer}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {d && d.status !== 'draft' && <EdocPanel sourceId={d.id} />}
      <fieldset disabled={!draft} className="flex flex-col gap-5">
        <Section title="Traslado">
          <div className="grid grid-cols-4 gap-3">
            <Field label="Sucursal (serie)">{(p) => <Select {...p} value={w.branchId} onChange={(e) => setW({ ...w, branchId: e.target.value })}>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Select>}</Field>
            <Field label="Emisión">{(p) => <Input {...p} type="date" value={w.issueDate} onChange={(e) => setW({ ...w, issueDate: e.target.value })} />}</Field>
            <Field label="Inicio del transporte">{(p) => <Input {...p} type="date" value={w.startDate} onChange={(e) => setW({ ...w, startDate: e.target.value })} />}</Field>
            <Field label="Fin del transporte">{(p) => <Input {...p} type="date" value={w.endDate} onChange={(e) => setW({ ...w, endDate: e.target.value })} />}</Field>
            <Field label="Punto de partida" className="col-span-4">{(p) => <Input {...p} placeholder="Dirección de la bodega de salida" value={w.departureAddress} onChange={(e) => setW({ ...w, departureAddress: e.target.value })} />}</Field>
          </div>
        </Section>
        <Section title="Transportista">
          <div className="grid grid-cols-4 gap-3">
            <Field label="Tipo de identificación">{(p) => <Select {...p} value={w.carrier.idType} onChange={(e) => setW({ ...w, carrier: { ...w.carrier, idType: e.target.value as IdType } })}>{ID_TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
            <Field label="Identificación">{(p) => <Input {...p} className="num" value={w.carrier.idNumber} onChange={(e) => setW({ ...w, carrier: { ...w.carrier, idNumber: e.target.value.trim() } })} />}</Field>
            <Field label="Nombre o razón social">{(p) => <Input {...p} value={w.carrier.name} onChange={(e) => setW({ ...w, carrier: { ...w.carrier, name: e.target.value } })} />}</Field>
            <Field label="Placa">{(p) => <Input {...p} className="num uppercase" placeholder="GBC-1234" value={w.carrier.plate} onChange={(e) => setW({ ...w, carrier: { ...w.carrier, plate: e.target.value.toUpperCase() } })} />}</Field>
          </div>
        </Section>
        {w.recipients.map((r, i) => (
          <Section key={i} title={`Destinatario ${w.recipients.length > 1 ? i + 1 : ''}`.trim()}
            actions={draft && w.recipients.length > 1 ? <Button size="sm" variant="ghost" onClick={() => setW({ ...w, recipients: w.recipients.filter((_, j) => j !== i) })}><Trash2 className="size-4" />Quitar</Button> : undefined}>
            <div className="grid grid-cols-4 gap-3">
              <Field label="Identificación">{(p) => <Input {...p} className="num" value={r.idNumber} onChange={(e) => setR(i, { idNumber: e.target.value.trim() })} />}</Field>
              <Field label="Nombre o razón social" className="col-span-3">{(p) => <Input {...p} value={r.name} onChange={(e) => setR(i, { name: e.target.value })} />}</Field>
              <Field label="Dirección de destino" className="col-span-2">{(p) => <Input {...p} value={r.address} onChange={(e) => setR(i, { address: e.target.value })} />}</Field>
              <Field label="Motivo del traslado">{(p) => <Select {...p} value={REASONS.includes(r.reason) ? r.reason : 'Otro'} onChange={(e) => setR(i, { reason: e.target.value })}>{REASONS.map((x) => <option key={x}>{x}</option>)}</Select>}</Field>
              <Field label="Ruta" hint="Opcional">{(p) => <Input {...p} placeholder="Guayaquil - Quito" value={r.route ?? ''} onChange={(e) => setR(i, { route: e.target.value || null })} />}</Field>
              <Field label="Factura de sustento" hint="001-001-000000123">{(p) => <Input {...p} className="num" value={r.support?.number ?? ''}
                onChange={(e) => setR(i, { support: e.target.value ? { number: e.target.value.trim(), date: r.support?.date ?? w.issueDate, authorization: r.support?.authorization ?? null } : null })} />}</Field>
              <Field label="Fecha de la factura">{(p) => <Input {...p} type="date" disabled={!r.support} value={r.support?.date ?? ''} onChange={(e) => r.support && setR(i, { support: { ...r.support, date: e.target.value } })} />}</Field>
              <Field label="Autorización de la factura" className="col-span-2">{(p) => <Input {...p} className="num" disabled={!r.support} value={r.support?.authorization ?? ''}
                onChange={(e) => r.support && setR(i, { support: { ...r.support, authorization: e.target.value.trim() || null } })} />}</Field>
            </div>
            <div className="mt-3">
              <DataTable rows={r.lines.map((l, j) => ({ ...l, id: String(j) }))} columns={[
                { key: 'c', header: 'Código', className: 'w-36', cell: (l) => <Input aria-label="Código" className="num h-8" value={l.code ?? ''} onChange={(e) => setR(i, { lines: r.lines.map((x, k) => (String(k) === l.id ? { ...x, code: e.target.value || null } : x)) })} /> },
                { key: 'd', header: 'Descripción', cell: (l) => <Input aria-label="Descripción" className="h-8" value={l.description} onChange={(e) => setR(i, { lines: r.lines.map((x, k) => (String(k) === l.id ? { ...x, description: e.target.value } : x)) })} /> },
                { key: 'q', header: 'Cantidad', align: 'right', className: 'w-32', cell: (l) => draft
                  ? <Input aria-label="Cantidad" className="num h-8 text-right" value={l.qty} onChange={(e) => setR(i, { lines: r.lines.map((x, k) => (String(k) === l.id ? { ...x, qty: e.target.value.replace(',', '.') } : x)) })} />
                  : fmtQty(l.qty) },
                { key: 'x', header: '', className: 'w-12', cell: (l) => draft && r.lines.length > 1
                  ? <Button size="sm" variant="ghost" aria-label="Quitar línea" onClick={() => setR(i, { lines: r.lines.filter((_, k) => String(k) !== l.id) })}><Trash2 className="size-4" /></Button> : null },
              ]} />
              {draft && <Button className="mt-2" size="sm" variant="ghost" onClick={() => setR(i, { lines: [...r.lines, { description: '', qty: '1' }] })}><Plus className="size-4" />Agregar mercadería</Button>}
            </div>
          </Section>
        ))}
        {draft && <Button variant="secondary" className="self-start" onClick={() => setW({ ...w, recipients: [...w.recipients, emptyRecipient()] })}><Plus className="size-4" />Agregar destinatario</Button>}
        <Field label="Observaciones" hint="Aparecen en la información adicional del comprobante">{(p) => <Input {...p} value={w.notes ?? ''} onChange={(e) => setW({ ...w, notes: e.target.value || null })} />}</Field>
      </fieldset>
    </Sheet>
  );
}
