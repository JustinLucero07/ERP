'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { InstallmentsTable } from '@/components/installments-table';
import { ProductPicker } from '@/components/product-picker';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast';
import { useBankAccounts } from '@/lib/accounting';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { today } from '@/lib/inventory';
import { CONTRACT_STATUS, type Installment, KIND, useProperties } from '@/lib/real-estate';
import { useCustomers } from '@/lib/sales';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { fmtDate, PAY_METHODS } from '@/lib/verticals';

type Form = Record<string, string>;
function useProductLabel(id: string) {
  return useQuery({ queryKey: ['product', id], enabled: !!id, staleTime: 300_000, queryFn: () => get<{ code: string; name: string }>(`/inventory/products/${id}`) });
}
function ServicePick({ label, value, onChange }: { label: string; value: string; onChange(id: string): void }) {
  const p = useProductLabel(value);
  const [txt, setTxt] = useState('');
  return <Field label={label}>{(x) => <div {...x}><ProductPicker ariaLabel={label} types={['service']} value={value} label={txt || (p.data ? `${p.data.code} · ${p.data.name}` : '')}
    onSelect={(prod) => { setTxt(`${prod.code} · ${prod.name}`); onChange(prod.id); }} /></div>}</Field>;
}

function useRun(keys: unknown[][]) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    try { const r = await fn(); for (const k of keys) await qc.invalidateQueries({ queryKey: k }); toast(ok); return r; } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); return null; }
  };
  return { error, run };
}

/** Payment of a tenant / buyer applied to the oldest open installments. */
export function CollectBox({ kind, contractId, onDone }: { kind: 'lease' | 'sale'; contractId: string; onDone(): void }) {
  const banks = useBankAccounts();
  const [f, setF] = useState({ docDate: today(), method: 'transfer', amount: '', bankAccountId: '', reference: '' });
  const { error, run } = useRun([['re-lease'], ['re-sale'], ['re-arrears']]);
  return (
    <Section title="Registrar cobro">
      {error && <div className="mb-2"><Alert>{error}</Alert></div>}
      <div className="grid grid-cols-5 gap-2">
        <Field label="Fecha">{(p) => <Input {...p} type="date" value={f.docDate} onChange={(e) => setF({ ...f, docDate: e.target.value })} />}</Field>
        <Field label="Monto">{(p) => <Input {...p} className="num" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(',', '.') })} />}</Field>
        <Field label="Forma">{(p) => <Select {...p} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['transfer', 'cash', 'check', 'card'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}</Field>
        <Field label="Caja / banco">{(p) => <Select {...p} value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })}><option value="">Según forma de pago</option>{banks.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <Field label="Referencia">{(p) => <Input {...p} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
      </div>
      <p className="mt-1 text-sm text-ink-soft">Se aplica a las cuotas facturadas más antiguas; el excedente queda como saldo a favor del cliente.</p>
      <Button className="mt-2" disabled={!(Number(f.amount) > 0)} onClick={async () => {
        if (await run(() => post('/real-estate/collections', { contractKind: kind, contractId, ...f, bankAccountId: f.bankAccountId || null, reference: f.reference || null }), 'Cobro registrado')) onDone();
      }}>Registrar cobro</Button>
    </Section>
  );
}

interface LeaseDetail { id: string; number: string; status: string; propertyId: string; propertyCode: string; propertyName: string; tenantId: string; tenantName: string; startDate: string; endDate: string;
  rent: string; billingProductId: string; paymentTermsDays: number; depositAmount: string; depositCollectionId: string | null; depositCollectedAt: string | null; increasePct: string;
  increaseEveryMonths: number; lateFeePct: string; lateGraceDays: number; lateFeeProductId: string | null; notes: string | null; terminatedAt: string | null; terminationReason: string | null;
  installments: Installment[] }

