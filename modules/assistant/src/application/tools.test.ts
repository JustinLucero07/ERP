import { describe, expect, it } from 'vitest';
import { buildQuery } from './tools.service.js';

const DS = {
  code: 'sales.invoice_lines', label: 'Ventas', module: 'sales', dateField: 'date',
  fields: [{ key: 'date', label: 'Fecha', type: 'date' }, { key: 'customer', label: 'Cliente', type: 'text' }, { key: 'unitPrice', label: 'Precio', type: 'money' },
    { key: 'total', label: 'Total', type: 'money' }, { key: 'qty', label: 'Cantidad', type: 'number' }],
};

describe('assistant data tool → report query', () => {
  it('groups by a field with the document total as default measure, period on the date field', () => {
    expect(buildQuery(DS, { fuente: 'sales.invoice_lines', agrupar_por: 'Cliente', periodo: 'this_year' })).toEqual({
      dataset: 'sales.invoice_lines', columns: [], filters: [{ field: 'date', op: 'period', value: 'this_year' }],
      groupBy: [{ field: 'customer' }], measures: [{ field: 'total', fn: 'sum' }, { field: 'qty', fn: 'sum' }], sort: [{ key: 'sum_total', dir: 'desc' }], limit: 15,
    });
  });
  it('detail rows, text filters by substring, limit capped at 50, unknown periods ignored', () => {
    const q = buildQuery(DS, { filtro_campo: 'customer', filtro_valor: 'López', limite: 500, periodo: 'forever' });
    expect(q).toMatchObject({ columns: ['date', 'customer', 'unitPrice', 'total', 'qty'], filters: [{ field: 'customer', op: 'contains', value: 'López' }], limit: 50 });
  });
  it('counts and monthly series', () => {
    expect(buildQuery(DS, { por_mes: true, medida: 'count' })).toMatchObject({ groupBy: [{ field: 'date', bucket: 'month' }], measures: [{ fn: 'count' }], sort: undefined });
  });

  it('stock: quantity and value, never the sum of average costs; explicit field wins', () => {
    const STOCK = { code: 'inventory.stock', label: 'Existencias', module: 'inventory', fields: [{ key: 'product', label: 'Producto', type: 'text' },
      { key: 'qty', label: 'Cantidad', type: 'number' }, { key: 'avgCost', label: 'Costo promedio', type: 'money' }, { key: 'value', label: 'Valor', type: 'money' }] };
    expect(buildQuery(STOCK, { agrupar_por: 'product' }).measures).toEqual([{ field: 'value', fn: 'sum' }, { field: 'qty', fn: 'sum' }]);
    expect(buildQuery(STOCK, { agrupar_por: 'product', campo_medida: 'qty' }).measures).toEqual([{ field: 'qty', fn: 'sum' }]);
  });
});
