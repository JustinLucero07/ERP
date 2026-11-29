import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerQuery } from './helpers.js';
import { phase2Company, type Phase2Ctx } from './phase2-helpers.js';

describe('Fase 2 — inventario: costeo, lotes, kits, transferencias y tomas físicas', () => {
  let x: Phase2Ctx;
  const ids: Record<string, string> = {};
  const adjust = (lines: unknown[], docDate = '2026-01-10', warehouseId?: string, reason = 'adjustment') =>
    x.admin.post('/inventory/adjustments', { docDate, warehouseId: warehouseId ?? x.wh1, reason, lines });
  const post = (id: string) => x.admin.post(`/inventory/adjustments/${id}/post`);
  const val = async (productId: string) => (await x.admin.get('/inventory/valuation')).body.items.find((i: { productId: string }) => i.productId === productId);

  beforeAll(async () => {
    x = await phase2Company('1792718309001', 'Inventarios S.A.');
    const mk = async (body: Record<string, unknown>) => {
      const r = await x.admin.post('/inventory/products', body);
      if (r.status !== 201) throw new Error(JSON.stringify(r.body));
      return r.body.id as string;
    };
    ids.bottle = await mk({ code: 'ENV-1L', name: 'Envase PET 1L', type: 'stockable', baseUomId: x.uom.UND, purchaseTaxId: x.iva15,
      uoms: [{ uomId: x.uom.CJ, factor: 50 }], warehouses: [{ warehouseId: x.wh1, minQty: 40 }] });
    ids.acid = await mk({ code: 'AC-CIT', name: 'Ácido cítrico', type: 'stockable', baseUomId: x.uom.KG, tracking: 'lot', trackExpiry: true });
    ids.pump = await mk({ code: 'BOMBA', name: 'Bomba dosificadora', type: 'stockable', baseUomId: x.uom.UND, tracking: 'serial' });
    ids.kit = await mk({ code: 'KIT-2', name: 'Kit 2 envases', type: 'kit', baseUomId: x.uom.UND, components: [{ componentId: ids.bottle, qty: 2 }] });
  });
  afterAll(async () => x?.api.close());

  it('seeds units, numbering and roles when the module is enabled', async () => {
    expect(Object.keys(x.uom)).toEqual(expect.arrayContaining(['UND', 'KG', 'CJ', 'L']));
    const types = (await x.admin.get('/document-types')).body.map((t: { entity: string }) => t.entity);
    expect(types).toEqual(expect.arrayContaining(['inventory.adjustment', 'inventory.transfer', 'inventory.stock_count', 'purchasing.order']));
    expect((await x.admin.get('/roles')).body.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(['warehouse_keeper', 'buyer', 'purchasing_manager']));
  });

  it('values stock at weighted average cost, with unit conversion', async () => {
    const a = await adjust([{ productId: ids.bottle, uomId: x.uom.CJ, qty: 2, unitCost: '25' }], '2026-01-10', undefined, 'opening'); // 2 boxes × 50 = 100 @ 0.50
    expect(a.status).toBe(201);
    expect((await post(a.body.id)).body).toMatchObject({ status: 'posted', number: 'AJ-000001' });
    const b = await adjust([{ productId: ids.bottle, uomId: x.uom.UND, qty: 50, unitCost: '0.80' }], '2026-01-11');
    await post(b.body.id);
    expect(await val(ids.bottle)).toMatchObject({ qty: '150.000000', value: '90.000000', avgCost: '0.600000' });

    const out = await adjust([{ productId: ids.bottle, uomId: x.uom.UND, qty: -30 }], '2026-01-12');
    await post(out.body.id);
    expect(await val(ids.bottle)).toMatchObject({ qty: '120.000000', value: '72.000000', avgCost: '0.600000' });
    ids.outAdj = out.body.id;

    const k = await x.admin.get(`/inventory/products/${ids.bottle}/kardex`);
    expect(k.body.moves.map((m: { qty: string; balanceQty: string; totalCost: string }) => [Number(m.qty), Number(m.balanceQty), Number(m.totalCost)]))
      .toEqual([[100, 100, 50], [50, 150, 40], [-30, 120, -18]]);
  });

  it('rejects backdated moves and insufficient stock, and keeps posted documents immutable', async () => {
    const back = await adjust([{ productId: ids.bottle, uomId: x.uom.UND, qty: -1 }], '2026-01-05');
    expect((await post(back.body.id)).body.error.code).toBe('BACKDATED_MOVE');
    const tooMuch = await adjust([{ productId: ids.bottle, uomId: x.uom.UND, qty: -500 }], '2026-01-12');
    const r = await post(tooMuch.body.id);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
    await expect(ownerQuery(`update inventory.adjustment set notes = 'x' where id = $1`, [ids.outAdj])).rejects.toThrow(/contabilizado/);
    await expect(ownerQuery(`delete from inventory.adjustment_line where adjustment_id = $1`, [ids.outAdj])).rejects.toThrow(/contabilizado/);
    // the kardex is append-only for the application role
    const [priv] = await ownerQuery<{ upd: boolean; del: boolean }>(`select has_table_privilege('erp_app', 'inventory.stock_move', 'UPDATE') upd, has_table_privilege('erp_app', 'inventory.stock_move', 'DELETE') del`);
    expect(priv).toEqual({ upd: false, del: false });
    const app = await x.admin.put(`/inventory/adjustments/${ids.outAdj}`, { docDate: '2026-01-12', warehouseId: x.wh1, reason: 'adjustment', lines: [{ productId: ids.bottle, uomId: x.uom.UND, qty: 1 }] });
    expect(app.body.error.code).toBe('NOT_DRAFT');
  });

  it('requires lots and expiry, and picks lots first-expired-first-out', async () => {
    const noLot = await adjust([{ productId: ids.acid, uomId: x.uom.KG, qty: 10, unitCost: '2' }], '2026-01-12');
    expect((await post(noLot.body.id)).body.error.code).toBe('LOT_REQUIRED');
    const noExp = await adjust([{ productId: ids.acid, uomId: x.uom.KG, qty: 10, unitCost: '2', lotCode: 'L-A' }], '2026-01-12');
    expect((await post(noExp.body.id)).body.error.code).toBe('EXPIRY_REQUIRED');
    const inn = await adjust([
      { productId: ids.acid, uomId: x.uom.KG, qty: 10, unitCost: '2', lotCode: 'L-A', lotExpiry: '2027-01-31' },
      { productId: ids.acid, uomId: x.uom.KG, qty: 10, unitCost: '3', lotCode: 'L-B', lotExpiry: '2026-12-15' },
    ], '2026-01-13');
    expect((await post(inn.body.id)).status).toBe(200);
    const out = await adjust([{ productId: ids.acid, uomId: x.uom.KG, qty: -15 }], '2026-01-14');
    await post(out.body.id);
    const stock = (await x.admin.get(`/inventory/stock?productId=${ids.acid}`)).body;
    expect(stock.map((s: { lotCode: string; qty: string }) => [s.lotCode, Number(s.qty)])).toEqual([['L-A', 5]]); // L-B (expires first) consumed entirely
  });

  it('tracks serial numbers one by one', async () => {
    const bad = await adjust([{ productId: ids.pump, uomId: x.uom.UND, qty: 2, unitCost: '150', serials: ['SN-1'] }], '2026-01-14');
    expect((await post(bad.body.id)).body.error.code).toBe('SERIALS_REQUIRED');
    const ok = await adjust([{ productId: ids.pump, uomId: x.uom.UND, qty: 2, unitCost: '150', serials: ['SN-1', 'SN-2'] }], '2026-01-14');
    expect((await post(ok.body.id)).status).toBe(200);
    const dup = await adjust([{ productId: ids.pump, uomId: x.uom.UND, qty: 1, unitCost: '150', serials: ['SN-1'] }], '2026-01-14');
    expect((await post(dup.body.id)).body.error.code).toBe('SERIAL_IN_STOCK');
  });

  it('explodes kits into their components', async () => {
    const k = await adjust([{ productId: ids.kit, uomId: x.uom.UND, qty: -3 }], '2026-01-15');
    expect((await post(k.body.id)).status).toBe(200);
    expect(Number((await val(ids.bottle)).qty)).toBe(114);
  });

  it('transfers between warehouses without changing the valuation, and notifies below minimum', async () => {
    const before = await val(ids.bottle);
    const t = await x.admin.post('/inventory/transfers', { docDate: '2026-01-15', fromWarehouseId: x.wh1, toWarehouseId: x.wh2, lines: [{ productId: ids.bottle, uomId: x.uom.UND, qty: 80 }] });
    expect((await x.admin.post(`/inventory/transfers/${t.body.id}/post`)).body.status).toBe('posted');
    expect(await val(ids.bottle)).toMatchObject({ qty: before.qty, value: before.value });
    const byWh = (await x.admin.get(`/inventory/stock?productId=${ids.bottle}`)).body.map((s: { warehouseId: string; qty: string }) => [s.warehouseId, Number(s.qty)]);
    expect(byWh).toEqual(expect.arrayContaining([[x.wh1, 34], [x.wh2, 80]]));
    const k = await x.admin.get(`/inventory/products/${ids.bottle}/kardex?warehouseId=${x.wh2}`);
    expect(k.body.moves.map((m: { balanceQty: string }) => Number(m.balanceQty))).toEqual([80]);
    const ev = await ownerQuery(`select payload from core.outbox_event where company_id = $1 and type = 'inventory.stock.below_minimum'`, [x.companyId]);
    expect(ev).toHaveLength(1); // 34 < min 40 in warehouse 1, published once
  });

  it('posts physical count differences as an adjustment', async () => {
    const c = await x.admin.post('/inventory/counts', { docDate: '2026-01-16', warehouseId: x.wh2 });
    expect(c.body.lines).toHaveLength(1);
    expect(Number(c.body.lines[0].expectedQty)).toBe(80);
    expect((await x.admin.post(`/inventory/counts/${c.body.id}/post`)).body.error.code).toBe('COUNT_INCOMPLETE');
    await x.admin.put(`/inventory/counts/${c.body.id}/lines`, { lines: [{ lineId: c.body.lines[0].id, countedQty: 77 }] });
    const posted = await x.admin.post(`/inventory/counts/${c.body.id}/post`);
    expect(posted.body).toMatchObject({ status: 'posted', number: 'TF-000001' });
    const adj = (await x.admin.get(`/inventory/adjustments/${posted.body.adjustmentId}`)).body;
    expect(adj).toMatchObject({ status: 'posted', reason: 'count' });
    expect(Number(adj.lines[0].qty)).toBe(-3);
  });

  it('voids a document with inverse moves at the original cost', async () => {
    const a = await adjust([{ productId: ids.bottle, uomId: x.uom.UND, qty: 10, unitCost: '1.20' }], '2026-01-17');
    await post(a.body.id);
    const mid = await val(ids.bottle);
    const v = await x.admin.post(`/inventory/adjustments/${a.body.id}/void`, { reason: 'Error de digitación' });
    expect(v.body.status).toBe('voided');
    const after = await val(ids.bottle);
    expect(Number(after.qty)).toBe(Number(mid.qty) - 10);
    expect(Number(after.value)).toBeCloseTo(Number(mid.value) - 12, 6);
    const moves = (await x.admin.get(`/inventory/moves/inventory.adjustment/${a.body.id}`)).body;
    expect(moves.map((m: { m: { qty: string; unitCost: string } }) => [Number(m.m.qty), Number(m.m.unitCost)])).toEqual([[10, 1.2], [-10, 1.2]]);
  });

  it('total valuation equals the sum of kardex values', async () => {
    const r = (await x.admin.get('/inventory/valuation')).body;
    const sum = r.items.reduce((a: number, i: { value: string }) => a + Number(i.value), 0);
    expect(Number(r.totalValue)).toBeCloseTo(sum, 2);
    const [db] = await ownerQuery<{ v: string }>(`select sum(total_cost) v from inventory.stock_move where company_id = $1 and affects_valuation`, [x.companyId]);
    expect(Number(db!.v)).toBeCloseTo(sum, 4);
  });
});
