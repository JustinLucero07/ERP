'use client';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import type { CustomFieldDef } from '@/lib/meta';

/**
 * Renders inputs for an entity's custom fields from metadata. Values travel as `custom` in the API;
 * server errors arrive keyed `custom.<key>`.
 */
export function CustomFieldInputs({ defs, values, onChange, errors, disabled }: {
  defs: CustomFieldDef[]; values: Record<string, unknown>; onChange(next: Record<string, unknown>): void;
  errors: Record<string, string>; disabled?: boolean;
}) {
  if (!defs.length) return null;
  const set = (key: string, v: unknown) => onChange({ ...values, [key]: v });
  const groups = [...new Set(defs.map((d) => d.groupName ?? ''))];
  return (
    <>
      {groups.map((g) => (
        <fieldset key={g || 'default'} disabled={disabled} className="col-span-2 mt-2 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3">
          <legend className="col-span-2 mb-1 pt-1 text-sm font-semibold text-ink-soft">{g || 'Información adicional'}</legend>
          {defs.filter((d) => (d.groupName ?? '') === g).map((d) => {
            const v = values[d.key];
            const label = `${d.label.es ?? d.key}${d.required ? ' *' : ''}`;
            const err = errors[`custom.${d.key}`];
            switch (d.type) {
              case 'boolean':
                return <div key={d.key} className="flex items-end pb-2"><Checkbox label={label} checked={v === true} onChange={(x) => set(d.key, x)} /></div>;
              case 'select':
                return <Field key={d.key} label={label} error={err}>{(p) => <Select {...p} value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value || null)}><option value="">—</option>{d.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>}</Field>;
              case 'multiselect': {
                const arr = Array.isArray(v) ? (v as string[]) : [];
                return (
                  <Field key={d.key} label={label} error={err} className="col-span-2">
                    {(p) => (
                      <div className="flex flex-wrap gap-3" {...p}>
                        {d.options.map((o) => <Checkbox key={o.value} label={o.label} checked={arr.includes(o.value)} onChange={(x) => set(d.key, x ? [...arr, o.value] : arr.filter((a) => a !== o.value))} />)}
                      </div>
                    )}
                  </Field>
                );
              }
              case 'long_text':
                return <Field key={d.key} label={label} error={err} className="col-span-2">{(p) => <Textarea {...p} value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value)} />}</Field>;
              case 'number':
                return <Field key={d.key} label={label} error={err}>{(p) => <Input {...p} type="number" className="num" value={v === null || v === undefined ? '' : String(v)} onChange={(e) => set(d.key, e.target.value === '' ? null : Number(e.target.value))} />}</Field>;
              case 'money':
                return <Field key={d.key} label={label} error={err}>{(p) => <Input {...p} inputMode="decimal" className="num" value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value.replace(',', '.'))} />}</Field>;
              case 'date':
                return <Field key={d.key} label={label} error={err}>{(p) => <Input {...p} type="date" value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value || null)} />}</Field>;
              case 'datetime':
                return <Field key={d.key} label={label} error={err}>{(p) => <Input {...p} type="datetime-local" value={v ? String(v).slice(0, 16) : ''} onChange={(e) => set(d.key, e.target.value ? new Date(e.target.value).toISOString() : null)} />}</Field>;
              case 'relation':
              case 'file':
                return <Field key={d.key} label={label} error={err} hint="Identificador del registro">{(p) => <Input {...p} className="num" value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value.trim() || null)} />}</Field>;
              default:
                return <Field key={d.key} label={label} error={err}>{(p) => <Input {...p} value={String(v ?? '')} onChange={(e) => set(d.key, e.target.value)} />}</Field>;
            }
          })}
        </fieldset>
      ))}
    </>
  );
}

/** Display value of a custom field in lists. */
export function formatCustom(def: CustomFieldDef, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (def.type === 'boolean') return v ? 'Sí' : 'No';
  if (def.type === 'select') return def.options.find((o) => o.value === v)?.label ?? String(v);
  if (def.type === 'multiselect' && Array.isArray(v)) return v.map((x) => def.options.find((o) => o.value === x)?.label ?? x).join(', ');
  return String(v);
}
