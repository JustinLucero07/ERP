import type { EyeRx, FieldDef, OpticalRx, Section } from '../infrastructure/schema.js';

export interface Issue { path: string; message: string }
const FIELD_TYPES = ['text', 'textarea', 'number', 'select', 'boolean', 'date', 'refraction', 'vitals'];
const KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** Structural checks of a record template: unique keys, known types, options for selects, sane ranges. */
export function validateTemplate(sections: Section[]): Issue[] {
  const issues: Issue[] = [];
  if (!sections.length) issues.push({ path: 'sections', message: 'La plantilla necesita al menos una sección' });
  const seenSections = new Set<string>();
  const seenFields = new Set<string>();
  sections.forEach((s, i) => {
    if (!KEY.test(s.key)) issues.push({ path: `sections.${i}.key`, message: 'Clave inválida (minúsculas, números y _)' });
    if (seenSections.has(s.key)) issues.push({ path: `sections.${i}.key`, message: `Sección repetida: ${s.key}` });
    seenSections.add(s.key);
    if (!s.fields.length) issues.push({ path: `sections.${i}.fields`, message: `La sección ${s.title} no tiene campos` });
    s.fields.forEach((f, j) => {
      const path = `sections.${i}.fields.${j}`;
      if (!KEY.test(f.key)) issues.push({ path: `${path}.key`, message: 'Clave inválida (minúsculas, números y _)' });
      if (seenFields.has(f.key)) issues.push({ path: `${path}.key`, message: `Campo repetido: ${f.key}` });
      seenFields.add(f.key);
      if (!FIELD_TYPES.includes(f.type)) issues.push({ path: `${path}.type`, message: `Tipo desconocido: ${f.type}` });
      if (f.type === 'select' && !f.options?.length) issues.push({ path: `${path}.options`, message: `${f.label}: indique las opciones` });
      if (f.min != null && f.max != null && f.min > f.max) issues.push({ path: `${path}.min`, message: `${f.label}: mínimo mayor que máximo` });
    });
  });
  return issues;
}

const empty = (v: unknown) => v === undefined || v === null || v === '' || (typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every(empty));
const DEC = /^[+-]?\d{1,3}(\.\d{1,2})?$/;

/** Optical values: sphere/cylinder in quarter diopters, axis 0–180 (required with a cylinder), addition 0.25–4. */
export function validateEye(eye: EyeRx | undefined, path: string): Issue[] {
  const issues: Issue[] = [];
  if (!eye) return issues;
  const quarter = (v: string | null | undefined, key: string, min: number, max: number) => {
    if (v == null || v === '') return;
    if (!DEC.test(String(v))) { issues.push({ path: `${path}.${key}`, message: 'Número inválido' }); return; }
    const n = Number(v);
    if (n < min || n > max) issues.push({ path: `${path}.${key}`, message: `Fuera de rango (${min} a ${max})` });
    else if (Math.abs(n * 4 - Math.round(n * 4)) > 1e-9) issues.push({ path: `${path}.${key}`, message: 'Use pasos de 0,25' });
  };
  quarter(eye.sphere, 'sphere', -30, 30);
  quarter(eye.cylinder, 'cylinder', -10, 10);
  quarter(eye.add, 'add', 0, 4);
  if (eye.axis != null && eye.axis !== '') {
    const a = Number(eye.axis);
    if (!Number.isInteger(a) || a < 0 || a > 180) issues.push({ path: `${path}.axis`, message: 'Eje entre 0 y 180' });
  } else if (eye.cylinder != null && eye.cylinder !== '' && Number(eye.cylinder) !== 0) {
    issues.push({ path: `${path}.axis`, message: 'Con cilindro se requiere el eje' });
  }
  return issues;
}

export function validateRefraction(rx: OpticalRx | undefined | null, path: string): Issue[] {
  if (!rx) return [];
  const issues = [...validateEye(rx.od, `${path}.od`), ...validateEye(rx.oi, `${path}.oi`)];
  if (rx.pd != null && rx.pd !== '' && !(Number(rx.pd) >= 40 && Number(rx.pd) <= 80)) issues.push({ path: `${path}.pd`, message: 'Distancia pupilar entre 40 y 80 mm' });
  return issues;
}

