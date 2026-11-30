'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { get } from '@/lib/api';
import { type EyeRx, type OpticalRx, type Patient, type Section, VITALS } from '@/lib/clinic';
import { cn } from '@/lib/utils';

const EYE_COLS: Array<[keyof EyeRx, string]> = [['sphere', 'Esfera'], ['cylinder', 'Cilindro'], ['axis', 'Eje'], ['add', 'Adición'], ['prism', 'Prisma'], ['va', 'AV']];

/** Optical prescription grid: OD/OI × sphere, cylinder, axis, addition, prism, visual acuity, plus pupillary distance. */
export function RefractionGrid({ value, onChange, disabled, errors }: { value: OpticalRx | null | undefined; onChange(v: OpticalRx): void; disabled?: boolean; errors?: Record<string, string> }) {
  const v: OpticalRx = { od: {}, oi: {}, ...(value ?? {}) };
  const setEye = (eye: 'od' | 'oi', k: keyof EyeRx, x: string) => onChange({ ...v, [eye]: { ...v[eye], [k]: x.replace(',', '.') || null } });
  return (
    <div className="flex flex-col gap-2">
      <table className="w-full max-w-3xl text-sm">
        <thead><tr><th className="w-12" />{EYE_COLS.map(([, l]) => <th key={l} className="px-1 pb-1 text-left font-medium text-ink-soft">{l}</th>)}</tr></thead>
        <tbody>
          {(['od', 'oi'] as const).map((eye) => (
            <tr key={eye}>
              <th className="pr-2 text-left font-semibold">{eye.toUpperCase()}</th>
              {EYE_COLS.map(([k, l]) => (
                <td key={k} className="px-1 py-0.5">
                  <Input aria-label={`${l} ${eye.toUpperCase()}`} disabled={disabled} className={cn('num h-8 text-right', errors?.[`${eye}.${k}`] && 'border-danger')} value={v[eye]?.[k] ?? ''}
                    title={errors?.[`${eye}.${k}`]} onChange={(e) => setEye(eye, k, e.target.value)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid max-w-3xl grid-cols-3 gap-2">
        <Field label="DP (mm)" error={errors?.pd}>{(p) => <Input {...p} disabled={disabled} className="num" value={v.pd ?? ''} onChange={(e) => onChange({ ...v, pd: e.target.value || null })} />}</Field>
        <Field label="Tipo de lente">{(p) => <Input {...p} disabled={disabled} value={v.lensType ?? ''} onChange={(e) => onChange({ ...v, lensType: e.target.value || null })} />}</Field>
        <Field label="Uso">{(p) => <Input {...p} disabled={disabled} placeholder="Lejos, cerca, permanente…" value={v.use ?? ''} onChange={(e) => onChange({ ...v, use: e.target.value || null })} />}</Field>
      </div>
    </div>
  );
}

function VitalsGrid({ value, onChange, disabled }: { value: Record<string, string> | undefined; onChange(v: Record<string, string>): void; disabled?: boolean }) {
  const v = value ?? {};
  return (
    <div className="grid max-w-3xl grid-cols-4 gap-2">
      {VITALS.map(([k, label, unit]) => (
        <Field key={k} label={`${label} (${unit})`}>{(p) => <Input {...p} disabled={disabled} className="num" value={v[k] ?? ''} onChange={(e) => onChange({ ...v, [k]: e.target.value.replace(',', '.') })} />}</Field>
      ))}
    </div>
  );
}

/** Renders a record template's sections as a form; `errors` maps API issue paths (values.key…) to messages. */
export function ValuesForm({ sections, values, onChange, disabled, errors }: { sections: Section[]; values: Record<string, unknown>; onChange(v: Record<string, unknown>): void;
  disabled?: boolean; errors?: Record<string, string> }) {
  const set = (k: string, v: unknown) => onChange({ ...values, [k]: v });
  const sub = (key: string) => Object.fromEntries(Object.entries(errors ?? {}).filter(([p]) => p.startsWith(`values.${key}.`)).map(([p, m]) => [p.slice(`values.${key}.`.length), m]));
  return (
    <div className="flex flex-col gap-5">
      {sections.map((s) => (
        <fieldset key={s.key} className="flex flex-col gap-3" disabled={disabled}>
          <legend className="mb-1 text-base font-semibold text-ink">{s.title}</legend>
          <div className="grid grid-cols-2 gap-3">
            {s.fields.map((f) => {
              const label = `${f.label}${f.unit ? ` (${f.unit})` : ''}${f.required ? ' *' : ''}`;
              const err = errors?.[`values.${f.key}`];
              const raw = values[f.key];
              if (f.type === 'refraction') return <div key={f.key} className="col-span-2"><p className="mb-1 text-sm font-medium text-ink-soft">{label}</p><RefractionGrid disabled={disabled} value={raw as OpticalRx} onChange={(v) => set(f.key, v)} errors={sub(f.key)} />{err && <p className="text-sm text-danger">{err}</p>}</div>;
              if (f.type === 'vitals') return <div key={f.key} className="col-span-2"><p className="mb-1 text-sm font-medium text-ink-soft">{label}</p><VitalsGrid disabled={disabled} value={raw as Record<string, string>} onChange={(v) => set(f.key, v)} />{(err || Object.values(sub(f.key))[0]) && <p className="text-sm text-danger">{err ?? Object.values(sub(f.key))[0]}</p>}</div>;
              if (f.type === 'boolean') return <div key={f.key} className="flex items-end pb-2"><Checkbox disabled={disabled} label={label} checked={raw === true} onChange={(v) => set(f.key, v)} /></div>;
              if (f.type === 'textarea') return <Field key={f.key} label={label} error={err} className="col-span-2">{(p) => <Textarea {...p} value={String(raw ?? '')} onChange={(e) => set(f.key, e.target.value)} />}</Field>;
              if (f.type === 'select') return <Field key={f.key} label={label} error={err}>{(p) => <Select {...p} value={String(raw ?? '')} onChange={(e) => set(f.key, e.target.value || null)}><option value="">—</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</Select>}</Field>;
              if (f.type === 'number') return <Field key={f.key} label={label} error={err}>{(p) => <Input {...p} className="num" value={raw === undefined || raw === null ? '' : String(raw)} onChange={(e) => set(f.key, e.target.value === '' ? null : e.target.value.replace(',', '.'))} />}</Field>;
              return <Field key={f.key} label={label} error={err}>{(p) => <Input {...p} type={f.type === 'date' ? 'date' : 'text'} value={String(raw ?? '')} onChange={(e) => set(f.key, e.target.value || null)} />}</Field>;
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/** Numbers in values are sent as numbers (the API validates types). */
export const normalizeValues = (sections: Section[], values: Record<string, unknown>) => {
  const out: Record<string, unknown> = {};
  for (const f of sections.flatMap((s) => s.fields)) {
    const v = values[f.key];
    if (v === undefined || v === null || v === '') continue;
    out[f.key] = f.type === 'number' ? Number(v) : v;
  }
  return out;
};

/** Search-as-you-type patient selector (name, ID or record number). */
export function PatientPicker({ value, onSelect }: { value: Patient | null; onSelect(p: Patient | null): void }) {
  const [q, setQ] = useState('');
  const r = useQuery({ queryKey: ['patients-search', q], enabled: q.length >= 2, queryFn: () => get<Patient[]>('/optics/patients', { q }) });
  if (value) return <div className="flex items-center justify-between rounded-md border border-line-strong px-3 py-2"><span><span className="font-medium">{value.name}</span> <span className="num text-sm text-ink-soft">{value.recordNumber} · {value.idNumber}</span></span><button type="button" className="text-sm text-primary" onClick={() => onSelect(null)}>Cambiar</button></div>;
  return (
    <div className="relative">
      <Input aria-label="Buscar paciente" placeholder="Nombre, cédula o número de historia…" value={q} onChange={(e) => setQ(e.target.value)} />
      {q.length >= 2 && !!r.data?.length && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-line bg-surface shadow-lg">
          {r.data.map((p) => <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-paper" onClick={() => { onSelect(p); setQ(''); }}>{p.name} <span className="num text-sm text-ink-soft">{p.recordNumber} · {p.idNumber}</span></button></li>)}
        </ul>
      )}
    </div>
  );
}

export const issuesToMap = (e: unknown): Record<string, string> => {
  const issues = (e as { details?: { issues?: Array<{ path: string; message: string }> } })?.details?.issues ?? [];
  return Object.fromEntries(issues.map((i) => [i.path, i.message]));
};
