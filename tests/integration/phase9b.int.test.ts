import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { MailService, type MailMessage } from '@erp/core';
import { Client, ownerQuery, VALID } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

describe('Fase 9b — recuperar contraseña, cotización por correo, reservas de stock y conteo desde Excel', () => {
  let x: Phase2Ctx;
  const mails: MailMessage[] = [];
  const ids: Record<string, string> = {};
  const stockRow = async () => ((await x.admin.get(`/inventory/stock?productId=${ids.product}&warehouseId=${x.wh1}`)).body as Array<{ qty: string; reservedQty: string }>)[0]!;

  beforeAll(async () => {
    x = await phase2Company(VALID.rucFactory, 'Mejoras S.A.');
    const mail = x.api.app.get(MailService, { strict: false });
    mail.send = async (m: MailMessage) => { mails.push(m); return { messageId: null }; };
    ids.customer = (await x.admin.post('/parties', { kind: 'organization', idType: 'tax_id', idNumber: VALID.rucCustomer, legalName: 'Cliente Reservas', roles: ['customer'], email: 'compras@cliente.test' })).body.id;
    ids.product = (await x.admin.post('/inventory/products', { code: 'LAT', name: 'Látex blanco', type: 'stockable', baseUomId: x.uom.UND, saleTaxId: x.iva15, salePrice: '12' })).body.id;
    const adj = await x.admin.post('/inventory/adjustments', { docDate: '2026-01-02', warehouseId: x.wh1, reason: 'opening', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 50, unitCost: '7' }] });
    await x.admin.post(`/inventory/adjustments/${adj.body.id}/post`);
  }, 90_000);
  afterAll(async () => x?.api.close());

  it('password recovery: single-use link by e-mail, sessions closed, no account enumeration', async () => {
    const u = await x.admin.post('/users', { email: `olvido-${x.companyId.slice(-6)}@test.local`, fullName: 'Usuaria Olvidadiza', password: 'Clave12345' });
    const c = new Client(x.api.baseUrl);
    await c.login(u.body.email, 'Clave12345', x.companyId);
    const anon = new Client(x.api.baseUrl);
    expect((await anon.post('/auth/password/forgot', { email: 'nadie@test.local' })).status).toBe(200); // same answer
    expect(mails).toHaveLength(0);
    expect((await anon.post('/auth/password/forgot', { email: u.body.email })).status).toBe(200);
    const link = /reset-password\?token=([\w-]+)/.exec(String(mails.at(-1)!.text))![1]!;
    const [row] = await ownerQuery<{ token_hash: string }>('select token_hash from core.password_reset where user_id = $1', [u.body.id]);
    expect(row!.token_hash).not.toContain(link); // only the hash is stored
    expect((await anon.post('/auth/password/reset', { token: link, password: 'corta' })).status).toBe(400);
    expect((await anon.post('/auth/password/reset', { token: link, password: 'NuevaClave2026' })).status).toBe(200);
    expect((await anon.post('/auth/password/reset', { token: link, password: 'OtraClave2026' })).body.error.code).toBe('RESET_LINK_INVALID'); // single use
    expect((await c.post('/auth/refresh')).status).toBe(401); // old sessions closed
    await new Client(x.api.baseUrl).login(u.body.email, 'NuevaClave2026', x.companyId);
  });

  it('sends the quotation by e-mail as PDF and marks it as sent', async () => {
    const q = await x.admin.post('/sales/orders', { docKind: 'quotation', customerId: ids.customer, warehouseId: x.wh1, docDate: '2026-12-01', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 5 }] });
    if (!inject('gotenbergUrl')) return;
    mails.length = 0;
    const r = await x.admin.post(`/sales/quotations/${q.body.id}/email`, { message: 'Estimados, adjunto la cotización solicitada.' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ sentTo: 'compras@cliente.test', quotation: { status: 'sent' } });
    expect(mails[0]!.attachments![0]!.filename).toMatch(/^cotizacion-COT-/);
    expect((mails[0]!.attachments![0]!.content as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect(String(mails[0]!.text)).toContain('adjunto la cotización');
  });

  it('a confirmed order reserves its stock; deliveries consume and cancellation releases the reservation', async () => {
    const o = await x.admin.post('/sales/orders', { docKind: 'order', customerId: ids.customer, warehouseId: x.wh1, docDate: '2026-12-02', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 30 }] });
    const c = await x.admin.post(`/sales/orders/${o.body.id}/confirm`);
    expect(c.body).toMatchObject({ status: 'confirmed', shortages: [] });
    expect(await stockRow()).toMatchObject({ qty: '50.000000', reservedQty: '30.000000' });
    const d = await x.admin.post('/sales/deliveries', { orderId: o.body.id, docDate: '2026-12-03', lines: [{ orderLineId: c.body.lines[0].id, qty: 10 }] });
    expect(d.status).toBe(201);
    expect(await stockRow()).toMatchObject({ qty: '40.000000', reservedQty: '20.000000' });
    // a second order asks for more than what is left free: confirmed, but the shortage is reported
    const o2 = await x.admin.post('/sales/orders', { docKind: 'order', customerId: ids.customer, warehouseId: x.wh1, docDate: '2026-12-03', lines: [{ productId: ids.product, uomId: x.uom.UND, qty: 25 }] });
    const c2 = await x.admin.post(`/sales/orders/${o2.body.id}/confirm`);
    expect(c2.body.shortages).toEqual([expect.objectContaining({ name: 'Látex blanco', missing: '5' })]);
    expect((await x.admin.post(`/sales/orders/${o2.body.id}/cancel`)).body.status).toBe('cancelled');
    expect((await stockRow()).reservedQty).toBe('20.000000');
  });

  it('loads the counted quantities of a physical count from Excel (contextual importer)', async () => {
    const count = await x.admin.post('/inventory/counts', { docDate: '2026-12-04', warehouseId: x.wh1 });
    const list = (await x.admin.get('/imports')).body as Array<{ code: string; contextual?: boolean }>;
    expect(list.find((i) => i.code === 'inventory.count_lines')).toMatchObject({ contextual: true });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Datos');
    ws.addRow(['Código de producto', 'Lote', 'Cantidad contada']);
    ws.addRow(['lat', null, 38]);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const r = JSON.parse((await x.admin.raw('POST', `/imports/inventory.count_lines/run?count=${count.body.id}&filename=conteo.xlsx`, file)).bytes.toString());
    expect(r).toMatchObject({ status: 'ok', imported: 1 });
    const after = (await x.admin.get(`/inventory/counts/${count.body.id}`)).body;
    expect(Number(after.lines[0].countedQty)).toBe(38);
    const ws2 = wb.addWorksheet('Otro');
    wb.removeWorksheet(ws.id);
    ws2.addRow(['Código de producto', 'Lote', 'Cantidad contada']);
    ws2.addRow(['NO-EXISTE', null, 1]);
    const bad = JSON.parse((await x.admin.raw('POST', `/imports/inventory.count_lines/preview?count=${count.body.id}&filename=c.xlsx`, Buffer.from(await wb.xlsx.writeBuffer()))).bytes.toString());
    expect(bad.errors[0].message).toContain('no está en esta toma física');
  });
});
