'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, PageHeader, Section, Spinner } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { DataTable } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { get, patch, post, put } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { useForm } from '@/lib/use-form';
import { cn, companyColor } from '@/lib/utils';

interface Company { id: string; legalName: string; tradeName: string | null; taxId: string; timezone: string; locale: string; status: string; version: number; settings: Record<string, unknown> & { brand?: { color: string | null } } }

function CompanyPage() {
  const { me, can, reload } = useSession();
  const params = useSearchParams();
  const [creating, setCreating] = useState(params.get('first') === '1' && me.user.isTenantAdmin);
  const active = me.activeCompany;
  return (
    <>
      <PageHeader title="Empresa" description="Datos legales y parámetros generales de la empresa activa."
        actions={me.user.isTenantAdmin && <Button onClick={() => setCreating(true)}><Plus className="size-4" />Nueva empresa</Button>} />
      <div className="flex flex-col gap-4">
        {active && <CompanyForm id={active.id} editable={can('core.company.write')} onSaved={reload} />}
        {me.user.isTenantAdmin && (
          <Section title="Empresas de la organización">
            <DataTable rows={me.companies} columns={[
              { key: 'c', header: '', cell: (c) => <span className="block size-3 rounded-full" style={{ background: companyColor(c.id) }} />, className: 'w-8' },
              { key: 'n', header: 'Razón social', cell: (c) => <span className="font-medium">{c.legalName}</span> },
              { key: 'r', header: 'RUC', cell: (c) => <span className="num">{c.taxId}</span> },
              { key: 'l', header: 'Localización', cell: (c) => (c.localizationCode === 'ec' ? 'Ecuador' : 'Genérica') },
              { key: 's', header: '', cell: (c) => (c.id === active?.id ? <Badge tone="primary">Activa</Badge> : null) },
            ]} />
          </Section>
        )}
      </div>
      <NewCompany open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function CompanyForm({ id, editable, onSaved }: { id: string; editable: boolean; onSaved(): void }) {
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['company', id], queryFn: () => get<Company>(`/companies/${id}`) });
  const form = useForm({ legalName: '', tradeName: '', timezone: '', amountDecimals: 2, quantityDecimals: 4, unitPriceDecimals: 4, brand: '', version: 0 });
  useEffect(() => {
    if (q.data) form.setValues({ legalName: q.data.legalName, tradeName: q.data.tradeName ?? '', timezone: q.data.timezone, version: q.data.version,
      amountDecimals: Number(q.data.settings.amountDecimals), quantityDecimals: Number(q.data.settings.quantityDecimals), unitPriceDecimals: Number(q.data.settings.unitPriceDecimals),
      brand: q.data.settings.brand?.color ?? '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  if (!q.data) return <Spinner />;
  const v = form.values;
  const save = () => (v.brand && contrastWithWhite(v.brand) < 3 ? form.setFormError('Elija un color de marca más oscuro.') : form.submit(async () => {
    await patch(`/companies/${id}`, { version: v.version, legalName: v.legalName, tradeName: v.tradeName || null, timezone: v.timezone });
    // the other settings travel unchanged (sending only the edited ones would reset them to their defaults)
    await put(`/companies/${id}/settings`, { ...q.data.settings, amountDecimals: v.amountDecimals, quantityDecimals: v.quantityDecimals, unitPriceDecimals: v.unitPriceDecimals,
      brand: { color: v.brand || null } });
    await qc.invalidateQueries({ queryKey: ['company', id] });
    onSaved();
    toast('Cambios guardados');
  }, errorText));
  const dec = (k: 'amountDecimals' | 'quantityDecimals' | 'unitPriceDecimals', label: string) => (
    <Field label={label}>{(p) => <Select {...p} value={v[k]} onChange={(e) => form.set(k, Number(e.target.value))}>{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</Select>}</Field>
  );
  return (
    <Section title="Datos de la empresa" actions={editable && <Button size="sm" onClick={save} disabled={form.submitting}>Guardar cambios</Button>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <fieldset disabled={!editable} className="grid max-w-3xl grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Razón social" error={form.errors.legalName}>{(p) => <Input {...p} value={v.legalName} onChange={(e) => form.set('legalName', e.target.value)} />}</Field>
        <Field label="Nombre comercial">{(p) => <Input {...p} value={v.tradeName} onChange={(e) => form.set('tradeName', e.target.value)} />}</Field>
        <Field label="RUC" hint="La identificación fiscal no se puede cambiar.">{(p) => <Input {...p} className="num" value={q.data.taxId} disabled />}</Field>
        <Field label="Zona horaria">{(p) => <Input {...p} value={v.timezone} onChange={(e) => form.set('timezone', e.target.value)} />}</Field>
        <div className="col-span-2 mt-2 grid grid-cols-3 gap-4">
          {dec('amountDecimals', 'Decimales en importes')}
          {dec('quantityDecimals', 'Decimales en cantidades')}
          {dec('unitPriceDecimals', 'Decimales en precio unitario')}
        </div>
        <div className="col-span-2 mt-2"><BrandPicker value={v.brand} onChange={(c) => form.set('brand', c)} /></div>
      </fieldset>
    </Section>
  );
}

const BRAND_PRESETS = ['#0e5a6b', '#1d4ed8', '#4338ca', '#7c3aed', '#be185d', '#b91c1c', '#c2410c', '#15803d', '#0f766e', '#334155'];

/** Brand color with a live preview; colors too light for white text on buttons are not accepted (contrast < 3:1). */
function BrandPicker({ value, onChange }: { value: string; onChange(v: string): void }) {
  const ratio = value ? contrastWithWhite(value) : 21;
  const preview = value || '#0e5a6b';
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-ink-soft">Color de la marca</span>
      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Color de la marca">
        <button type="button" role="radio" aria-checked={!value} onClick={() => onChange('')}
          className={cn('h-8 rounded-md border px-2.5 text-sm', !value ? 'border-primary text-primary' : 'border-line text-ink-soft hover:border-line-strong')}>Del sistema</button>
        {BRAND_PRESETS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} onClick={() => onChange(c)} style={{ background: c }}
            className={cn('size-8 rounded-full ring-offset-2 ring-offset-surface transition-transform hover:scale-110', value === c && 'ring-2 ring-ink')} />
        ))}
        <label className="flex h-8 items-center gap-2 rounded-md border border-line px-2 text-sm text-ink-soft">
          Otro <input type="color" value={preview} onChange={(e) => onChange(e.target.value)} className="size-5 cursor-pointer border-0 bg-transparent p-0" aria-label="Elegir otro color" />
        </label>
      </div>
      <div className="flex items-center gap-3 rounded-md border border-line bg-paper p-3">
        <span className="rounded-md px-3 py-1.5 text-sm font-medium text-white" style={{ background: preview }}>Botón principal</span>
        <span className="text-sm font-medium" style={{ color: preview }}>Enlace</span>
        <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: `color-mix(in oklab, ${preview} 14%, var(--color-surface))`, color: preview }}>Etiqueta</span>
      </div>
      {ratio < 3 && <Alert tone="warn">Ese color es muy claro: el texto blanco de los botones no se leería bien. Elija uno más oscuro.</Alert>}
    </div>
  );
}

