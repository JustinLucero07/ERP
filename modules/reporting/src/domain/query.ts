import { type SQL, sql } from 'drizzle-orm';
import type { DatasetDef, DatasetField } from '@erp/module-sdk';

export type FilterOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'between' | 'in' | 'empty' | 'not_empty' | 'period';
export type Bucket = 'day' | 'month' | 'quarter' | 'year';
export type Measure = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'distinct';
export type Period = 'today' | 'this_week' | 'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'last_year' | 'last_7_days' | 'last_30_days';
export interface ReportDefinition {
  dataset: string;
  /** fields listed when the report does not group */
  columns: string[];
  filters: Array<{ field: string; op: FilterOp; value?: unknown; value2?: unknown }>;
  groupBy: Array<{ field: string; bucket?: Bucket }>;
  measures: Array<{ field: string; fn: Measure }>;
  sort?: Array<{ key: string; dir: 'asc' | 'desc' }>;
  limit?: number;
  /** without grouping: one row with the measures over every matching record (instead of listing columns) */
  totalsOnly?: boolean;
}
export interface OutputColumn { key: string; label: string; type: DatasetField['type'] }

export class ReportError extends Error {}
const MEASURE_LABEL: Record<Measure, string> = { sum: 'Total', avg: 'Promedio', min: 'Mínimo', max: 'Máximo', count: 'Cantidad', distinct: 'Cantidad de' };
const BUCKET_FMT: Record<Bucket, string> = { day: 'YYYY-MM-DD', month: 'YYYY-MM', quarter: 'YYYY-"T"Q', year: 'YYYY' };
const BUCKET_LABEL: Record<Bucket, string> = { day: 'día', month: 'mes', quarter: 'trimestre', year: 'año' };