export function LeaseSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const props = useProperties();
  const customers = useCustomers();
  const banks = useBankAccounts();
  const q = useQuery({ queryKey: ['re-lease', id], enabled: !!id, queryFn: () => get<LeaseDetail>(`/real-estate/leases/${id}`) });
  const l = q.data;
  const [f, setF] = useState<Form | null>(null);
  const [mode, setMode] = useState<'deposit' | 'terminate' | 'collect' | 'renew' | null>(null);
  const [renew, setRenew] = useState({ months: '', increasePct: '0' });
  const [dep, setDep] = useState({ date: today(), method: 'transfer', bankAccountId: '' });
  const [term, setTerm] = useState({ date: today(), reason: '' });
  const { error, run } = useRun([['re-leases'], ['re-lease', id], ['re-properties']]);
  if (!f && (!id || l)) setF({ propertyId: l?.propertyId ?? '', tenantId: l?.tenantId ?? '', startDate: l?.startDate ?? today(), endDate: l?.endDate ?? '', rent: l ? String(Number(l.rent)) : '',
    billingProductId: l?.billingProductId ?? '', paymentTermsDays: String(l?.paymentTermsDays ?? 5), depositAmount: l ? String(Number(l.depositAmount)) : '0', increasePct: l ? String(Number(l.increasePct)) : '0',
    increaseEveryMonths: String(l?.increaseEveryMonths ?? 12), lateFeePct: l ? String(Number(l.lateFeePct)) : '0', lateGraceDays: String(l?.lateGraceDays ?? 5), lateFeeProductId: l?.lateFeeProductId ?? '', notes: l?.notes ?? '' });
  const set = (k: string, v: string) => setF({ ...f!, [k]: v });
  const editable = can('real_estate.contract.write') && (!l || l.status === 'draft');
  const save = async () => {
    const body = { ...f!, paymentTermsDays: Number(f!.paymentTermsDays), increaseEveryMonths: Number(f!.increaseEveryMonths), lateGraceDays: Number(f!.lateGraceDays), lateFeeProductId: f!.lateFeeProductId || null, notes: f!.notes || null };
    const r = await run(() => (id ? put<LeaseDetail>(`/real-estate/leases/${id}`, body) : post<LeaseDetail>('/real-estate/leases', body)), 'Contrato guardado') as LeaseDetail | null;
    if (r) { setF(null); if (!id) onSaved(r.id); }
  };
  const property = props.data?.find((p) => p.id === f?.propertyId);
  return (
    <Sheet open onClose={onClose} wide title={l ? `Arriendo ${l.number}` : 'Nuevo contrato de arriendo'} description={l ? `${l.tenantName} · ${l.propertyCode} ${l.propertyName}` : undefined}
      footer={<>
        {l?.status === 'draft' && can('real_estate.contract.write') && <Button variant="secondary" className="mr-auto" onClick={() => { if (confirm('Al activar se fija el cronograma de cánones y la propiedad queda arrendada. ¿Activar?')) void run(() => post(`/real-estate/leases/${l.id}/activate`), 'Contrato activado'); }}>Activar</Button>}
        {l?.status === 'active' && can('real_estate.contract.write') && <Button variant="danger" className="mr-auto" onClick={() => setMode('terminate')}>Terminar contrato</Button>}
        {(l?.status === 'active' || l?.status === 'ended') && can('real_estate.contract.write') && <Button variant="secondary" onClick={() => setMode('renew')}>Renovar</Button>}
        {editable && <Button onClick={save}>Guardar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          {l && <div className="flex gap-2"><Badge tone={CONTRACT_STATUS[l.status]?.tone}>{CONTRACT_STATUS[l.status]?.label}</Badge>
            {Number(l.depositAmount) > 0 && <Badge tone={l.depositCollectionId ? 'ok' : 'warn'}>{l.depositCollectionId ? `Garantía cobrada ${fmtDate(l.depositCollectedAt)}` : 'Garantía pendiente'}</Badge>}</div>}
          {l?.terminationReason && <Alert tone="warn">Terminado el {fmtDate(l.terminatedAt)}: {l.terminationReason}</Alert>}
          <fieldset disabled={!editable} className="grid grid-cols-4 gap-3">
            <Field label="Propiedad" className="col-span-2">{(p) => <Select {...p} value={f.propertyId} onChange={(e) => { const pr = props.data?.find((x) => x.id === e.target.value); setF({ ...f, propertyId: e.target.value, rent: f.rent || (pr?.rentPrice ? String(Number(pr.rentPrice)) : '') }); }}>
              <option value="">Seleccione…</option>{props.data?.filter((x) => !['building', 'project'].includes(x.kind) && (['available', 'reserved'].includes(x.status) || x.id === f.propertyId)).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name} ({KIND[x.kind]})</option>)}</Select>}</Field>
            <Field label="Inquilino" className="col-span-2">{(p) => <Select {...p} value={f.tenantId} onChange={(e) => set('tenantId', e.target.value)}><option value="">Seleccione…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>}</Field>
            <Field label="Inicio">{(p) => <Input {...p} type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} />}</Field>
            <Field label="Fin">{(p) => <Input {...p} type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />}</Field>
            <Field label="Canon mensual" hint={property?.rentPrice ? `Referencia ${fmtMoney(property.rentPrice)}` : undefined}>{(p) => <Input {...p} className="num" value={f.rent} onChange={(e) => set('rent', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Días para pagar">{(p) => <Input {...p} className="num" value={f.paymentTermsDays} onChange={(e) => set('paymentTermsDays', e.target.value.replace(/\D/g, ''))} />}</Field>
            <div className="col-span-2"><ServicePick label="Servicio que se factura (define el IVA)" value={f.billingProductId} onChange={(v) => set('billingProductId', v)} /></div>
            <Field label="Garantía">{(p) => <Input {...p} className="num" value={f.depositAmount} onChange={(e) => set('depositAmount', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Incremento anual %">{(p) => <Input {...p} className="num" value={f.increasePct} onChange={(e) => set('increasePct', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Recargo por mora %">{(p) => <Input {...p} className="num" value={f.lateFeePct} onChange={(e) => set('lateFeePct', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Días de gracia">{(p) => <Input {...p} className="num" value={f.lateGraceDays} onChange={(e) => set('lateGraceDays', e.target.value.replace(/\D/g, ''))} />}</Field>
            <div className="col-span-2"><ServicePick label="Servicio de la mora" value={f.lateFeeProductId} onChange={(v) => set('lateFeeProductId', v)} /></div>
            <Field label="Notas" className="col-span-4">{(p) => <Textarea {...p} value={f.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
          </fieldset>
          {l && l.status !== 'draft' && (
            <div className="flex gap-2">
              {Number(l.depositAmount) > 0 && !l.depositCollectionId && can('real_estate.collection.write') && <Button variant="secondary" onClick={() => setMode('deposit')}>Cobrar garantía</Button>}
              {can('real_estate.collection.write') && <Button variant="secondary" onClick={() => setMode('collect')}>Registrar cobro</Button>}
            </div>
          )}
          {mode === 'deposit' && l && (
            <Section title={`Cobro de la garantía (${fmtMoney(l.depositAmount)})`}>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Fecha">{(p) => <Input {...p} type="date" value={dep.date} onChange={(e) => setDep({ ...dep, date: e.target.value })} />}</Field>
                <Field label="Forma">{(p) => <Select {...p} value={dep.method} onChange={(e) => setDep({ ...dep, method: e.target.value })}>{['transfer', 'cash', 'check'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}</Field>
                <Field label="Caja / banco">{(p) => <Select {...p} value={dep.bankAccountId} onChange={(e) => setDep({ ...dep, bankAccountId: e.target.value })}><option value="">Según forma de pago</option>{banks.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
              </div>
              <p className="mt-1 text-sm text-ink-soft">La garantía no se factura: queda como saldo a favor del inquilino hasta aplicarla o devolverla.</p>
              <Button className="mt-2" onClick={async () => { if (await run(() => post(`/real-estate/leases/${l.id}/deposit`, { ...dep, bankAccountId: dep.bankAccountId || null }), 'Garantía cobrada')) setMode(null); }}>Registrar</Button>
            </Section>
          )}
          {mode === 'terminate' && l && (
            <Section title="Terminar el contrato">
              <div className="grid grid-cols-[12rem_1fr] gap-2">
                <Field label="Fecha">{(p) => <Input {...p} type="date" value={term.date} onChange={(e) => setTerm({ ...term, date: e.target.value })} />}</Field>
                <Field label="Motivo">{(p) => <Input {...p} value={term.reason} onChange={(e) => setTerm({ ...term, reason: e.target.value })} />}</Field>
              </div>
              <p className="mt-1 text-sm text-ink-soft">Las cuotas que vencen después de esa fecha y no se facturaron se cancelan; la propiedad vuelve a estar disponible.</p>
              <Button variant="danger" className="mt-2" disabled={term.reason.length < 3} onClick={async () => { if (await run(() => post(`/real-estate/leases/${l.id}/terminate`, term), 'Contrato terminado')) setMode(null); }}>Terminar</Button>
            </Section>
          )}
          {mode === 'renew' && l && (
            <Section title="Renovar el contrato">
              <p className="mb-2 text-sm text-ink-soft">Se crea y activa un contrato nuevo con el mismo inquilino y condiciones, desde el {fmtDate(l.endDate)} + 1 día. La garantía cobrada pasa al nuevo contrato.</p>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Duración (meses)" hint="Vacío = la misma del contrato actual">{(p) => <Input {...p} className="num" value={renew.months} onChange={(e) => setRenew({ ...renew, months: e.target.value.replace(/\D/g, '') })} />}</Field>
                <Field label="Incremento del canon (%)" hint="Sobre el último canon">{(p) => <Input {...p} className="num" value={renew.increasePct} onChange={(e) => setRenew({ ...renew, increasePct: e.target.value.replace(',', '.') })} />}</Field>
              </div>
              <Button className="mt-2" onClick={async () => {
                const r = await run(() => post<LeaseDetail>(`/real-estate/leases/${l.id}/renew`, { months: renew.months ? Number(renew.months) : null, increasePct: renew.increasePct || '0' }), 'Contrato renovado') as LeaseDetail | null;
                if (r) { setMode(null); onSaved(r.id); }
              }}>Renovar y activar</Button>
            </Section>
          )}
          {mode === 'collect' && l && <CollectBox kind="lease" contractId={l.id} onDone={() => setMode(null)} />}
          {l && <Section title={l.status === 'draft' ? 'Cronograma proyectado' : 'Cuotas'}><InstallmentsTable kind="lease" rows={l.installments} /></Section>}
          {l && <Link className="text-sm text-primary hover:underline" href={`/real-estate/properties?id=${l.propertyId}`}>Ver la propiedad</Link>}
        </div>
      )}
    </Sheet>
  );
}

interface SaleDetail { id: string; number: string; status: string; propertyId: string; propertyCode: string; propertyName: string; buyerId: string; buyerName: string; contractDate: string; price: string;
  downPayment: string; installments: number; annualRate: string; firstDueDate: string | null; everyMonths: number; billingProductId: string; interestProductId: string | null; paymentTermsDays: number;
  lateFeePct: string; lateGraceDays: number; lateFeeProductId: string | null; notes: string | null; cancelReason: string | null; installmentsList: Installment[]; totalInterest: string; totalToPay: string }

export function SaleSheet({ id, onClose, onSaved }: { id: string | null; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const props = useProperties();
  const customers = useQuery({ queryKey: ['parties-all'], queryFn: async () => (await get<{ items: Array<{ id: string; legalName: string }> }>('/parties', { limit: 200 })).items });
  const q = useQuery({ queryKey: ['re-sale', id], enabled: !!id, queryFn: () => get<SaleDetail>(`/real-estate/sales/${id}`) });
  const s = q.data;
  const [f, setF] = useState<Form | null>(null);
  const [collect, setCollect] = useState(false);
  const { error, run } = useRun([['re-sales'], ['re-sale', id], ['re-properties']]);
  if (!f && (!id || s)) setF({ propertyId: s?.propertyId ?? '', buyerId: s?.buyerId ?? '', contractDate: s?.contractDate ?? today(), price: s ? String(Number(s.price)) : '', downPayment: s ? String(Number(s.downPayment)) : '0',
    installments: String(s?.installments ?? 12), annualRate: s ? String(Number(s.annualRate)) : '0', firstDueDate: s?.firstDueDate ?? '', everyMonths: String(s?.everyMonths ?? 1),
    billingProductId: s?.billingProductId ?? '', interestProductId: s?.interestProductId ?? '', lateFeePct: s ? String(Number(s.lateFeePct)) : '0', lateGraceDays: String(s?.lateGraceDays ?? 5),
    lateFeeProductId: s?.lateFeeProductId ?? '', notes: s?.notes ?? '' });
  const set = (k: string, v: string) => setF({ ...f!, [k]: v });
  const editable = can('real_estate.contract.write') && (!s || s.status === 'draft');
  const save = async () => {
    const body = { ...f!, installments: Number(f!.installments), everyMonths: Number(f!.everyMonths), lateGraceDays: Number(f!.lateGraceDays), firstDueDate: f!.firstDueDate || null,
      interestProductId: f!.interestProductId || null, lateFeeProductId: f!.lateFeeProductId || null, notes: f!.notes || null };
    const r = await run(() => (id ? put<SaleDetail>(`/real-estate/sales/${id}`, body) : post<SaleDetail>('/real-estate/sales', body)), 'Contrato guardado') as SaleDetail | null;
    if (r) { setF(null); if (!id) onSaved(r.id); }
  };
  return (
    <Sheet open onClose={onClose} wide title={s ? `Venta ${s.number}` : 'Nuevo contrato de venta'} description={s ? `${s.buyerName} · ${s.propertyCode} ${s.propertyName}` : undefined}
      footer={<>
        {s?.status === 'draft' && can('real_estate.contract.write') && <Button variant="secondary" className="mr-auto" onClick={() => { if (confirm('Al activar se fija la tabla de amortización y la propiedad queda vendida. ¿Activar?')) void run(() => post(`/real-estate/sales/${s.id}/activate`), 'Contrato activado'); }}>Activar</Button>}
        {s && ['draft', 'active'].includes(s.status) && can('real_estate.contract.write') && <Button variant="danger" className={s.status === 'active' ? 'mr-auto' : ''} onClick={() => { const reason = prompt('Motivo de la anulación'); if (reason) void run(() => post(`/real-estate/sales/${s.id}/cancel`, { reason }), 'Contrato anulado'); }}>Anular</Button>}
        {editable && <Button onClick={save}>Guardar</Button>}
      </>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          {s && <div className="flex gap-2"><Badge tone={CONTRACT_STATUS[s.status]?.tone}>{CONTRACT_STATUS[s.status]?.label}</Badge></div>}
          {s?.cancelReason && <Alert tone="warn">Anulado: {s.cancelReason}</Alert>}
          <fieldset disabled={!editable} className="grid grid-cols-4 gap-3">
            <Field label="Propiedad" className="col-span-2">{(p) => <Select {...p} value={f.propertyId} onChange={(e) => { const pr = props.data?.find((x) => x.id === e.target.value); setF({ ...f, propertyId: e.target.value, price: f.price || (pr?.listPrice ? String(Number(pr.listPrice)) : '') }); }}>
              <option value="">Seleccione…</option>{props.data?.filter((x) => !['building', 'project'].includes(x.kind) && (['available', 'reserved'].includes(x.status) || x.id === f.propertyId)).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select>}</Field>
            <Field label="Comprador" className="col-span-2">{(p) => <Select {...p} value={f.buyerId} onChange={(e) => set('buyerId', e.target.value)}><option value="">Seleccione…</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select>}</Field>
            <Field label="Fecha del contrato">{(p) => <Input {...p} type="date" value={f.contractDate} onChange={(e) => set('contractDate', e.target.value)} />}</Field>
            <Field label="Precio">{(p) => <Input {...p} className="num" value={f.price} onChange={(e) => set('price', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Entrada">{(p) => <Input {...p} className="num" value={f.downPayment} onChange={(e) => set('downPayment', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Cuotas">{(p) => <Input {...p} className="num" value={f.installments} onChange={(e) => set('installments', e.target.value.replace(/\D/g, ''))} />}</Field>
            <Field label="Tasa anual %" hint="0 = cuotas iguales sin interés">{(p) => <Input {...p} className="num" value={f.annualRate} onChange={(e) => set('annualRate', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Primera cuota">{(p) => <Input {...p} type="date" value={f.firstDueDate} onChange={(e) => set('firstDueDate', e.target.value)} />}</Field>
            <Field label="Cada (meses)">{(p) => <Input {...p} className="num" value={f.everyMonths} onChange={(e) => set('everyMonths', e.target.value.replace(/\D/g, ''))} />}</Field>
            <Field label="Mora % / gracia">{(p) => <div className="flex gap-1"><Input {...p} className="num" value={f.lateFeePct} onChange={(e) => set('lateFeePct', e.target.value.replace(',', '.'))} /><Input aria-label="Días de gracia" className="num w-16" value={f.lateGraceDays} onChange={(e) => set('lateGraceDays', e.target.value.replace(/\D/g, ''))} /></div>}</Field>
            <div className="col-span-2"><ServicePick label="Servicio del capital" value={f.billingProductId} onChange={(v) => set('billingProductId', v)} /></div>
            <div className="col-span-2"><ServicePick label="Servicio de los intereses" value={f.interestProductId} onChange={(v) => set('interestProductId', v)} /></div>
            <div className="col-span-2"><ServicePick label="Servicio de la mora" value={f.lateFeeProductId} onChange={(v) => set('lateFeeProductId', v)} /></div>
          </fieldset>
          {s && (
            <>
              <dl className="grid grid-cols-3 gap-3 text-base">
                <div><dt className="text-sm text-ink-soft">Financiado</dt><dd className="num">{fmtMoney(Number(s.price) - Number(s.downPayment))}</dd></div>
                <div><dt className="text-sm text-ink-soft">Intereses totales</dt><dd className="num">{fmtMoney(s.totalInterest)}</dd></div>
                <div><dt className="text-sm text-ink-soft">Total a pagar</dt><dd className="num font-medium">{fmtMoney(s.totalToPay)}</dd></div>
              </dl>
              {s.status === 'active' && can('real_estate.collection.write') && (collect ? <CollectBox kind="sale" contractId={s.id} onDone={() => setCollect(false)} /> : <Button variant="secondary" className="self-start" onClick={() => setCollect(true)}>Registrar cobro</Button>)}
              <Section title={s.status === 'draft' ? 'Tabla de amortización proyectada' : 'Tabla de amortización'}><InstallmentsTable kind="sale" rows={s.installmentsList} /></Section>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
