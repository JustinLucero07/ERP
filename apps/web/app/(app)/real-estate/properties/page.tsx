'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { CONTRACT_STATUS, KIND, MNT_STATUS, type Property, PROPERTY_STATUS, useProperties } from '@/lib/real-estate';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';

function PropertiesPage() {
  const { can } = useSession();
  const params = useSearchParams();
  const q = useProperties();
  const occ = useQuery({ queryKey: ['re-occupancy'], enabled: can('real_estate.report.read'), queryFn: () => get<{ units: number; available: number; rented: number; sold: number; occupancyPct: number | null; monthlyRentRoll: string }>('/real-estate/reports/occupancy') });
  const [status, setStatus] = useState('');
  const [sel, setSel] = useState<string | 'new' | null>(params.get('id'));
  const rows = (q.data ?? []).filter((p) => !status || p.status === status);
  return (
    <>
      <PageHeader title="Propiedades" description="Edificios y proyectos con sus unidades, estado comercial y contrato vigente."
        actions={can('real_estate.property.write') && <Button onClick={() => setSel('new')}><Plus className="size-4" />Nueva propiedad</Button>} />
      {occ.data && (
        <div className="mb-4 grid grid-cols-5 gap-3">
          {[['Unidades', occ.data.units], ['Disponibles', occ.data.available], ['Arrendadas', occ.data.rented], ['Ocupación', occ.data.occupancyPct === null ? '—' : `${occ.data.occupancyPct} %`],
            ['Renta mensual', fmtMoney(occ.data.monthlyRentRoll)]].map(([l, v]) => (
            <div key={String(l)} className="rounded-lg border border-line bg-surface p-3"><p className="text-sm text-ink-soft">{l}</p><p className="num text-xl font-semibold">{v}</p></div>
          ))}
        </div>
      )}
      <div className="mb-3 w-56"><Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos los estados</option>{Object.entries(PROPERTY_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={rows} onRowClick={(p) => setSel(p.id)} selectedId={sel} empty={<EmptyState title="Sin propiedades" />} columns={[
          { key: 'c', header: 'Código', cell: (p) => <span className="num font-medium">{p.code}</span>, className: 'w-28' },
          { key: 'n', header: 'Propiedad', cell: (p) => <>{p.name}{p.parentName && <span className="text-sm text-ink-soft"> · {p.parentName}</span>}</> },
          { key: 'k', header: 'Tipo', cell: (p) => KIND[p.kind] }, { key: 'a', header: 'Área', cell: (p) => (p.area ? `${fmtQty(p.area)} m²` : '—'), align: 'right' },
          { key: 'l', header: 'Inquilino', cell: (p) => (p.activeLease ? <>{p.activeLease.tenantName} <span className="text-sm text-ink-soft">· {fmtMoney(p.activeLease.rent)}</span></> : '—') },
          { key: 's', header: 'Estado', cell: (p) => <Badge tone={PROPERTY_STATUS[p.status]?.tone}>{PROPERTY_STATUS[p.status]?.label}</Badge> },
        ]} />
      )}
      {sel && <PropertySheet id={sel === 'new' ? null : sel} all={q.data ?? []} onClose={() => setSel(null)} onSaved={setSel} />}
    </>
  );
}
export default function Page() { return <Suspense><PropertiesPage /></Suspense>; }

type Detail = Property & { leases: Array<{ id: string; number: string; tenantName: string; status: string; startDate: string; endDate: string; rent: string }>;
  sales: Array<{ id: string; number: string; buyerName: string; status: string; price: string }>; maintenance: Array<{ id: string; number: string; title: string; status: string }> };

