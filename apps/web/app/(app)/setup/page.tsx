'use client';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Building, Check, Eye, Factory, Store, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, EmptyState, PageHeader, Spinner } from '@/components/ui/misc';
import { ApiError, get, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/utils';

interface Profile { code: string; label: string; description: string; icon?: string; modules: string[]; hasSample: boolean }
interface Setup { profiles: Profile[]; modules: Array<{ code: string; label: string; kind: string; dependsOn: string[] }>; localizations: Array<{ code: string; label: string }> }
const ICONS: Record<string, typeof Store> = { briefcase: Briefcase, store: Store, factory: Factory, wrench: Wrench, eye: Eye, building: Building };
const STEPS = ['Empresa', 'Tipo de negocio', 'Módulos', 'Confirmar'];

/** Setup wizard: company data → business type → suggested modules → example data. */
export default function SetupWizardPage() {
  const { me, switchCompany } = useSession();
  const t = useTranslations();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['setup-profiles'], queryFn: () => get<Setup>('/setup/profiles') });
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ legalName: '', tradeName: '', taxId: '', branchName: 'Matriz', localizationCode: 'ec', baseCurrency: 'USD' });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [modules, setModules] = useState<string[]>([]);
  const [sample, setSample] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!me.user.isTenantAdmin) return <EmptyState title="Solo un administrador general puede crear empresas" />;
  if (q.isLoading || !q.data) return <Spinner />;
  const label = (code: string) => (t.has(`module.${code}`) ? t(`module.${code}`) : q.data.modules.find((m) => m.code === code)?.label ?? code);
  // a module cannot be removed while another selected module requires it
  const requiredBy = (code: string) => q.data.modules.filter((m) => modules.includes(m.code) && m.dependsOn.includes(code)).map((m) => label(m.code));
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const loc = q.data.localizations.find((l) => l.code === f.localizationCode);
      const r = await post<{ company: { id: string }; sample: { loaded: boolean; error: string | null } }>('/setup/company', {
        legalName: f.legalName, tradeName: f.tradeName || null, taxId: f.taxId, branchName: f.branchName || null, countryCode: (loc?.code ?? 'ec').toUpperCase().slice(0, 2),
        localizationCode: f.localizationCode || null, baseCurrency: f.baseCurrency, profile: profile!.code, modules, sampleData: sample });
      await switchCompany(r.company.id);
      window.location.href = '/';
    } catch (e) { setError(e instanceof ApiError ? errorText(e) : 'Error inesperado'); setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Nueva empresa" description="El asistente activa los módulos del tipo de negocio, carga el plan de cuentas de la localización y, si quiere, datos de ejemplo para probar." />
      <ol className="mb-6 flex gap-2">
        {STEPS.map((s, i) => <li key={s} className={cn('flex items-center gap-2 rounded-full border px-3 py-1 text-sm', i === step ? 'border-primary bg-primary-wash font-medium text-primary-strong' : i < step ? 'border-ok/40 text-ok' : 'border-line text-ink-faint')}>
          {i < step ? <Check className="size-3.5" /> : <span className="num">{i + 1}</span>}{s}</li>)}
      </ol>
      {error && <div className="mb-4 max-w-3xl"><Alert>{error}</Alert></div>}
      {step === 0 && (
        <div className="grid max-w-3xl grid-cols-2 gap-3">
          <Field label="Razón social" className="col-span-2">{(p) => <Input {...p} value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} />}</Field>
          <Field label="Nombre comercial">{(p) => <Input {...p} value={f.tradeName} onChange={(e) => setF({ ...f, tradeName: e.target.value })} />}</Field>
          <Field label="RUC / identificación fiscal">{(p) => <Input {...p} className="num" value={f.taxId} onChange={(e) => setF({ ...f, taxId: e.target.value.trim() })} />}</Field>
          <Field label="Localización (país)">{(p) => <Select {...p} value={f.localizationCode} onChange={(e) => setF({ ...f, localizationCode: e.target.value })}>
            {q.data.localizations.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}<option value="">Genérica</option></Select>}</Field>
          <Field label="Moneda">{(p) => <Select {...p} value={f.baseCurrency} onChange={(e) => setF({ ...f, baseCurrency: e.target.value })}><option value="USD">Dólar (USD)</option></Select>}</Field>
          <Field label="Nombre de la oficina principal">{(p) => <Input {...p} value={f.branchName} onChange={(e) => setF({ ...f, branchName: e.target.value })} />}</Field>
          <div className="col-span-2"><Button disabled={f.legalName.length < 3 || f.taxId.length < 5} onClick={() => setStep(1)}>Siguiente</Button></div>
        </div>
      )}
      {step === 1 && (
        <>
          <div className="grid max-w-5xl grid-cols-2 gap-3 lg:grid-cols-4">
            {q.data.profiles.map((p) => {
              const Icon = ICONS[p.icon ?? ''] ?? Briefcase;
              return (
                <button key={p.code} type="button" onClick={() => { setProfile(p); setModules(p.modules); }}
                  className={cn('flex flex-col gap-2 rounded-lg border bg-surface p-4 text-left hover:border-primary', profile?.code === p.code ? 'border-primary ring-2 ring-primary/30' : 'border-line')}>
                  <Icon className="size-5 text-primary" /><span className="font-semibold">{p.label}</span><span className="text-sm text-ink-soft">{p.description}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex gap-2"><Button variant="ghost" onClick={() => setStep(0)}>Atrás</Button><Button disabled={!profile} onClick={() => setStep(2)}>Siguiente</Button></div>
        </>
      )}
      {step === 2 && profile && (
        <div className="max-w-3xl">
          <p className="mb-3 text-ink-soft">Sugeridos para «{profile.label}». Puede agregar o quitar módulos; los que otro módulo necesita no se pueden quitar.</p>
          <div className="grid grid-cols-2 gap-2">
            {q.data.modules.map((m) => {
              const req = requiredBy(m.code);
              return (
                <div key={m.code} className="rounded-md border border-line bg-surface px-3 py-2">
                  <Checkbox label={<>{label(m.code)}{m.kind === 'vertical' && <span className="ml-1 text-xs text-ink-faint">vertical</span>}</>} checked={modules.includes(m.code)} disabled={modules.includes(m.code) && req.length > 0}
                    onChange={(v) => setModules(v ? [...new Set([...modules, m.code, ...m.dependsOn.filter((d) => d !== 'core')])] : modules.filter((x) => x !== m.code))} />
                  {modules.includes(m.code) && req.length > 0 && <p className="mt-0.5 pl-6 text-xs text-ink-faint">Lo usa: {req.join(', ')}</p>}
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex gap-2"><Button variant="ghost" onClick={() => setStep(1)}>Atrás</Button><Button disabled={!modules.length} onClick={() => setStep(3)}>Siguiente</Button></div>
        </div>
      )}
      {step === 3 && profile && (
        <div className="flex max-w-3xl flex-col gap-3">
          <dl className="grid grid-cols-[12rem_1fr] gap-y-2 rounded-lg border border-line bg-surface p-4">
            <dt className="text-ink-soft">Empresa</dt><dd className="font-medium">{f.legalName} <span className="num text-ink-soft">· {f.taxId}</span></dd>
            <dt className="text-ink-soft">Tipo de negocio</dt><dd>{profile.label}</dd>
            <dt className="text-ink-soft">Módulos</dt><dd>{modules.map(label).join(', ')}</dd>
            <dt className="text-ink-soft">Plan de cuentas</dt><dd>{modules.includes('accounting') ? `El de la localización ${q.data.localizations.find((l) => l.code === f.localizationCode)?.label ?? 'genérica'}` : 'Sin contabilidad'}</dd>
          </dl>
          {profile.hasSample && <Checkbox label="Cargar datos de ejemplo (clientes, productos y configuración típica del negocio) para probar" checked={sample} onChange={setSample} />}
          <div className="flex gap-2"><Button variant="ghost" onClick={() => setStep(2)}>Atrás</Button><Button disabled={busy} onClick={create}>{busy ? 'Creando…' : 'Crear empresa'}</Button></div>
        </div>
      )}
    </>
  );
}