const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const monthStart = (d: string, offset = 0) => { const x = new Date(`${d.slice(0, 7)}-01T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + offset); return x.toISOString().slice(0, 10); };

/** Concrete [from, to] (inclusive) of a relative period at `today`. */
export function periodRange(p: Period, today: string): [string, string] {
  switch (p) {
    case 'today': return [today, today];
    case 'this_week': { const w = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; return [addDays(today, -w), addDays(today, 6 - w)]; }
    case 'this_month': return [monthStart(today), addDays(monthStart(today, 1), -1)];
    case 'last_month': return [monthStart(today, -1), addDays(monthStart(today), -1)];
    case 'this_quarter': { const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1; const s = `${today.slice(0, 4)}-${String(q).padStart(2, '0')}-01`; return [s, addDays(monthStart(s, 3), -1)]; }
    case 'this_year': return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
    case 'last_year': { const y = Number(today.slice(0, 4)) - 1; return [`${y}-01-01`, `${y}-12-31`]; }
    case 'last_7_days': return [addDays(today, -6), today];
    case 'last_30_days': return [addDays(today, -29), today];
    default: throw new ReportError(`Período desconocido: ${String(p)}`);
  }
}

/**
 * Builds the report SQL over a dataset. Only field keys declared by the dataset are accepted (they become quoted identifiers);
 * every user value is a bound parameter. The dataset SELECT is written by its module and wrapped as a subquery.
 */
export function buildQuery(ds: DatasetDef, def: ReportDefinition, opts: { today: string; maxLimit: number }): { query: SQL; columns: OutputColumn[] } {
  const field = (key: string) => {
    const f = ds.fields.find((x) => x.key === key);
    if (!f) throw new ReportError(`El campo "${key}" no existe en la fuente ${ds.label}`);
    return f;
  };
  const col = (key: string) => sql.raw(`d."${field(key).key}"`);
  const where: SQL[] = [];
  for (const f of def.filters) {
    const fd = field(f.field);
    const c = col(f.field);
    switch (f.op) {
      case 'eq': where.push(fd.type === 'text' ? sql`lower(${c}::text) = lower(${String(f.value)})` : sql`${c} = ${f.value}`); break;
      case 'ne': where.push(sql`${c} is distinct from ${f.value}`); break;
      case 'gt': where.push(sql`${c} > ${f.value}`); break;
      case 'gte': where.push(sql`${c} >= ${f.value}`); break;
      case 'lt': where.push(sql`${c} < ${f.value}`); break;
      case 'lte': where.push(sql`${c} <= ${f.value}`); break;
      case 'contains': where.push(sql`${c}::text ilike ${`%${String(f.value ?? '').replace(/[\\%_]/g, (x) => `\\${x}`)}%`}`); break;
      case 'between': where.push(sql`${c} between ${f.value} and ${f.value2}`); break;
      case 'in': {
        const list = (Array.isArray(f.value) ? f.value : String(f.value ?? '').split(',')).map((v) => String(v).trim()).filter(Boolean);
        if (!list.length) throw new ReportError(`Indique los valores del filtro ${fd.label}`);
        where.push(sql`${c}::text in (${sql.join(list.map((v) => sql`${v}`), sql`, `)})`);
        break;
      }
      case 'empty': where.push(sql`(${c} is null or ${c}::text = '')`); break;
      case 'not_empty': where.push(sql`(${c} is not null and ${c}::text <> '')`); break;
      case 'period': {
        if (fd.type !== 'date') throw new ReportError(`${fd.label} no es una fecha`);
        const [from, to] = periodRange(f.value as Period, opts.today);
        where.push(sql`${c} between ${from} and ${to}`);
        break;
      }
      default: throw new ReportError(`Operador desconocido: ${String(f.op)}`);
    }
  }
  const columns: OutputColumn[] = [];
  const select: SQL[] = [];
  const groupExprs: SQL[] = [];
  // grouped, or (totalsOnly) a single row of grand totals without grouping
  if (def.groupBy.length || (def.totalsOnly && def.measures.length)) {
    for (const g of def.groupBy) {
      const fd = field(g.field);
      if (g.bucket && fd.type !== 'date') throw new ReportError(`Solo las fechas se agrupan por ${BUCKET_LABEL[g.bucket]}`);
      const key = g.bucket ? `${fd.key}_${g.bucket}` : fd.key;
      // bucket and format come from fixed lists, so they are literals: the GROUP BY must match the SELECT expression exactly
      const expr = g.bucket ? sql`to_char(date_trunc('${sql.raw(g.bucket)}', ${col(fd.key)}), '${sql.raw(BUCKET_FMT[g.bucket])}')` : col(fd.key);
      select.push(sql`${expr} as ${sql.raw(`"${key}"`)}`);
      groupExprs.push(sql.raw(String(groupExprs.length + 1)));   // by position
      columns.push({ key, label: g.bucket ? `${fd.label} (${BUCKET_LABEL[g.bucket]})` : fd.label, type: g.bucket ? 'text' : fd.type });
    }
    const measures = def.measures.length ? def.measures : [{ field: '*', fn: 'count' as const }];
    for (const m of measures) {
      if (m.fn === 'count') {
        select.push(sql`count(*)::int as "count"`);
        if (!columns.some((c) => c.key === 'count')) columns.push({ key: 'count', label: 'Cantidad de registros', type: 'number' });
        continue;
      }
      const fd = field(m.field);
      if (m.fn === 'distinct') {
        const key = `distinct_${fd.key}`;
        select.push(sql`count(distinct ${col(fd.key)})::int as ${sql.raw(`"${key}"`)}`);
        columns.push({ key, label: `${MEASURE_LABEL.distinct} ${fd.label.toLowerCase()}`, type: 'number' });
        continue;
      }
      if (!['number', 'money'].includes(fd.type) && m.fn !== 'min' && m.fn !== 'max') throw new ReportError(`${fd.label} no es numérico`);
      const key = `${m.fn}_${fd.key}`;
      select.push(sql`${sql.raw(m.fn)}(${col(fd.key)}) as ${sql.raw(`"${key}"`)}`);
      columns.push({ key, label: `${MEASURE_LABEL[m.fn]} ${fd.label.toLowerCase()}`, type: fd.type });
    }
  } else {
    const keys = def.columns.length ? def.columns : ds.fields.map((f) => f.key);
    for (const k of keys) {
      const fd = field(k);
      select.push(sql`${col(k)} as ${sql.raw(`"${fd.key}"`)}`);
      columns.push({ key: fd.key, label: fd.label, type: fd.type });
    }
  }
  const order: SQL[] = [];
  for (const s of def.sort ?? []) {
    if (!columns.some((c) => c.key === s.key)) throw new ReportError(`No se puede ordenar por "${s.key}": no es una columna del reporte`);
    order.push(sql.raw(`"${s.key}" ${s.dir === 'desc' ? 'desc' : 'asc'} nulls last`));
  }
  if (!order.length && def.groupBy.length) order.push(sql.raw('1 asc'));
  const limit = Math.min(Math.max(1, def.limit ?? opts.maxLimit), opts.maxLimit);
  const query = sql`select ${sql.join(select, sql`, `)} from (${sql.raw(ds.sql)}) as d`
    .append(where.length ? sql` where ${sql.join(where, sql` and `)}` : sql``)
    .append(groupExprs.length ? sql` group by ${sql.join(groupExprs, sql`, `)}` : sql``)
    .append(order.length ? sql` order by ${sql.join(order, sql`, `)}` : sql``)
    .append(sql` limit ${sql.raw(String(limit))}`);
  return { query, columns };
}

/** Grand totals of the summable columns (sums and counts; averages, minimums and maximums are not added up). */
export function totals(columns: OutputColumn[], rows: Array<Record<string, unknown>>, def: ReportDefinition): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const c of columns) {
    const aggregated = def.groupBy.length > 0 || Boolean(def.totalsOnly && def.measures.length);
    const summable = aggregated ? c.key === 'count' || c.key.startsWith('sum_') : c.type === 'money' || c.type === 'number';
    if (!summable) continue;
    out[c.key] = rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0).toFixed(c.type === 'money' || c.key.startsWith('sum_') ? 2 : 0);
  }
  return Object.keys(out).length ? out : null;
}
