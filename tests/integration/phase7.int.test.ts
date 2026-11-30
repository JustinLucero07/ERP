import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReportingService } from '@erp/reporting';
import { Client, ownerQuery, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

const xlsx = async (sheet: string, rows: unknown[][]) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
};
const readXlsx = async (bytes: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as never);
  return wb;
};

describe('Fase 7 — dashboard, reportes, importación desde Excel y asistente de configuración', () => {
  let x: Phase2Ctx;
  let seller: Client;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Indicadores S.A.');
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Cliente Grande', roles: ['customer'] })).body.id;
    ids.customer2 = (await x.admin.post('/parties', { kind: 'person', idType: 'national_id', idNumber: VALID.cedula, legalName: 'Cliente Pequeño', roles: ['customer'] })).body.id;
    ids.svc = (await x.admin.post('/inventory/products', { code: 'SRV', name: 'Asesoría', type: 'service', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '100' })).body.id;
    for (const [customerId, qty, date] of [[ids.customer, 3, '2026-10-05'], [ids.customer, 2, '2026-11-03'], [ids.customer2, 1, '2026-11-10']] as const) {
      const d = await x.admin.post('/sales/invoices', { customerId, branchId: x.branch1, docDate: date, paymentMethod: 'credit', paymentTermsDays: 30, lines: [{ productId: ids.svc, qty }] });
      expect((await x.admin.post(`/sales/invoices/${d.body.id}/issue`)).status).toBe(200);
    }
    // a user who may only read sales invoices
    const role = await x.admin.post('/roles', { code: 'sales_viewer', name: 'Consulta de ventas', permissions: ['sales.invoice.read', 'reporting.report.read', 'reporting.report.write'] });
    const u = await x.admin.post('/users', { email: `ventas-${x.companyId.slice(-8)}@test.local`, fullName: 'Consulta Ventas', password: 'Clave12345' });
    await x.admin.post(`/users/${u.body.id}/roles`, { roleId: role.body.id, scopeType: 'company' });
    ids.sellerUser = u.body.id;
    seller = new Client(x.api.baseUrl);
    await seller.login(u.body.email, 'Clave12345', x.companyId);
  }, 90_000);
  afterAll(async () => x?.api.close());

  it('shows each user only the indicators of enabled modules they may see; a widget error does not break the rest', async () => {
    const all = (await x.admin.get('/dashboard')).body as Array<{ code: string; data: { kind: string; points?: unknown[] } | null; error: string | null }>;
    const codes = all.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['sales.month', 'sales.trend', 'sales.top_customers', 'sales.receivables', 'inventory.value', 'banking.balances', 'accounting.month_result']));
    expect(all.filter((w) => w.error)).toEqual([]);
    expect(all.find((w) => w.code === 'sales.trend')!.data!.points).toHaveLength(12);
    const top = all.find((w) => w.code === 'sales.top_customers')!.data as unknown as { rows: Array<{ customer: string; sold: string }> };
    expect(top.rows[0]).toMatchObject({ customer: 'Cliente Grande', sold: '500.00' });
    const mine = ((await seller.get('/dashboard')).body as Array<{ code: string }>).map((w) => w.code);
    expect(mine).toEqual(['sales.month', 'sales.trend', 'sales.top_customers']);
    // optics is enabled (plan complete) but its widget needs a permission the seller lacks
    expect(mine).not.toContain('optics.today');
  });

  it('builds a grouped report with totals, rejects unknown fields and exports to Excel', async () => {
    const ds = (await seller.get('/reporting/datasets')).body as Array<{ code: string }>;
    expect(ds.map((d) => d.code)).toEqual(['sales.invoice_lines']);   // only what the seller may read
    const def = { dataset: 'sales.invoice_lines', groupBy: [{ field: 'customer' }], measures: [{ field: 'subtotal', fn: 'sum' }, { field: 'qty', fn: 'sum' }],
      filters: [{ field: 'date', op: 'between', value: '2026-10-01', value2: '2026-11-30' }], sort: [{ key: 'sum_subtotal', dir: 'desc' }] };
    const r = await seller.post('/reporting/run', def);
    expect(r.status).toBe(200);
    expect(r.body.columns.map((c: { key: string }) => c.key)).toEqual(['customer', 'sum_subtotal', 'sum_qty']);
    expect(r.body.rows).toEqual([{ customer: 'Cliente Grande', sum_subtotal: '500.000000', sum_qty: '5.000000' }, { customer: 'Cliente Pequeño', sum_subtotal: '100.000000', sum_qty: '1.000000' }]);
    expect(r.body.totals).toEqual({ sum_subtotal: '600.00', sum_qty: '6.00' });
    const byMonth = await seller.post('/reporting/run', { dataset: 'sales.invoice_lines', groupBy: [{ field: 'date', bucket: 'month' }], measures: [{ field: 'total', fn: 'sum' }] });
    expect(byMonth.body.rows).toEqual([{ date_month: '2026-10', sum_total: '345.000000' }, { date_month: '2026-11', sum_total: '345.000000' }]);
    expect((await seller.post('/reporting/run', { dataset: 'sales.invoice_lines', columns: ['customer"; drop table x; --'] })).body.error.code).toBe('VALIDATION');
    expect((await seller.post('/reporting/run', { dataset: 'accounting.journal_lines' })).status).toBe(403);
    const file = await seller.raw('POST', '/reporting/export', Buffer.from(JSON.stringify({ definition: def, format: 'xlsx', title: 'Ventas por cliente' })), 'application/json');
    expect(file.status).toBe(200);
    const ws = (await readXlsx(file.bytes)).worksheets[0]!;
    expect(ws.getCell(1, 1).value).toBe('Ventas por cliente');
    const values = ws.getSheetValues().filter(Boolean).map((row) => (row as unknown[]).slice(1));
    expect(values.at(-1)).toEqual(['Total', 600, 6]);                     // real numbers, not text
  });

  it('saves a report, e-mails it on demand and on schedule, keeping the delivery log', async () => {
    const rep = await seller.post('/reporting/reports', { name: 'Ventas por cliente', definition: { dataset: 'sales.invoice_lines', groupBy: [{ field: 'customer' }], measures: [{ field: 'subtotal', fn: 'sum' }] },
      chart: 'bar' });
    expect(rep.status).toBe(201);
    expect((await seller.post('/reporting/reports', { name: 'Compartido', shared: true, definition: { dataset: 'sales.invoice_lines' } })).status).toBe(403);
    ids.report = rep.body.id;
    expect((await seller.post(`/reporting/reports/${ids.report}/run`)).body.rows).toHaveLength(2);
    // the admin does not see a private report of another user
    expect((await x.admin.get('/reporting/reports')).body.map((r: { id: string }) => r.id)).not.toContain(ids.report);
    const sch = await x.admin.post('/reporting/schedules', { reportId: ids.report, frequency: 'weekly', weekday: 1, time: '07:00', recipients: ['gerencia@test.local'], format: 'xlsx' });
    expect(sch.status).toBe(404);   // not visible to the admin either
    // the seller may schedule their own reports once granted that permission
    const sched = await x.admin.post('/roles', { code: 'reports_scheduler', name: 'Programa reportes', permissions: ['reporting.schedule.write'] });
    await x.admin.post(`/users/${ids.sellerUser}/roles`, { roleId: sched.body.id, scopeType: 'company' });
    await seller.login(`ventas-${x.companyId.slice(-8)}@test.local`, 'Clave12345', x.companyId);
    const mine = await seller.post('/reporting/schedules', { reportId: ids.report, frequency: 'weekly', weekday: 1, time: '07:00', recipients: ['Gerencia@Test.local', 'no-es-correo'], format: 'xlsx' });
    expect(mine.body.error.message).toBe('Correo inválido: no-es-correo');
    const ok = await seller.post('/reporting/schedules', { reportId: ids.report, frequency: 'weekly', weekday: 1, time: '07:00', recipients: ['Gerencia@Test.local'], format: 'xlsx' });
    expect(ok.status).toBe(201);
    expect(ok.body.recipients).toEqual(['gerencia@test.local']);
    const now = await seller.post(`/reporting/schedules/${ok.body.id}/send`);
    expect(now.body).toMatchObject({ status: 'sent', rows: 2 });
    // due now: the worker task sends it once and moves the next run forward a week
    await ownerQuery(`update reporting.schedule set next_run_at = now() - interval '1 minute' where id = $1`, [ok.body.id]);
    const svc = x.api.app.get(ReportingService, { strict: false });
    expect(await svc.sendDue()).toBe(1);
    expect(await svc.sendDue()).toBe(0);
    const [row] = await ownerQuery<{ next: Date }>('select next_run_at as next from reporting.schedule where id = $1', [ok.body.id]);
    expect(row!.next.getTime()).toBeGreaterThan(Date.now() + 86_400_000);
    const log = (await seller.get('/reporting/deliveries')).body as Array<{ status: string; manual: boolean; rows: number }>;
    expect(log.map((d) => [d.status, d.manual, d.rows])).toEqual([['sent', false, 2], ['sent', true, 2]]);
    expect((await seller.del(`/reporting/reports/${ids.report}`)).body.error.code).toBe('REPORT_SCHEDULED');
  });

  it('imports customers from Excel all-or-nothing, with per-row errors and the business rules of the screens', async () => {
    const tpl = await x.admin.raw('GET', '/imports/core.customers/template');
    expect(tpl.status).toBe(200);
    const wb = await readXlsx(tpl.bytes);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Datos', 'Instrucciones']);
    const headers = (wb.worksheets[0]!.getRow(1).values as unknown[]).slice(1);
    expect(headers.slice(0, 3)).toEqual(['Tipo de identificación', 'Identificación', 'Razón social / nombre']);
    const bad = await xlsx('Datos', [
      headers,
      ['Tributario (RUC)', VALID.rucSupplier, 'Nuevo Cliente S.A.', '', 'a@b.ec'],
      ['cedula', VALID.cedula2, 'Persona Nueva'],                          // accent-insensitive option
      ['Cédula', '1234567890', 'Cédula Inválida'],                          // fails the localization's ID check
      ['Pasaporte', 'AB998877', ''],                                         // missing name
      ['Tributario (RUC)', VALID.rucCustomer, 'Cliente Grande'],             // already exists: role added
    ]);
    const before = (await ownerQuery<{ n: number }>('select count(*)::int as n from core.party where company_id = $1', [x.companyId]))[0]!.n;
    const prev = await x.admin.raw('POST', '/imports/core.customers/preview', bad);
    const p = JSON.parse(prev.bytes.toString());
    expect(p).toMatchObject({ mode: 'preview', status: 'failed', totalRows: 5, imported: 3 });
    expect(p.errors.map((e: { line: number; column: string | null }) => [e.line, e.column])).toEqual([[4, null], [5, 'Razón social / nombre']]);
    expect(p.errors[0].message).toBeTruthy();
    const run = JSON.parse((await x.admin.raw('POST', '/imports/core.customers/run?filename=clientes.xlsx', bad)).bytes.toString());
    expect(run).toMatchObject({ status: 'failed', imported: 0 });
    expect((await ownerQuery<{ n: number }>('select count(*)::int as n from core.party where company_id = $1', [x.companyId]))[0]!.n).toBe(before);   // nothing imported
    const errFile = await readXlsx((await x.admin.raw('GET', `/imports/jobs/${run.jobId}/errors`)).bytes);
    expect(errFile.worksheets[0]!.getRow(2).getCell(1).value).toBe(4);
    const good = await xlsx('Datos', [headers, ['Tributario (RUC)', VALID.rucSupplier, 'Nuevo Cliente S.A.'], ['Cédula', VALID.cedula2, 'Persona Nueva'], ['Tributario (RUC)', VALID.rucCustomer, 'Cliente Grande']]);
    const ok = JSON.parse((await x.admin.raw('POST', '/imports/core.customers/run?filename=clientes.xlsx', good)).bytes.toString());
    expect(ok).toMatchObject({ status: 'ok', imported: 3, errors: [] });
    expect((await ownerQuery<{ n: number }>('select count(*)::int as n from core.party where company_id = $1', [x.companyId]))[0]!.n).toBe(before + 2);
    expect((await x.admin.get('/imports/jobs')).body.map((j: { status: string; errorCount: number }) => [j.status, j.errorCount])).toEqual([['imported', 0], ['failed', 2]]);
    expect((await seller.get('/imports')).body).toEqual([]);   // no import permission
  });

  it('imports products, opening stock per warehouse, formulas and the opening accounting balances', async () => {
    const products = await xlsx('Datos', [
      ['Código', 'Nombre', 'Tipo', 'Categoría', 'Unidad', 'Precio de venta', 'Impuesto en ventas', 'Impuesto en compras', 'Código de barras', 'Control', 'Controla vencimiento'],
      ['MP-A', 'Materia prima A', 'Inventariable', 'Materias primas', 'KG', '', '', 'IVA15', '', 'Lote', 'No'],
      ['ENV-A', 'Envase A', 'Inventariable', 'Envases', 'UND', '', '', 'IVA15'],
      ['PT-A', 'Producto terminado A', 'Inventariable', 'Terminados', 'UND', '3,50', 'IVA15', '', '7861234500011', 'Ninguno', 'No'],
    ]);
    expect(JSON.parse((await x.admin.raw('POST', '/imports/inventory.products/run', products)).bytes.toString())).toMatchObject({ status: 'ok', imported: 3 });
    const opening = await xlsx('Datos', [['Bodega', 'Código de producto', 'Cantidad', 'Costo unitario', 'Lote', 'Vencimiento'],
      ['BOD-01', 'MP-A', '100', '2,40', 'L-1', ''], ['BOD-01', 'ENV-A', 500, 0.3], ['BOD-02', 'ENV-A', 200, 0.3]]);
    expect(JSON.parse((await x.admin.raw('POST', '/imports/inventory.opening_stock/run', opening)).bytes.toString()).error.code).toBe('VALIDATION');   // date required
    const st = JSON.parse((await x.admin.raw('POST', '/imports/inventory.opening_stock/run?date=2026-11-01', opening)).bytes.toString());
    expect(st).toMatchObject({ status: 'ok', units: 2, imported: 2 });   // one adjustment per warehouse
    const mp = (await x.admin.get('/inventory/products?q=MP-A')).body.items[0];
    expect(Number((await x.admin.get(`/inventory/stock?productId=${mp.id}`)).body[0].qty)).toBe(100);
    const boms = await xlsx('Datos', [['Código de fórmula', 'Producto terminado', 'Nombre de la fórmula', 'Lote base', 'Componente', 'Tipo de componente', 'Cantidad por', 'Cantidad', 'Merma %', 'Mano de obra por lote'],
      ['F-A', 'PT-A', 'Fórmula A', 100, 'MP-A', 'Materia prima', 'Cantidad', 10, 2, 15], ['F-A', 'PT-A', 'Fórmula A', 100, 'ENV-A', 'Envase', 'Cantidad', 100, 1]]);
    expect(JSON.parse((await x.admin.raw('POST', '/imports/manufacturing.boms/run', boms)).bytes.toString())).toMatchObject({ status: 'ok', units: 1 });
    const bom = (await x.admin.get('/manufacturing/boms')).body.find((b: { code: string }) => b.code === 'F-A');
    expect((await x.admin.get(`/manufacturing/boms/${bom.id}`)).body.lines).toHaveLength(2);
    const unbalanced = await xlsx('Datos', [['Código de cuenta', 'Debe', 'Haber', 'Identificación del tercero', 'Centro de costo', 'Detalle'], ['1.01.01.03', 1000, ''], ['3.01', '', 900]]);
    const ub = JSON.parse((await x.admin.raw('POST', '/imports/accounting.opening_balances/preview?date=2026-11-01', unbalanced)).bytes.toString());
    expect(ub.errors.map((e: { message: string }) => e.message)).toEqual([expect.stringMatching(/cuenta 3.01 es de grupo|no cuadra/)]);
    const balanced = await xlsx('Datos', [['Código de cuenta', 'Debe', 'Haber'], ['1.01.01.03', '1.000,00', ''], ['3.06.03', '', '1000']]);
    expect(JSON.parse((await x.admin.raw('POST', '/imports/accounting.opening_balances/run?date=2026-11-01', balanced)).bytes.toString())).toMatchObject({ status: 'ok' });
    const entries = (await x.admin.get('/accounting/entries?kind=opening')).body as Array<{ description: string; totalDebit: string }>;
    expect(entries.find((e) => e.description === 'Saldos iniciales importados desde Excel')).toMatchObject({ totalDebit: '1000.000000' });
  });

  it('creates a company with the setup wizard: modules of the business type, chart of accounts and example data', async () => {
    const prof = (await x.admin.get('/setup/profiles')).body;
    expect(prof.profiles.map((p: { code: string }) => p.code)).toEqual(['services', 'commerce', 'distribution', 'manufacturing', 'field-services', 'optics', 'clinic', 'real-estate']);
    const clinic = prof.profiles.find((p: { code: string }) => p.code === 'clinic');
    expect(clinic.modules).toEqual(expect.arrayContaining(['inventory', 'sales', 'accounting', 'optics', 'reporting']));
    const r = await x.admin.post('/setup/company', { legalName: 'Consultorio Ejemplo S.A.', taxId: VALID.rucOptics, countryCode: 'EC', localizationCode: 'ec', baseCurrency: 'USD',
      profile: 'clinic', sampleData: true });
    expect(r.status).toBe(201);
    expect(r.body.sample).toEqual({ loaded: true, error: null });
    await x.admin.switchCompany(r.body.company.id);
    const mods = (await x.admin.get(`/companies/${r.body.company.id}/modules`)).body.filter((m: { enabled: boolean }) => m.enabled).map((m: { code: string }) => m.code);
    expect(mods).toEqual(expect.arrayContaining(['optics', 'accounting', 'sales', 'inventory', 'reporting', 'loc-ec']));
    expect(mods).not.toContain('manufacturing');
    expect(((await x.admin.get('/accounting/accounts')).body as unknown[]).length).toBeGreaterThan(50);   // chart of the localization
    expect((await x.admin.get('/optics/patients')).body.map((p: { name: string }) => p.name)).toEqual(['Paciente de Ejemplo']);
    expect((await x.admin.get('/optics/practitioners')).body[0]).toMatchObject({ specialty: 'Medicina general' });
    await x.admin.switchCompany(x.companyId);
  });
});