function contrastWithWhite(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 1.05 / (0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05);
}

function NewCompany({ open, onClose }: { open: boolean; onClose(): void }) {
  const { switchCompany } = useSession();
  const errorText = useErrorText();
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => get<Array<{ code: string; name: string }>>('/plans'), enabled: open });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: () => get<Array<{ code: string; name: string }>>('/currencies'), enabled: open });
  const form = useForm({ legalName: '', tradeName: '', taxId: '', countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD', planCode: 'essential' });
  const v = form.values;
  const create = () => form.submit(async () => {
    const c = await post<{ id: string; taxIdWarnings: string[] }>('/companies', { ...v, tradeName: v.tradeName || undefined, localizationCode: v.localizationCode || null });
    onClose();
    await switchCompany(c.id);
  }, errorText);
  return (
    <Sheet open={open} onClose={onClose} title="Nueva empresa" description="Se crea con su matriz, una bodega principal, el rol Administrador y los módulos del plan."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={create} disabled={form.submitting}>Crear empresa</Button></>}>
      {form.formError && <div className="mb-3"><Alert>{form.formError}</Alert></div>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Razón social" error={form.errors.legalName} className="col-span-2">{(p) => <Input {...p} value={v.legalName} onChange={(e) => form.set('legalName', e.target.value)} />}</Field>
        <Field label="Nombre comercial" className="col-span-2">{(p) => <Input {...p} value={v.tradeName} onChange={(e) => form.set('tradeName', e.target.value)} />}</Field>
        <Field label="País">{(p) => <Select {...p} value={v.countryCode} onChange={(e) => { form.set('countryCode', e.target.value); form.set('localizationCode', e.target.value === 'EC' ? 'ec' : ''); }}>
          <option value="EC">Ecuador</option><option value="CO">Colombia</option><option value="PE">Perú</option><option value="US">Estados Unidos</option><option value="MX">México</option>
        </Select>}</Field>
        <Field label="Localización fiscal" hint={v.localizationCode ? 'Valida RUC y carga el IVA vigente del SRI.' : 'Sin reglas fiscales del país.'}>
          {(p) => <Select {...p} value={v.localizationCode} onChange={(e) => form.set('localizationCode', e.target.value)}><option value="ec">Ecuador</option><option value="">Ninguna</option></Select>}
        </Field>
        <Field label="RUC o identificación fiscal" error={form.errors.taxId}>{(p) => <Input {...p} className="num" value={v.taxId} onChange={(e) => form.set('taxId', e.target.value)} />}</Field>
        <Field label="Moneda base" hint="No se puede cambiar después.">{(p) => <Select {...p} value={v.baseCurrency} onChange={(e) => form.set('baseCurrency', e.target.value)}>{currencies.data?.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</Select>}</Field>
        <Field label="Plan" className="col-span-2">{(p) => <Select {...p} value={v.planCode} onChange={(e) => form.set('planCode', e.target.value)}>{plans.data?.map((pl) => <option key={pl.code} value={pl.code}>{pl.name}</option>)}</Select>}</Field>
      </div>
    </Sheet>
  );
}

export default function Page() {
  return <Suspense><CompanyPage /></Suspense>;
}
