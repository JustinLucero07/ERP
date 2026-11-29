'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, EmptyState, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, patch, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Branch } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { EntityPicker } from '../entity-picker';

interface Series { id: string; code: string; branchId: string | null; emissionPoint: string | null; pattern: string; nextNumber: number; rangeEnd: number | null; gapless: boolean; isDefault: boolean; isActive: boolean; version: number }
interface DocType { id: string; entity: string; code: string; name: string; isActive: boolean; series: Series[]; version: number }

export default function DocumentsPage() {
  const t = useTranslations('entity');
  const { can } = useSession();
  const q = useQuery({ queryKey: ['doc-types'], queryFn: () => get<DocType[]>('/document-types') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches') });
  const [newType, setNewType] = useState(false);
  const [series, setSeries] = useState<{ type: DocType; series: Series | null } | null>(null);
  const manage = can('core.document_type.manage');
  return (
    <>
      <PageHeader title="Documentos y numeración" description="Defina cómo se numera cada tipo de documento: prefijos, series por sucursal y punto de emisión. Las series sin huecos nunca saltan ni repiten números."
        actions={manage && <Button onClick={() => setNewType(true)}><Plus className="size-4" />Nuevo tipo de documento</Button>} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? <EmptyState title="Sin tipos de documento">Ej.: “Código de tercero” con el patrón PROV-{'{seq:5}'} numera a cada tercero nuevo.</EmptyState> : (
        <div className="flex flex-col gap-4">
          {q.data.map((d) => (
            <Section key={d.id} title={`${d.name} · ${t.has(d.entity.replace('.', '_')) ? t(d.entity.replace('.', '_')) : d.entity}`} actions={manage && <Button size="sm" variant="secondary" onClick={() => setSeries({ type: d, series: null })}><Plus className="size-3.5" />Nueva serie</Button>}>
              <DataTable rows={d.series} onRowClick={manage ? (s) => setSeries({ type: d, series: s }) : undefined}
                empty={<p className="p-3 text-base text-ink-soft">Sin series. Cree una y márquela como predeterminada para empezar a numerar.</p>}
                columns={[
                  { key: 'c', header: 'Serie', cell: (s) => <><span className="font-medium">{s.code}</span>{s.isDefault && <Badge tone="primary" className="ml-2">Predeterminada</Badge>}</> },
                  { key: 'b', header: 'Sucursal', cell: (s) => branches.data?.find((b) => b.id === s.branchId)?.name ?? 'Toda la empresa' },
                  { key: 'p', header: 'Patrón', cell: (s) => <span className="num">{s.pattern}</span> },
                  { key: 'n', header: 'Siguiente', cell: (s) => s.nextNumber, align: 'right' },
                  { key: 'g', header: 'Sin huecos', cell: (s) => (s.gapless ? 'Sí' : 'No'), className: 'w-24' },
                  { key: 'a', header: '', cell: (s) => (!s.isActive ? <Badge>Inactiva</Badge> : null), className: 'w-24' },
                ]} />
            </Section>
          ))}
        </div>
      )}
      {newType && <TypeSheet onClose={() => setNewType(false)} />}
      {series && <SeriesSheet type={series.type} series={series.series} branches={branches.data ?? []} onClose={() => setSeries(null)} />}
    </>
  );
}

function TypeSheet({ onClose }: { onClose(): void }) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  const form = useForm({ entity: 'core.party', code: '', name: '' });
  const save = () => form.submit(async (v) => { await post('/document-types', v); await qc.invalidateQueries({ queryKey: ['doc-types'] }); onClose(); }, errorText);
  return (
    <Sheet open onClose={onClose} title="Nuevo tipo de documento" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={save} disabled={form.submitting}>Crear</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="flex flex-col gap-3">
        <EntityPicker value={form.values.entity} onChange={(e) => form.set('entity', e)} />
        <Field label="Código" error={form.errors.code} hint="Ej.: FACT, PARTY">{(p) => <Input {...p} value={form.values.code} onChange={(e) => form.set('code', e.target.value.toUpperCase())} />}</Field>
        <Field label="Nombre" error={form.errors.name}>{(p) => <Input {...p} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
      </div>
    </Sheet>
  );
}

function SeriesSheet({ type, series, branches, onClose }: { type: DocType; series: Series | null; branches: Branch[]; onClose(): void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({
    code: series?.code ?? '', branchId: series?.branchId ?? '', emissionPoint: series?.emissionPoint ?? '', pattern: series?.pattern ?? '{seq:6}',
    nextNumber: series?.nextNumber ?? 1, rangeEnd: series?.rangeEnd ?? '' as number | '', gapless: series?.gapless ?? true,
    isDefault: series?.isDefault ?? true, isActive: series?.isActive ?? true,
  });
  const v = form.values;
  const [preview, setPreview] = useState('');
  useEffect(() => {
    // local preview mirrors the server formatter; the saved series can be checked with "Probar"
    const b = branches.find((x) => x.id === v.branchId)?.code ?? '';
    const now = new Date();
    const out = v.pattern.replace(/\{(branch|point|yyyy|yy|mm|dd|seq(?::(\d{1,2}))?)\}/g, (_: string, tok: string, pad?: string) =>
      tok === 'branch' ? b : tok === 'point' ? v.emissionPoint : tok === 'yyyy' ? String(now.getFullYear()) : tok === 'yy' ? String(now.getFullYear()).slice(2)
        : tok === 'mm' ? String(now.getMonth() + 1).padStart(2, '0') : tok === 'dd' ? String(now.getDate()).padStart(2, '0') : String(v.nextNumber).padStart(pad ? Number(pad) : 1, '0'));
    setPreview(out);
  }, [v.pattern, v.branchId, v.emissionPoint, v.nextNumber, branches]);
  const save = () => form.submit(async () => {
    const body = { ...v, branchId: v.branchId || null, emissionPoint: v.emissionPoint || null, rangeEnd: v.rangeEnd === '' ? null : v.rangeEnd };
    if (series) await patch(`/document-series/${series.id}`, { ...body, version: series.version });
    else await post(`/document-types/${type.id}/series`, body);
    await qc.invalidateQueries({ queryKey: ['doc-types'] });
    toast(series ? 'Serie actualizada' : 'Serie creada');
    onClose();
  }, errorText);
  return (
    <Sheet open onClose={onClose} title={series ? `Serie ${series.code}` : `Nueva serie de ${type.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={save} disabled={form.submitting}>{series ? 'Guardar cambios' : 'Crear serie'}</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="mb-4 rounded-md bg-primary-wash px-4 py-3">
        <p className="text-sm text-ink-soft">Próximo número</p>
        <p className="num text-2xl font-semibold tracking-tight text-primary-strong">{preview || '—'}</p>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Código de la serie" error={form.errors.code}>{(p) => <Input {...p} value={v.code} onChange={(e) => form.set('code', e.target.value)} />}</Field>
        <Field label="Sucursal">{(p) => <Select {...p} value={v.branchId} onChange={(e) => form.set('branchId', e.target.value)}><option value="">Toda la empresa</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</Select>}</Field>
        <Field label="Patrón" error={form.errors.pattern} className="col-span-2" hint="{branch} sucursal · {point} punto de emisión · {yyyy} {mm} {dd} fecha · {seq:9} secuencia con 9 dígitos">
          {(p) => <Input {...p} className="num" value={v.pattern} onChange={(e) => form.set('pattern', e.target.value)} />}
        </Field>
        <Field label="Punto de emisión" error={form.errors.emissionPoint} hint="SRI: 3 dígitos">{(p) => <Input {...p} className="num" maxLength={3} value={v.emissionPoint} onChange={(e) => form.set('emissionPoint', e.target.value.replace(/\D/g, ''))} />}</Field>
        <Field label="Siguiente número" error={form.errors.nextNumber} hint={series ? 'Solo puede aumentar' : undefined}>{(p) => <Input {...p} type="number" min={1} value={v.nextNumber} onChange={(e) => form.set('nextNumber', Number(e.target.value))} />}</Field>
        <Field label="Número máximo" hint="Opcional (rango autorizado)">{(p) => <Input {...p} type="number" value={v.rangeEnd} onChange={(e) => form.set('rangeEnd', e.target.value === '' ? '' : Number(e.target.value))} />}</Field>
        <div className="col-span-2 flex flex-col gap-2">
          <Checkbox label="Sin huecos (obligatorio para comprobantes fiscales)" checked={v.gapless} onChange={(x) => form.set('gapless', x)} />
          <Checkbox label="Serie predeterminada" checked={v.isDefault} onChange={(x) => form.set('isDefault', x)} />
          <Checkbox label="Activa" checked={v.isActive} onChange={(x) => form.set('isActive', x)} />
        </div>
      </div>
    </Sheet>
  );
}
