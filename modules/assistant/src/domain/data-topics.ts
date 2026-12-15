import type { DatasetAssistant } from '@erp/module-sdk';
import type { ReportDatasetInfo } from '@erp/reporting/contracts';

/**
 * Data topics of the assistant. A small model is bad at building queries (source, measures, grouping, dates), so it only
 * picks a topic, a period in plain words, an optional grouping and an optional search text; everything else — the
 * dates, the sums, the labels (with or without VAT) and the written summary — is computed here, deterministically.
 */
export interface Topic {
  name: string;
  description: string;
  dataset: string;
  label: string;
  dateField?: string;
  fields: ReportDatasetInfo['fields'];
  measures: Array<{ field: string; label: string; total?: boolean }>;
  row: string[];
  defaultGroup?: string;
  documents: { field: string; label: string };
  groups: Record<string, string>;
  search: string[];
  snapshot: boolean;
  list: string[];
}

export const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_\s]+/g, ' ').trim();

/** Topics of the datasets the user can read: the module's hint, or one derived from the fields. */
export function topicsFrom(datasets: ReportDatasetInfo[]): Topic[] {
  return datasets.map((d) => {
    const h: DatasetAssistant | undefined = d.assistant;
    const text = d.fields.filter((f) => f.type === 'text');
    const measures = h?.measures ?? d.fields.filter((f) => (f.type === 'money' || f.type === 'number') && !/price|avg|unit|rate|pct|precio|promedio/i.test(`${f.key} ${f.label}`)).map((f) => ({ field: f.key, label: f.label }));
    return {
      name: norm(h?.topic ?? d.label), description: h?.description ?? d.description ?? d.label, dataset: d.code, label: d.label, dateField: d.dateField, fields: d.fields,
      measures, row: h?.row ?? measures.slice(0, 1).map((m) => m.field), defaultGroup: h?.defaultGroup,
      documents: h?.documents ?? { field: '*', label: 'registros' },
      groups: h?.groups ?? Object.fromEntries([...text.map((f) => [norm(f.label).replace(/ /g, '_'), f.key]), ...(d.dateField ? [['mes', d.dateField]] : [])]),
      search: h?.search ?? text.map((f) => f.key),
      snapshot: h?.snapshot ?? !d.dateField,
      list: h?.list ?? [],
    };
  });
}

const SYNONYMS: Record<string, string> = {
  venta: 'ventas', facturas: 'ventas', facturacion: 'ventas', ingresos: 'ventas', vendido: 'ventas',
  compra: 'compras', proveedores: 'compras', gastos: 'compras',
  'cuentas por cobrar': 'cartera', cobrar: 'cartera', deudas: 'cartera', saldos: 'cartera', cobranza: 'cartera',
  stock: 'existencias', inventario: 'existencias', bodega: 'existencias',
  producto: 'productos', servicios: 'productos', catalogo: 'productos', articulos: 'productos',
  sueldos: 'nomina', roles: 'nomina', empleados: 'nomina', 'roles de pago': 'nomina',
  movimientos: 'kardex', asientos: 'contabilidad', contable: 'contabilidad',
};

export function resolveTopic(topics: Topic[], tema: unknown): Topic | undefined {
  const t = norm(tema);
  if (!t) return undefined;
  const target = SYNONYMS[t] ?? t;
  return topics.find((x) => x.name === target) ?? topics.find((x) => x.dataset === String(tema))
    ?? topics.find((x) => x.name.startsWith(target) || target.startsWith(x.name))
    ?? topics.find((x) => x.name.includes(target) || target.includes(x.name) || norm(x.label).includes(target));
}

/** Grouping field: by the topic's names, then by field label or key. */
export function resolveGroup(t: Topic, by: unknown): { field: string; name: string } | undefined {
  const b = norm(by);
  if (!b || b === 'nada' || b === 'ninguno' || b === 'total') return undefined;
  for (const [name, field] of Object.entries(t.groups)) if (norm(name) === b || norm(name) === b.replace(/s$/, '') || norm(name).replace(/s$/, '') === b) return { field, name: norm(name) };
  const f = t.fields.find((x) => norm(x.label) === b || norm(x.key) === b) ?? t.fields.find((x) => x.type === 'text' && norm(x.label).includes(b));
  return f ? { field: f.key, name: norm(f.label) } : undefined;
}