const VITALS: Record<string, [number, number]> = { weight: [0.5, 400], height: [20, 250], systolic: [40, 300], diastolic: [20, 200], heartRate: [20, 250], temperature: [30, 45], spo2: [50, 100] };

/**
 * Checks encounter values against the template. Drafts may be incomplete; `final` (signing) also enforces required fields.
 * Unknown keys are rejected so a record never holds data its template does not describe.
 */
export function validateValues(sections: Section[], values: Record<string, unknown>, opts: { final: boolean }): Issue[] {
  const issues: Issue[] = [];
  const fields = new Map<string, FieldDef>(sections.flatMap((s) => s.fields.map((f) => [f.key, f] as const)));
  for (const k of Object.keys(values)) if (!fields.has(k)) issues.push({ path: `values.${k}`, message: 'Campo que no está en la plantilla' });
  for (const f of fields.values()) {
    const v = values[f.key];
    const path = `values.${f.key}`;
    if (empty(v)) {
      if (opts.final && f.required) issues.push({ path, message: `${f.label} es obligatorio` });
      continue;
    }
    switch (f.type) {
      case 'number': {
        const n = Number(v);
        if (typeof v === 'boolean' || !Number.isFinite(n)) issues.push({ path, message: `${f.label}: número inválido` });
        else if ((f.min != null && n < f.min) || (f.max != null && n > f.max)) issues.push({ path, message: `${f.label}: fuera de rango (${f.min ?? '−∞'} a ${f.max ?? '∞'})` });
        break;
      }
      case 'select': if (!f.options?.includes(String(v))) issues.push({ path, message: `${f.label}: opción no válida` }); break;
      case 'boolean': if (typeof v !== 'boolean') issues.push({ path, message: `${f.label}: debe ser sí o no` }); break;
      case 'date': if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) issues.push({ path, message: `${f.label}: fecha inválida` }); break;
      case 'text': case 'textarea': if (typeof v !== 'string' || v.length > 10_000) issues.push({ path, message: `${f.label}: texto inválido` }); break;
      case 'refraction': issues.push(...validateRefraction(v as OpticalRx, path)); break;
      case 'vitals': {
        if (typeof v !== 'object' || Array.isArray(v)) { issues.push({ path, message: `${f.label}: formato inválido` }); break; }
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
          if (empty(x)) continue;
          const range = VITALS[k];
          if (!range) issues.push({ path: `${path}.${k}`, message: 'Signo vital desconocido' });
          else if (!(Number(x) >= range[0] && Number(x) <= range[1])) issues.push({ path: `${path}.${k}`, message: `Fuera de rango (${range[0]} a ${range[1]})` });
        }
        break;
      }
    }
  }
  return issues;
}

/** Numeric series of an encounter (numbers, vitals and refraction spheres) for the measurements chart. */
export function numericValues(sections: Section[], values: Record<string, unknown>): Array<{ key: string; label: string; unit: string | null; value: number }> {
  const out: Array<{ key: string; label: string; unit: string | null; value: number }> = [];
  for (const f of sections.flatMap((s) => s.fields)) {
    const v = values[f.key];
    if (empty(v)) continue;
    if (f.type === 'number' && Number.isFinite(Number(v))) out.push({ key: f.key, label: f.label, unit: f.unit ?? null, value: Number(v) });
    if (f.type === 'vitals') {
      const labels: Record<string, [string, string]> = { weight: ['Peso', 'kg'], height: ['Talla', 'cm'], systolic: ['Presión sistólica', 'mmHg'], diastolic: ['Presión diastólica', 'mmHg'],
        heartRate: ['Frecuencia cardiaca', 'lpm'], temperature: ['Temperatura', '°C'], spo2: ['Saturación', '%'] };
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!empty(x) && labels[k]) out.push({ key: `${f.key}.${k}`, label: labels[k][0], unit: labels[k][1], value: Number(x) });
    }
    if (f.type === 'refraction') {
      const rx = v as OpticalRx;
      for (const eye of ['od', 'oi'] as const) {
        const sph = rx[eye]?.sphere;
        if (sph != null && sph !== '') out.push({ key: `${f.key}.${eye}.sphere`, label: `Esfera ${eye.toUpperCase()}`, unit: 'D', value: Number(sph) });
      }
    }
  }
  return out;
}