function PropertySheet({ id, all, onClose, onSaved }: { id: string | null; all: Property[]; onClose(): void; onSaved(id: string): void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['re-property', id], enabled: !!id, queryFn: () => get<Detail>(`/real-estate/properties/${id}`) });
  const p = q.data;
  const [f, setF] = useState<Record<string, string | boolean> | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!f && (!id || p)) setF({ code: p?.code ?? '', name: p?.name ?? '', kind: p?.kind ?? 'apartment', parentId: p?.parentId ?? '', address: p?.address ?? '', area: p?.area ? String(Number(p.area)) : '',
    bedrooms: p?.bedrooms != null ? String(p.bedrooms) : '', bathrooms: p?.bathrooms ? String(Number(p.bathrooms)) : '', parkingSpots: p?.parkingSpots != null ? String(p.parkingSpots) : '',
    cadastralCode: p?.cadastralCode ?? '', listPrice: p?.listPrice ? String(Number(p.listPrice)) : '', rentPrice: p?.rentPrice ? String(Number(p.rentPrice)) : '', notes: p?.notes ?? '', inactive: p?.status === 'inactive' });
  const s = (k: string) => String(f?.[k] ?? '');
  const set = (k: string, v: string | boolean) => setF({ ...f!, [k]: v });
  const save = async () => {
    setError(null);
    const n = (k: string) => (s(k) === '' ? null : s(k));
    const body = { code: s('code'), name: s('name'), kind: s('kind'), parentId: n('parentId'), address: n('address'), area: n('area'), bedrooms: n('bedrooms') === null ? null : Number(s('bedrooms')),
      bathrooms: n('bathrooms'), parkingSpots: n('parkingSpots') === null ? null : Number(s('parkingSpots')), cadastralCode: n('cadastralCode'), listPrice: n('listPrice'), rentPrice: n('rentPrice'),
      notes: n('notes'), inactive: Boolean(f?.inactive) };
    try {
      const r = id ? await put<Property>(`/real-estate/properties/${id}`, body) : await post<Property>('/real-estate/properties', body);
      await qc.invalidateQueries({ queryKey: ['re-properties'] }); await qc.invalidateQueries({ queryKey: ['re-property', r.id] }); toast('Propiedad guardada'); setF(null);
      if (!id) onSaved(r.id);
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); }
  };
  const editable = can('real_estate.property.write');
  return (
    <Sheet open onClose={onClose} wide title={p ? `${p.code} · ${p.name}` : 'Nueva propiedad'} description={p ? `${KIND[p.kind]}${p.parentName ? ` en ${p.parentName}` : ''}` : undefined}
      footer={editable && <Button onClick={save}>Guardar</Button>}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!f ? <Spinner /> : (
        <div className="flex flex-col gap-5">
          {p && <Badge tone={PROPERTY_STATUS[p.status]?.tone} className="self-start">{PROPERTY_STATUS[p.status]?.label}</Badge>}
          <fieldset disabled={!editable} className="grid grid-cols-4 gap-3">
            <Field label="Código">{(x) => <Input {...x} value={s('code')} onChange={(e) => set('code', e.target.value.toUpperCase())} />}</Field>
            <Field label="Nombre" className="col-span-2">{(x) => <Input {...x} value={s('name')} onChange={(e) => set('name', e.target.value)} />}</Field>
            <Field label="Tipo">{(x) => <Select {...x} value={s('kind')} onChange={(e) => set('kind', e.target.value)}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
            <Field label="Pertenece a">{(x) => <Select {...x} value={s('parentId')} onChange={(e) => set('parentId', e.target.value)}><option value="">—</option>{all.filter((a) => ['building', 'project'].includes(a.kind) && a.id !== id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>}</Field>
            <Field label="Dirección" className="col-span-3">{(x) => <Input {...x} value={s('address')} onChange={(e) => set('address', e.target.value)} />}</Field>
            <Field label="Área (m²)">{(x) => <Input {...x} className="num" value={s('area')} onChange={(e) => set('area', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Dormitorios">{(x) => <Input {...x} className="num" value={s('bedrooms')} onChange={(e) => set('bedrooms', e.target.value.replace(/\D/g, ''))} />}</Field>
            <Field label="Baños">{(x) => <Input {...x} className="num" value={s('bathrooms')} onChange={(e) => set('bathrooms', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Parqueaderos">{(x) => <Input {...x} className="num" value={s('parkingSpots')} onChange={(e) => set('parkingSpots', e.target.value.replace(/\D/g, ''))} />}</Field>
            <Field label="Código catastral">{(x) => <Input {...x} value={s('cadastralCode')} onChange={(e) => set('cadastralCode', e.target.value)} />}</Field>
            <Field label="Precio de venta">{(x) => <Input {...x} className="num" value={s('listPrice')} onChange={(e) => set('listPrice', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Canon de referencia">{(x) => <Input {...x} className="num" value={s('rentPrice')} onChange={(e) => set('rentPrice', e.target.value.replace(',', '.'))} />}</Field>
            <Field label="Notas" className="col-span-4">{(x) => <Textarea {...x} value={s('notes')} onChange={(e) => set('notes', e.target.value)} />}</Field>
            {id && <Checkbox label="Inactiva (fuera del mercado)" checked={Boolean(f.inactive)} onChange={(v) => set('inactive', v)} />}
          </fieldset>
          {p && <>
            <Section title="Contratos">
              <DataTable rows={[...p.leases.map((l) => ({ id: l.id, href: `/real-estate/leases?id=${l.id}`, label: `Arriendo ${l.number}`, who: l.tenantName, status: l.status, amount: `${fmtMoney(l.rent)}/mes` })),
                ...p.sales.map((x) => ({ id: x.id, href: `/real-estate/sales?id=${x.id}`, label: `Venta ${x.number}`, who: x.buyerName, status: x.status, amount: fmtMoney(x.price) }))]} empty={<EmptyState title="Sin contratos" />} columns={[
                { key: 'l', header: 'Contrato', cell: (r) => <Link className="text-primary hover:underline" href={r.href}>{r.label}</Link> }, { key: 'w', header: 'Cliente', cell: (r) => r.who },
                { key: 'a', header: 'Valor', cell: (r) => r.amount, align: 'right' }, { key: 's', header: '', cell: (r) => <Badge tone={CONTRACT_STATUS[r.status]?.tone}>{CONTRACT_STATUS[r.status]?.label}</Badge> },
              ]} />
            </Section>
            <Section title="Mantenimiento">
              <DataTable rows={p.maintenance} empty={<EmptyState title="Sin solicitudes" />} columns={[
                { key: 'n', header: 'Número', cell: (m) => <Link className="num text-primary hover:underline" href={`/real-estate/maintenance?id=${m.id}`}>{m.number}</Link>, className: 'w-32' },
                { key: 't', header: 'Trabajo', cell: (m) => m.title }, { key: 's', header: '', cell: (m) => <Badge tone={MNT_STATUS[m.status]?.tone}>{MNT_STATUS[m.status]?.label}</Badge> },
              ]} />
            </Section>
            <AttachmentsPanel entity="real_estate.property" recordId={p.id} editable={editable} />
          </>}
        </div>
      )}
    </Sheet>
  );
}
