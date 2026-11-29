'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { del, get, patch, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Tax } from '@/lib/types';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { formatDate } from '@/lib/utils';

const KINDS = ['vat', 'excise', 'withholding_income', 'withholding_vat', 'other'];
const pct = (rate: string) => `${Number(rate).toLocaleString('es-EC', { maximumFractionDigits: 4 })} %`;

export default function TaxesPage() {
  const t = useTranslations('taxKind');
  const { can, me } = useSession();
  const q = useQuery({ queryKey: ['taxes'], queryFn: () => get<Tax[]>('/taxes') });
  const [editing, setEditing] = useState<Tax | 'new' | null>(null);
  return (
    <>
      <PageHeader title="Impuestos"
        description={me.activeCompany?.localizationCode === 'ec' ? 'Las tarifas de IVA del SRI se cargaron al crear la empresa. Cuando cambie la ley, cree una tarifa nueva con su fecha de vigencia en lugar de editar la anterior.' : 'Impuestos que aplicará la empresa en compras y ventas.'}
        actions={can('core.tax.write') && <Button onClick={() => setEditing('new')}><Plus className="size-4" />Nuevo impuesto</Button>} />
      {q.isLoading ? <Spinner /> : (
        <DataTable rows={q.data ?? []} onRowClick={can('core.tax.write') ? setEditing : undefined} columns={[
          { key: 'c', header: 'Código', cell: (x) => <span className="font-medium">{x.code}</span>, className: 'w-36' },
          { key: 'n', header: 'Nombre', cell: (x) => x.name },
          { key: 'k', header: 'Tipo', cell: (x) => t(x.kind) },
          { key: 'r', header: 'Tarifa', cell: (x) => pct(x.rate), align: 'right', className: 'w-28' },
          { key: 's', header: 'Código SRI', cell: (x) => (x.locData as { sri?: { codigoPorcentaje?: string } })?.sri?.codigoPorcentaje ?? <span className="text-ink-faint">—</span>, className: 'w-28' },
          { key: 'v', header: 'Vigencia', cell: (x) => <span className="num">{formatDate(x.validFrom)}{x.validTo ? ` – ${formatDate(x.validTo)}` : ' en adelante'}</span> },
          { key: 'a', header: '', cell: (x) => (!x.isActive ? <Badge>Inactivo</Badge> : null), className: 'w-24' },
        ]} />
      )}
      {editing && <TaxSheet tax={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function TaxSheet({ tax, onClose }: { tax: Tax | null; onClose(): void }) {
  const t = useTranslations('taxKind');
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const form = useForm({
    code: tax?.code ?? '', name: tax?.name ?? '', kind: tax?.kind ?? 'vat', rate: tax ? String(Number(tax.rate)) : '',
    validFrom: tax?.validFrom ?? '', validTo: tax?.validTo ?? '', isActive: tax?.isActive ?? true, isIncludedInPrice: tax?.isIncludedInPrice ?? false,
  });
  const v = form.values;
  const done = async (msg: string) => { await qc.invalidateQueries({ queryKey: ['taxes'] }); toast(msg); onClose(); };
  const save = () => form.submit(async () => {
    const body = { ...v, validFrom: v.validFrom || undefined, validTo: v.validTo || null };
    if (tax) await patch(`/taxes/${tax.id}`, { ...body, version: tax.version });
    else await post('/taxes', body);
    await done(tax ? 'Impuesto actualizado' : 'Impuesto creado');
  }, errorText);
  return (
    <Sheet open onClose={onClose} title={tax ? tax.name : 'Nuevo impuesto'}
      footer={<>
        {tax && <Button variant="danger" className="mr-auto" onClick={() => form.submit(async () => { await del(`/taxes/${tax.id}`); await done('Impuesto eliminado'); }, errorText)}>Eliminar</Button>}
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button onClick={save} disabled={form.submitting}>{tax ? 'Guardar cambios' : 'Crear impuesto'}</Button>
      </>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Código" error={form.errors.code}>{(p) => <Input {...p} value={v.code} onChange={(e) => form.set('code', e.target.value.toUpperCase())} />}</Field>
        <Field label="Tipo">{(p) => <Select {...p} value={v.kind} onChange={(e) => form.set('kind', e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{t(k)}</option>)}</Select>}</Field>
        <Field label="Nombre" error={form.errors.name} className="col-span-2">{(p) => <Input {...p} value={v.name} onChange={(e) => form.set('name', e.target.value)} />}</Field>
        <Field label="Tarifa (%)" error={form.errors.rate}>{(p) => <Input {...p} className="num" inputMode="decimal" value={v.rate} onChange={(e) => form.set('rate', e.target.value.replace(',', '.'))} />}</Field>
        <div />
        <Field label="Vigente desde" error={form.errors.validFrom}>{(p) => <Input {...p} type="date" value={v.validFrom} onChange={(e) => form.set('validFrom', e.target.value)} />}</Field>
        <Field label="Vigente hasta" hint="Vacío = sin fecha de fin." error={form.errors.validTo}>{(p) => <Input {...p} type="date" value={v.validTo} onChange={(e) => form.set('validTo', e.target.value)} />}</Field>
        <div className="col-span-2 flex flex-col gap-2">
          <Checkbox label="El precio de venta ya incluye este impuesto" checked={v.isIncludedInPrice} onChange={(x) => form.set('isIncludedInPrice', x)} />
          <Checkbox label="Activo" checked={v.isActive} onChange={(x) => form.set('isActive', x)} />
        </div>
      </div>
    </Sheet>
  );
}