// ---------- periods ----------
export const PERIODS = ['hoy', 'esta_semana', 'este_mes', 'mes_pasado', 'este_trimestre', 'este_anio', 'anio_pasado', 'ultimos_7_dias', 'ultimos_30_dias', 'todo'] as const;
const PERIOD_LABEL: Record<(typeof PERIODS)[number], string> = {
  hoy: 'hoy', esta_semana: 'esta semana', este_mes: 'este mes', mes_pasado: 'el mes pasado', este_trimestre: 'este trimestre', este_anio: 'este año',
  anio_pasado: 'el año pasado', ultimos_7_dias: 'los últimos 7 días', ultimos_30_dias: 'los últimos 30 días', todo: 'todo el historial',
};
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const monthStart = (d: string, offset = 0) => { const x = new Date(`${d.slice(0, 7)}-01T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + offset); return x.toISOString().slice(0, 10); };
const monthEnd = (d: string) => addDays(monthStart(d, 1), -1);
export const fmtDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export interface Period { from: string; to: string; label: string }

function enumPeriod(p: string, today: string): Period | undefined {
  const k = norm(p).replace(/ /g, '_').replace(/ano/g, 'anio') as (typeof PERIODS)[number];
  const r = ((): [string, string] | undefined => {
    switch (k) {
      case 'hoy': return [today, today];
      case 'esta_semana': { const w = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; return [addDays(today, -w), addDays(today, 6 - w)]; }
      case 'este_mes': return [monthStart(today), monthEnd(today)];
      case 'mes_pasado': return [monthStart(today, -1), addDays(monthStart(today), -1)];
      case 'este_trimestre': { const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1; const s = `${today.slice(0, 4)}-${String(q).padStart(2, '0')}-01`; return [s, addDays(monthStart(s, 3), -1)]; }
      case 'este_anio': return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
      case 'anio_pasado': { const y = Number(today.slice(0, 4)) - 1; return [`${y}-01-01`, `${y}-12-31`]; }
      case 'ultimos_7_dias': return [addDays(today, -6), today];
      case 'ultimos_30_dias': return [addDays(today, -29), today];
      case 'todo': return ['1900-01-01', '2999-12-31'];
      default: return undefined;
    }
  })();
  return r ? { from: r[0], to: r[1], label: PERIOD_LABEL[k] } : undefined;
}

/** A month in words or numbers: "2026-11", "11/2026", "noviembre", "noviembre de 2025". Without a year: the latest one not in the future. */
export function parseMonth(v: unknown, today: string): Period | undefined {
  const s = norm(v);
  if (!s) return undefined;
  let y: number | undefined; let m: number | undefined;
  const iso = /^(\d{4})-(\d{1,2})$/.exec(s) ?? undefined;
  const slash = /^(\d{1,2})[/-](\d{4})$/.exec(s) ?? undefined;
  if (iso) { y = Number(iso[1]); m = Number(iso[2]); } else if (slash) { m = Number(slash[1]); y = Number(slash[2]); } else {
    const w = s.replace('setiembre', 'septiembre').split(' ')[0]!;
    let i = MONTHS.findIndex((name) => name === w || (w.length >= 3 && name.startsWith(w)));
    if (i < 0) i = MONTHS.findIndex((name) => s.includes(name));
    if (i < 0) return undefined;
    m = i + 1;
    const yy = /(\d{4})/.exec(s);
    y = yy ? Number(yy[1]) : Number(today.slice(0, 4)) - (m > Number(today.slice(5, 7)) ? 1 : 0);
  }
  if (!m || m < 1 || m > 12 || !y) return undefined;
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  return { from, to: monthEnd(from), label: `${MONTHS[m - 1]} ${y}` };
}

const parseDate = (v: unknown): string | undefined => {
  const s = String(v ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) return s;
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  return dmy ? `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}` : undefined;
};

/**
 * The period asked for: explicit dates, then a month, then a named period. Snapshot topics (balances, stock, catalog)
 * are not filtered unless asked; the others default to the current year.
 */
export function resolvePeriod(a: Record<string, unknown>, today: string, snapshot: boolean): Period | null | { error: string } {
  const from = parseDate(a.desde); const to = parseDate(a.hasta);
  if (from || to) {
    const f = from ?? '1900-01-01'; const t = to ?? today;
    if (f > t) return { error: 'La fecha «desde» es posterior a «hasta».' };
    return { from: f, to: t, label: from && to ? `del ${fmtDate(f)} al ${fmtDate(t)}` : from ? `desde el ${fmtDate(f)}` : `hasta el ${fmtDate(t)}` };
  }
  const month = parseMonth(a.mes, today);
  if (month) return month;
  // balances, stock and catalogs are "as of today": a relative period ("hoy", "este_mes") does not filter them
  if (a.periodo !== undefined && a.periodo !== null && a.periodo !== '' && !(snapshot && enumPeriod(String(a.periodo), today))) {
    const p = enumPeriod(String(a.periodo), today) ?? parseMonth(a.periodo, today);
    if (p) return p;
    if (!snapshot) return { error: `No entiendo el período «${String(a.periodo)}». Use uno de: ${PERIODS.join(', ')}, o «mes» (por ejemplo «noviembre» o «2026-11»).` };
  }
  return snapshot ? null : enumPeriod('este_anio', today)!;
}

// ---------- formatting ----------
const money = new Intl.NumberFormat('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 2 });
export const fmtMoney = (v: unknown) => { const n = Number(v ?? 0); return `${n < 0 ? '-' : ''}$${money.format(Math.abs(n))}`; };
export const fmtNumber = (v: unknown) => number.format(Number(v ?? 0));

export function fmtValue(t: Topic, field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const f = t.fields.find((x) => x.key === field);
  if (f?.type === 'money') return fmtMoney(v);
  if (f?.type === 'number') return fmtNumber(v);
  if (f?.type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? fmtDate(String(v)) : String(v);
  return String(v);
}

const measureKey = (field: string) => `sum_${field}`;
export const documentsKey = (t: Topic) => (t.documents.field === '*' ? 'count' : `distinct_${t.documents.field}`);

/** Measures of every query of a topic: its sums, its document count and the record count. */
export function topicMeasures(t: Topic): Array<{ field: string; fn: 'sum' | 'count' | 'distinct' }> {
  return [
    ...t.measures.map((m) => ({ field: m.field, fn: 'sum' as const })),
    ...(t.documents.field === '*' ? [] : [{ field: t.documents.field, fn: 'distinct' as const }]),
    { field: '*', fn: 'count' as const },
  ];
}

/** The written answer: title with the period, totals, and the groups or the list. Spanish markdown, figures pre-formatted. */
export function summarize(input: {
  topic: Topic; period: Period | null; today: string; search?: { text: string; field: string } | null;
  totals: Record<string, unknown>; group?: { name: string; field: string; date: boolean; rows: Array<Record<string, unknown>>; more: boolean } | null;
  list?: { rows: Array<Record<string, unknown>>; more: boolean } | null;
}): string {
  const { topic: t, period, totals } = input;
  const title = t.name.charAt(0).toUpperCase() + t.name.slice(1);
  const when = period ? (period.label === 'todo el historial' ? 'todo el historial' : `${period.label} (${fmtDate(period.from)} al ${fmtDate(period.to)})`) : `al ${fmtDate(input.today)}`;
  const searchLabel = input.search ? ` · ${t.fields.find((f) => f.key === input.search!.field)?.label.toLowerCase() ?? 'búsqueda'}: «${input.search.text}»` : '';
  const out = [`**${title} — ${when}${searchLabel}**`];
  const count = Number(totals.count ?? 0);
  if (!count) {
    out.push('', `No hay registros${input.search ? ` que coincidan con «${input.search.text}»` : ''} en este período.`);
    return out.join('\n');
  }
  out.push('');
  for (const m of t.measures) if (m.total !== false) out.push(`- ${m.label}: ${fmtValue(t, m.field, totals[measureKey(m.field)])}`);
  out.push(`- ${cap(t.documents.label)}: ${fmtNumber(totals[documentsKey(t)])}`);
  const main = t.measures[0];
  if (input.group) {
    const g = input.group;
    const gKey = g.date ? `${g.field}_month` : g.field;
    out.push('', `Por ${g.name}${main && !g.date ? ` (de mayor a menor ${main.label.toLowerCase()})` : ''}:`);
    g.rows.forEach((r, i) => {
      const key = g.date ? monthLabel(String(r[gKey] ?? '')) : (r[gKey] === null || r[gKey] === undefined || r[gKey] === '' ? '(sin dato)' : fmtValue(t, g.field, r[gKey]));
      const labelled = t.row.length > 1;
      const figures = [
        ...t.row.map((f) => {
          const v = fmtValue(t, f, r[measureKey(f)]);
          return labelled ? `${(t.measures.find((m) => m.field === f)?.label ?? f).toLowerCase()} ${v}` : v;
        }),
        ...(g.field === t.documents.field ? [] : [`${fmtNumber(r[documentsKey(t)])} ${t.documents.label}`]),
      ];
      out.push(`${i + 1}. ${key}: ${figures.join(' · ')}`);
    });
    if (g.more) out.push(`(hay más; se muestran los primeros ${g.rows.length})`);
  } else if (input.list) {
    out.push('');
    input.list.rows.forEach((r, i) => {
      const [first, second, ...rest] = t.list;
      const head = [first, second].filter(Boolean).map((k) => fmtValue(t, k!, r[k!])).join(' · ');
      const tail = rest.map((k) => `${t.fields.find((f) => f.key === k)?.label ?? k}: ${fmtValue(t, k, r[k])}`).join(' · ');
      out.push(`${i + 1}. ${head}${tail ? ` — ${tail}` : ''}`);
    });
    if (input.list.more) out.push(`(hay más; se muestran los primeros ${input.list.rows.length})`);
  }
  return out.join('\n');
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const monthLabel = (ym: string) => { const m = /^(\d{4})-(\d{2})$/.exec(ym); return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ym || '(sin fecha)'; };
