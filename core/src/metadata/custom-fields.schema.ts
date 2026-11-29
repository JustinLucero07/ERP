import { z } from 'zod';
import { isDateOnly } from '@erp/kernel';

export const CUSTOM_FIELD_TYPES = ['text', 'long_text', 'number', 'money', 'date', 'datetime', 'boolean', 'select', 'multiselect', 'file', 'relation'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export interface CustomFieldDefLike {
  key: string;
  label: Record<string, string>;
  type: string;
  required: boolean;
  options: Array<{ value: string; label: string }>;
  validation: { min?: number; max?: number; maxLength?: number; pattern?: string };
  isActive: boolean;
}

export interface FieldError {
  path: string;
  message: string;
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function schemaFor(def: CustomFieldDefLike): z.ZodType {
  const v = def.validation ?? {};
  const values = def.options.map((o) => o.value);
  switch (def.type as CustomFieldType) {
    case 'text': {
      let s = z.string().trim().max(v.maxLength ?? 500);
      if (v.pattern) s = s.regex(new RegExp(v.pattern), 'Formato inválido');
      return s;
    }
    case 'long_text': return z.string().max(v.maxLength ?? 10_000);
    case 'number': {
      let n = z.number();
      if (v.min !== undefined) n = n.min(v.min);
      if (v.max !== undefined) n = n.max(v.max);
      return n;
    }
    case 'money': return z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/, 'Importe inválido'));
    case 'date': return z.string().refine(isDateOnly, 'Fecha inválida (AAAA-MM-DD)');
    case 'datetime': return z.iso.datetime({ offset: true });
    case 'boolean': return z.boolean();
    case 'select': return values.length ? z.enum(values as [string, ...string[]], 'Opción no válida') : z.string();
    case 'multiselect': return z.array(values.length ? z.enum(values as [string, ...string[]], 'Opción no válida') : z.string());
    case 'file':
    case 'relation': return z.uuid('Referencia inválida');
    default: return z.never();
  }
}

/**
 * Validates and normalizes the custom values of one record.
 *  - `input` holds only the keys being written; `existing` the values already stored.
 *  - unknown keys are rejected; values of inactive fields are kept untouched;
 *  - required active fields must have a value in the resulting record.
 */
export function validateCustomValues(
  defs: CustomFieldDefLike[],
  input: Record<string, unknown>,
  existing: Record<string, unknown> = {},
): { value: Record<string, unknown>; errors: FieldError[] } {
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const errors: FieldError[] = [];
  const value: Record<string, unknown> = { ...existing };

  for (const [key, raw] of Object.entries(input)) {
    const def = byKey.get(key);
    if (!def || !def.isActive) {
      errors.push({ path: `custom.${key}`, message: 'Campo personalizado desconocido o inactivo' });
      continue;
    }
    if (isEmpty(raw)) {
      delete value[key];
      continue;
    }
    const parsed = schemaFor(def).safeParse(raw);
    if (parsed.success) value[key] = parsed.data;
    else errors.push({ path: `custom.${key}`, message: parsed.error.issues[0]?.message ?? 'Valor inválido' });
  }

  for (const def of defs) {
    if (def.isActive && def.required && isEmpty(value[def.key]) && !errors.some((e) => e.path === `custom.${def.key}`)) {
      errors.push({ path: `custom.${def.key}`, message: `${def.label.es ?? def.key} es obligatorio` });
    }
  }
  return { value, errors };
}
