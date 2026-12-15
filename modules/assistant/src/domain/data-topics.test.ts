import { describe, expect, it } from 'vitest';
import type { ReportDatasetInfo } from '@erp/reporting/contracts';
import { fmtMoney, parseMonth, resolveGroup, resolvePeriod, resolveTopic, summarize, topicMeasures, topicsFrom } from './data-topics.js';
import { guardAnswer, leaksInternals, otherCompanyMentioned } from './prompt.js';

const SALES: ReportDatasetInfo = {
  code: 'sales.invoice_lines', label: 'Ventas (detalle por producto)', module: 'sales', dateField: 'date',
  fields: [{ key: 'date', label: 'Fecha', type: 'date' }, { key: 'number', label: 'Factura', type: 'text' }, { key: 'customer', label: 'Cliente', type: 'text' },
    { key: 'product', label: 'Producto', type: 'text' }, { key: 'unitPrice', label: 'Precio unitario', type: 'money' }, { key: 'subtotal', label: 'Subtotal', type: 'money' },
    { key: 'tax', label: 'Impuestos', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'qty', label: 'Cantidad', type: 'number' }],
  assistant: {
    topic: 'ventas', description: 'Ventas facturadas', measures: [{ field: 'subtotal', label: 'Ventas sin IVA' }, { field: 'tax', label: 'IVA' }, { field: 'total', label: 'Total facturado con IVA' }],
    documents: { field: 'number', label: 'facturas' }, groups: { cliente: 'customer', producto: 'product', mes: 'date' }, search: ['customer', 'product', 'number'],
  },
};
const STOCK: ReportDatasetInfo = {
  code: 'inventory.stock', label: 'Existencias valorizadas', module: 'inventory',
  fields: [{ key: 'product', label: 'Producto', type: 'text' }, { key: 'qty', label: 'Cantidad', type: 'number' }, { key: 'avgCost', label: 'Costo promedio', type: 'money' }, { key: 'value', label: 'Valor', type: 'money' }],
};
const TODAY = '2026-12-15';

