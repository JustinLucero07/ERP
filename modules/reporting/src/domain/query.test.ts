import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import type { DatasetDef } from '@erp/module-sdk';
import { buildQuery, periodRange, ReportError, totals } from './query.js';
import { nextRun } from './schedule.js';

const ds: DatasetDef = {
  code: 'sales.invoice_lines', label: 'Ventas', permission: 'sales.invoice.read', sql: 'select i.doc_date as "date", p.legal_name as "customer", l.subtotal as "subtotal" from x',
  fields: [{ key: 'date', label: 'Fecha', type: 'date' }, { key: 'customer', label: 'Cliente', type: 'text' }, { key: 'subtotal', label: 'Subtotal', type: 'money', aggregate: 'sum' }],
};
const pg = new PgDialect();
const run = (def: Parameters<typeof buildQuery>[1]) => pg.sqlToQuery(buildQuery(ds, def, { today: '2026-11-30', maxLimit: 1000 }).query);

describe('report query builder', () => {
  it('groups dates by month with sums and binds every user value as a parameter', () => {
    const q = run({ dataset: ds.code, columns: [], groupBy: [{ field: 'date', bucket: 'month' }], measures: [{ field: 'subtotal', fn: 'sum' }],
      filters: [{ field: 'customer', op: 'contains', value: "O'Brien%" }, { field: 'date', op: 'period', value: 'this_year' }], sort: [{ key: 'sum_subtotal', dir: 'desc' }] });
    expect(q.sql).toBe('select to_char(date_trunc(\'month\', d."date"), \'YYYY-MM\') as "date_month", sum(d."subtotal") as "sum_subtotal" from (select i.doc_date as "date", p.legal_name as "customer", l.subtotal as "subtotal" from x) as d'
      + ' where d."customer"::text ilike $1 and d."date" between $2 and $3 group by 1 order by "sum_subtotal" desc nulls last limit 1000');
    expect(q.params).toEqual(["%O'Brien\\%%", '2026-01-01', '2026-12-31']);
  });

  it('rejects fields that are not in the dataset (no SQL injection through keys)', () => {
    expect(() => run({ dataset: ds.code, columns: ['customer" from pg_user --'], filters: [], groupBy: [], measures: [] })).toThrow(ReportError);
    expect(() => run({ dataset: ds.code, columns: [], filters: [], groupBy: [{ field: 'customer', bucket: 'month' }], measures: [] })).toThrow('Solo las fechas');
    expect(() => run({ dataset: ds.code, columns: ['customer'], filters: [], groupBy: [], measures: [], sort: [{ key: 'subtotal', dir: 'asc' }] })).toThrow('No se puede ordenar');
  });

  it('totalsOnly: one row of grand totals, with distinct counts; without it, measures need a grouping', () => {
    const q = run({ dataset: ds.code, columns: [], filters: [], groupBy: [], measures: [{ field: 'subtotal', fn: 'sum' }, { field: 'customer', fn: 'distinct' }, { field: '*', fn: 'count' }], totalsOnly: true });
    expect(q.sql).toBe('select sum(d."subtotal") as "sum_subtotal", count(distinct d."customer")::int as "distinct_customer", count(*)::int as "count" from (select i.doc_date as "date", p.legal_name as "customer", l.subtotal as "subtotal" from x) as d limit 1000');
    // the report builder keeps measures after removing the last grouping: it still lists the columns
    expect(run({ dataset: ds.code, columns: ['customer'], filters: [], groupBy: [], measures: [{ field: 'subtotal', fn: 'sum' }] }).sql).toMatch(/^select d."customer" as "customer" from/);
  });

  it('caps the row limit', () => {
    expect(run({ dataset: ds.code, columns: ['customer'], filters: [], groupBy: [], measures: [], limit: 999_999 }).sql).toMatch(/limit 1000$/);
  });

  it('resolves relative periods', () => {
    expect(periodRange('last_month', '2026-03-15')).toEqual(['2026-02-01', '2026-02-28']);
    expect(periodRange('this_quarter', '2026-11-30')).toEqual(['2026-10-01', '2026-12-31']);
    expect(periodRange('this_week', '2026-11-30')).toEqual(['2026-11-30', '2026-12-06']);
  });

  it('adds up sums and counts only', () => {
    const t = totals([{ key: 'customer', label: 'Cliente', type: 'text' }, { key: 'sum_subtotal', label: 'Total', type: 'money' }, { key: 'count', label: 'N', type: 'number' }],
      [{ customer: 'A', sum_subtotal: '10.5', count: 2 }, { customer: 'B', sum_subtotal: '4', count: 1 }],
      { dataset: ds.code, columns: [], filters: [], groupBy: [{ field: 'customer' }], measures: [{ field: 'subtotal', fn: 'sum' }] });
    expect(t).toEqual({ sum_subtotal: '14.50', count: '3' });
  });
});

describe('scheduled report runs', () => {
  const tz = 'America/Guayaquil';
  it('computes the next daily, weekly and monthly run in the company time zone', () => {
    const after = new Date('2026-11-30T15:00:00Z');   // 10:00 local, Monday
    expect(nextRun({ frequency: 'daily', time: '08:00' }, after, tz).toISOString()).toBe('2026-12-01T13:00:00.000Z');
    expect(nextRun({ frequency: 'daily', time: '18:00' }, after, tz).toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(nextRun({ frequency: 'weekly', time: '07:30', weekday: 5 }, after, tz).toISOString()).toBe('2026-12-04T12:30:00.000Z');
    expect(nextRun({ frequency: 'monthly', time: '06:00', monthDay: 1 }, after, tz).toISOString()).toBe('2026-12-01T11:00:00.000Z');
  });
});