describe('assistant data topics', () => {
  const [sales, stock] = topicsFrom([SALES, STOCK]);

  it('uses the module hint, or derives a topic (never summing per-unit costs; snapshot without a date)', () => {
    expect(sales).toMatchObject({ name: 'ventas', dataset: 'sales.invoice_lines', snapshot: false, documents: { field: 'number' } });
    expect(stock).toMatchObject({ name: 'existencias valorizadas', snapshot: true, documents: { field: '*', label: 'registros' } });
    expect(stock!.measures.map((m) => m.field)).toEqual(['qty', 'value']);
    expect(topicMeasures(sales!)).toEqual([{ field: 'subtotal', fn: 'sum' }, { field: 'tax', fn: 'sum' }, { field: 'total', fn: 'sum' }, { field: 'number', fn: 'distinct' }, { field: '*', fn: 'count' }]);
  });

  it('resolves topics and groupings from loose words', () => {
    const topics = [sales!, stock!];
    expect(resolveTopic(topics, 'Ventas')?.name).toBe('ventas');
    expect(resolveTopic(topics, 'facturas')?.name).toBe('ventas');
    expect(resolveTopic(topics, 'existencias')?.dataset).toBe('inventory.stock');
    expect(resolveTopic(topics, 'stock')?.dataset).toBe('inventory.stock');
    expect(resolveTopic(topics, 'nómina')).toBeUndefined();
    expect(resolveGroup(sales!, 'clientes')).toEqual({ field: 'customer', name: 'cliente' });
    expect(resolveGroup(sales!, 'Producto')).toEqual({ field: 'product', name: 'producto' });
    expect(resolveGroup(sales!, 'nada')).toBeUndefined();
  });

  it('periods: named, months in words or numbers, explicit dates; snapshots unfiltered; this year by default', () => {
    expect(resolvePeriod({ periodo: 'este_mes' }, TODAY, false)).toEqual({ from: '2026-12-01', to: '2026-12-31', label: 'este mes' });
    expect(resolvePeriod({ periodo: 'este año' }, TODAY, false)).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
    expect(resolvePeriod({ periodo: 'mes_pasado' }, TODAY, false)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(resolvePeriod({}, TODAY, false)).toMatchObject({ label: 'este año' });
    expect(resolvePeriod({}, TODAY, true)).toBeNull();
    expect(resolvePeriod({ periodo: 'hoy' }, TODAY, true)).toBeNull(); // receivables "today" = current balances, not due today
    expect(resolvePeriod({ mes: 'diciembre' }, TODAY, true)).toMatchObject({ from: '2026-12-01' });
    expect(resolvePeriod({ mes: 'noviembre' }, TODAY, false)).toEqual({ from: '2026-11-01', to: '2026-11-30', label: 'noviembre 2026' });
    expect(parseMonth('2025-02', TODAY)).toMatchObject({ from: '2025-02-01', to: '2025-02-28' });
    expect(parseMonth('setiembre', '2026-03-10')).toMatchObject({ from: '2025-09-01' }); // not in the future
    expect(resolvePeriod({ periodo: 'octubre' }, TODAY, false)).toMatchObject({ from: '2026-10-01' });
    expect(resolvePeriod({ desde: '2026-12-01', hasta: '15/12/2026' }, TODAY, false)).toMatchObject({ from: '2026-12-01', to: '2026-12-15' });
    expect(resolvePeriod({ periodo: 'siempre jamás' }, TODAY, false)).toHaveProperty('error');
  });

  it('writes the summary with explicit labels, formatted figures and the groups', () => {
    const text = summarize({
      topic: sales!, period: resolvePeriod({ periodo: 'este_mes' }, TODAY, false) as never, today: TODAY,
      totals: { sum_subtotal: '25.2', sum_tax: '3.78', sum_total: '28.98', distinct_number: 2, count: 3 },
      group: { name: 'cliente', field: 'customer', date: false, more: false, rows: [{ customer: 'CONSUMIDOR FINAL', sum_subtotal: '25.2', distinct_number: 2 }] },
    });
    expect(text).toBe([
      '**Ventas — este mes (01/12/2026 al 31/12/2026)**', '',
      '- Ventas sin IVA: $25,20', '- IVA: $3,78', '- Total facturado con IVA: $28,98', '- Facturas: 2', '',
      'Por cliente (de mayor a menor ventas sin iva):', '1. CONSUMIDOR FINAL: $25,20 · 2 facturas',
    ].join('\n'));
    expect(summarize({ topic: stock!, period: null, today: TODAY, totals: { count: 0 } })).toContain('No hay registros');
    expect(fmtMoney(1388.67)).toBe('$1.388,67');
  });
});

describe('answer guard', () => {
  const computed = '**Ventas — este mes**\n\n- Ventas sin IVA: $25,20\n- Total facturado con IVA: $28,98';
  it('keeps an answer that carries the computed figures (in any number format)', () => {
    expect(guardAnswer('Este mes vendió $25.20 sin IVA ($28.98 con IVA).', computed)).toBeNull();
  });
  it('replaces answers that explain internals or drop the figures', () => {
    expect(guardAnswer('Para obtener el total consulta la fuente `sales.invoice_lines` agrupando por mes.', computed)).toBe(computed);
    expect(guardAnswer('Los resultados muestran registros individuales sin un total.', computed)).toBe(computed);
    expect(guardAnswer('Vendió $31,00.', computed)).toBe(computed);
    expect(guardAnswer('cualquier cosa', null)).toBeNull();
  });
  it('detects leaked internals', () => {
    expect(leaksInternals('Usa sales.invoice_lines con agrupar_por="date"')).toBe(true);
    expect(leaksInternals('Las ventas del mes son $28,98.')).toBe(false);
    expect(leaksInternals('Para obtener cifras, consulta el tema **"ventas"** con el periodo **"todo"**.')).toBe(true);
    expect(leaksInternals('¿Qué tema le interesa: ventas o compras?')).toBe(false);
  });
});

describe('other company in the question', () => {
  const current = { legalName: 'Demo Inmobiliaria Los Ceibos S.A.', tradeName: 'Inmobiliaria Los Ceibos' };
  const others = [{ legalName: 'Demo Química Industrial S.A.', tradeName: 'Demo Química' }, { legalName: 'Demo Óptica Visión Clara Cía. Ltda.', tradeName: null }];
  it('detects another company the user can open, by trade or legal name, ignoring accents and legal suffixes', () => {
    expect(otherCompanyMentioned('¿Cuánto vendimos en Demo Química?', current, others)).toBe('Demo Química');
    expect(otherCompanyMentioned('ventas de demo quimica industrial', current, others)).toBe('Demo Química');
    expect(otherCompanyMentioned('stock de demo optica vision clara', current, others)).toBe('Demo Óptica Visión Clara Cía. Ltda.');
  });
  it('the current company, or none, is answered normally', () => {
    expect(otherCompanyMentioned('que productos tengo en la inmobiliaria los ceibos', current, others)).toBeNull();
    expect(otherCompanyMentioned('¿Cuánto vendimos este mes?', current, others)).toBeNull();
    expect(otherCompanyMentioned('ventas de químicos', current, others)).toBeNull();
  });
});

describe('row measures and per-group-only figures', () => {
  const [stock] = topicsFrom([{ ...STOCK, assistant: { topic: 'existencias', description: 'Stock', measures: [{ field: 'value', label: 'Valor al costo' }, { field: 'qty', label: 'Cantidad', total: false }],
    row: ['qty', 'value'], defaultGroup: 'producto', documents: { field: 'product', label: 'productos' }, groups: { producto: 'product' }, snapshot: true } }]);
  it('units of different products are not added up; each row shows quantity and value', () => {
    const text = summarize({ topic: stock!, period: null, today: TODAY, totals: { sum_value: '1388.67', sum_qty: '1920.5', distinct_product: 2, count: 2 },
      group: { name: 'producto', field: 'product', date: false, more: false, rows: [{ product: 'Detergente', sum_qty: '120', sum_value: '900' }, { product: 'Soda', sum_qty: '1800.5', sum_value: '488.67' }] } });
    expect(text).toContain('- Valor al costo: $1.388,67');
    expect(text).not.toContain('1.920,5');
    expect(text).toContain('1. Detergente: cantidad 120 · valor al costo $900,00');
  });
});
