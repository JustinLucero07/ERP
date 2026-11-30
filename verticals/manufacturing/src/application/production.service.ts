import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import { PostingRequested, ReversalRequested } from '@erp/accounting/contracts';
import { coreTables, DbService, EntityRegistry, EventBus, NumberingService, PermissionService, PortRegistryService } from '@erp/core';
import { InventoryPortToken, type ProductInfo } from '@erp/inventory/contracts';
import { dec, DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { MANUFACTURING_ENTITIES, ProductionCompleted, ProductionVoided } from '../contracts/index.js';
import { evaluateQuality, explode, lotCost } from '../domain/production.js';
import { bom, bomLine, orderLine, productionOrder, qualityResult, qualitySpec, registration } from '../infrastructure/schema.js';

export interface BomInput {
  productId: string; code: string; name: string; baseQty: string; expectedYieldPct?: string; laborCost?: string; overheadPct?: string; overheadPerUnit?: string;
  shelfLifeDays?: number | null; instructions?: string | null; isDefault?: boolean; isActive?: boolean;
  lines: Array<{ componentId: string; kind: 'material' | 'packaging'; mode: 'qty' | 'pct'; qty: string; scrapPct?: string; notes?: string | null }>;
}
export interface CompleteInput { actualQty: string; completedDate: string; lotCode?: string | null; lotExpiry?: string | null; lines?: Array<{ lineId: string; actualQty: string }> }

const KIND_LABEL = { material: 'Materia prima', packaging: 'Envase / empaque' } as const;

/** Formulas, quality, production orders with real lot cost, traceability and product registrations. */
@Injectable()
export class ProductionService implements OnModuleInit {
  constructor(
    private readonly db: DbService, private readonly ports: PortRegistryService, private readonly numbering: NumberingService, private readonly events: EventBus,
    private readonly entities: EntityRegistry, private readonly permissions: PermissionService,
  ) {}

  onModuleInit(): void {
    this.entities.register({
      entity: MANUFACTURING_ENTITIES.order, moduleCode: 'manufacturing', label: 'Orden de producción', readPermission: 'manufacturing.order.read', writePermission: 'manufacturing.order.write',
      fields: [{ key: 'number', label: 'Número', type: 'text' }, { key: 'productName', label: 'Producto', type: 'text' }, { key: 'lotCode', label: 'Lote', type: 'text' },
        { key: 'unitCost', label: 'Costo unitario', type: 'money' }],
      load: async (id) => this.getOrder(id).catch(() => null), title: (r) => `Orden ${String(r.number ?? '')}`, link: (id) => `/manufacturing/orders?id=${id}`,
    });
    this.entities.register({
      entity: MANUFACTURING_ENTITIES.bom, moduleCode: 'manufacturing', label: 'Fórmula / ficha técnica', readPermission: 'manufacturing.bom.read', writePermission: 'manufacturing.bom.write',
      fields: [{ key: 'code', label: 'Código', type: 'text' }, { key: 'productName', label: 'Producto', type: 'text' }, { key: 'baseQty', label: 'Lote base', type: 'number' }],
      load: async (id) => this.sheetRecord(id).catch(() => null), title: (r) => `Fórmula ${String(r.code ?? '')}`, link: (id) => `/manufacturing/boms?id=${id}`,
    });
  }

  private inventory() { return this.ports.resolve(InventoryPortToken); }
  private async products(ids: string[]): Promise<Map<string, ProductInfo>> {
    const uniq = [...new Set(ids)];
    return new Map(uniq.length ? (await (await this.inventory()).getProducts(uniq)).map((p) => [p.id, p]) : []);
  }
  async today() {
    const [c] = await this.db.q.select({ tz: coreTables.company.timezone }).from(coreTables.company).where(eq(coreTables.company.id, this.db.companyId));
    return todayIn(c?.tz ?? 'America/Guayaquil');
  }

  // ---------- formulas (BOM) ----------
  async listBoms() {
    const rows = await this.db.q.select().from(bom).where(eq(bom.companyId, this.db.companyId)).orderBy(asc(bom.code));
    const p = await this.products(rows.map((r) => r.productId));
    return rows.map((r) => ({ ...r, productName: p.get(r.productId)?.name ?? '—', productCode: p.get(r.productId)?.code ?? '', uom: p.get(r.productId)?.baseUomCode ?? '' }));
  }

  async getBom(id: string) {
    const [b] = await this.db.q.select().from(bom).where(and(eq(bom.id, id), eq(bom.companyId, this.db.companyId)));
    if (!b) throw notFound('Fórmula', id);
    const lines = await this.db.q.select().from(bomLine).where(eq(bomLine.bomId, id)).orderBy(asc(bomLine.sortOrder));
    const p = await this.products([b.productId, ...lines.map((l) => l.componentId)]);
    return {
      ...b, productName: p.get(b.productId)?.name ?? '—', productCode: p.get(b.productId)?.code ?? '', uom: p.get(b.productId)?.baseUomCode ?? '',
      lines: lines.map((l) => ({ ...l, componentName: p.get(l.componentId)?.name ?? '—', componentCode: p.get(l.componentId)?.code ?? '', uom: p.get(l.componentId)?.baseUomCode ?? '' })),
    };
  }

  async saveBom(id: string | null, input: BomInput) {
    if (!input.lines.length) throw new DomainError('VALIDATION', 'La fórmula necesita al menos un componente', 'validation', { issues: [{ path: 'lines', message: 'Sin componentes' }] });
    const p = await this.products([input.productId, ...input.lines.map((l) => l.componentId)]);
    const product = p.get(input.productId);
    if (!product || product.type === 'service') throw new DomainError('VALIDATION', 'El producto a fabricar debe ser inventariable', 'validation', { issues: [{ path: 'productId', message: 'Producto inválido' }] });
    for (const [i, l] of input.lines.entries()) {
      const c = p.get(l.componentId);
      if (!c || c.type === 'service') throw new DomainError('VALIDATION', 'Componente inválido', 'validation', { issues: [{ path: `lines.${i}.componentId`, message: 'Producto inválido' }] });
      if (l.componentId === input.productId) throw new DomainError('VALIDATION', 'Un producto no puede ser componente de sí mismo', 'validation', { issues: [{ path: `lines.${i}.componentId`, message: 'Circular' }] });
    }
    const [dup] = await this.db.q.select({ id: bom.id }).from(bom).where(and(eq(bom.companyId, this.db.companyId), eq(bom.code, input.code)));
    if (dup && dup.id !== id) throw new DomainError('DUPLICATE', `Ya existe la fórmula ${input.code}`, 'conflict', { issues: [{ path: 'code', message: 'Código repetido' }] });
    const isDefault = input.isDefault ?? true;
    if (isDefault) {
      await this.db.q.update(bom).set({ isDefault: false }).where(and(eq(bom.companyId, this.db.companyId), eq(bom.productId, input.productId), ne(bom.id, id ?? newId())));
    }
    const values = {
      productId: input.productId, code: input.code, name: input.name, baseQty: input.baseQty, expectedYieldPct: input.expectedYieldPct ?? '100', laborCost: input.laborCost ?? '0',
      overheadPct: input.overheadPct ?? '0', overheadPerUnit: input.overheadPerUnit ?? '0', shelfLifeDays: input.shelfLifeDays ?? null, instructions: input.instructions ?? null,
      isDefault, isActive: input.isActive ?? true, updatedBy: this.db.ctx.userId, updatedAt: new Date().toISOString(),
    };
    const bomId = id ?? newId();
    if (id) {
      const cur = await this.getBom(id);
      // orders keep their own copy of the lines, so editing a formula never changes history; the version tells them apart
      await this.db.q.update(bom).set({ ...values, version: cur.version + 1, versionLock: sql`${bom.versionLock} + 1` }).where(eq(bom.id, id));
      await this.db.q.delete(bomLine).where(eq(bomLine.bomId, id));
    } else {
      await this.db.q.insert(bom).values({ id: bomId, companyId: this.db.companyId, ...values, createdBy: this.db.ctx.userId });
    }
    await this.db.q.insert(bomLine).values(input.lines.map((l, i) => ({ id: newId(), companyId: this.db.companyId, bomId, sortOrder: i, componentId: l.componentId, kind: l.kind,
      mode: l.mode, qty: l.qty, scrapPct: l.scrapPct ?? '0', notes: l.notes ?? null })));
    return this.getBom(bomId);
  }

  /** Requirements to produce `qty` and their availability in a warehouse (shortages are warnings, not errors). */
  async requirements(bomId: string, qty: string, warehouseId?: string | null) {
    const b = await this.getBom(bomId);
    const req = explode(b, b.lines, qty);
    const stock = warehouseId ? await (await this.inventory()).stockOf(b.lines.map((l) => l.componentId), warehouseId) : [];
    return req.map((r, i) => {
      const line = b.lines[i]!;
      const available = dec(stock.filter((s) => s.productId === r.componentId).reduce((a, s) => a.plus(s.qty), dec(0)));
      return { componentId: r.componentId, componentName: line.componentName, componentCode: line.componentCode, uom: line.uom, kind: line.kind, theoretical: r.theoretical.toString(),
        required: r.qty.toString(), available: available.toString(), shortage: available.lt(r.qty) ? r.qty.minus(available).toString() : '0' };
    });
  }

  async sheetRecord(id: string) {
    const b = await this.getBom(id);
    const specs = await this.listSpecs(b.productId);
    const regs = await this.db.q.select().from(registration).where(and(eq(registration.companyId, this.db.companyId), eq(registration.productId, b.productId))).orderBy(desc(registration.expiryDate));
    return {
      ...b, registration: regs[0] ? `${regs[0].number} (${regs[0].authority}, vence ${regs[0].expiryDate})` : null,
      lines: b.lines.map((l) => ({ ...l, kindLabel: KIND_LABEL[l.kind], quantityLabel: l.mode === 'pct' ? `${dec(l.qty).toString()} %` : `${dec(l.qty).toString()} ${l.uom}` })),
      specs: specs.filter((s) => s.isActive).map((s) => ({ ...s, minValue: s.minValue ? dec(s.minValue).toString() : null, maxValue: s.maxValue ? dec(s.maxValue).toString() : null })),
    };
  }

  // ---------- quality specs ----------
  listSpecs(productId?: string) {
    const conds = [eq(qualitySpec.companyId, this.db.companyId)];
    if (productId) conds.push(eq(qualitySpec.productId, productId));
    return this.db.q.select().from(qualitySpec).where(and(...conds)).orderBy(asc(qualitySpec.productId), asc(qualitySpec.sortOrder), asc(qualitySpec.parameter));
  }

  async saveSpec(id: string | null, input: { productId: string; parameter: string; unit?: string | null; minValue?: string | null; maxValue?: string | null; target?: string | null;
    method?: string | null; required?: boolean; sortOrder?: number; isActive?: boolean }) {
    if (input.minValue && input.maxValue && dec(input.minValue).gt(input.maxValue)) throw new DomainError('VALIDATION', 'El mínimo es mayor que el máximo', 'validation', { issues: [{ path: 'minValue', message: 'Mínimo > máximo' }] });
    const values = { productId: input.productId, parameter: input.parameter, unit: input.unit ?? null, minValue: input.minValue ?? null, maxValue: input.maxValue ?? null,
      target: input.target ?? null, method: input.method ?? null, required: input.required ?? true, sortOrder: input.sortOrder ?? 0, isActive: input.isActive ?? true };
    try {
      if (id) {
        const rows = await this.db.q.update(qualitySpec).set(values).where(and(eq(qualitySpec.id, id), eq(qualitySpec.companyId, this.db.companyId))).returning();
        if (!rows.length) throw notFound('Especificación', id);
        return rows[0]!;
      }
      const [row] = await this.db.q.insert(qualitySpec).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
      return row!;
    } catch (e) {
      if (JSON.stringify(e).includes('23505')) throw new DomainError('DUPLICATE', `El producto ya tiene el parámetro ${input.parameter}`, 'conflict');
      throw e;
    }
  }

  // ---------- production orders ----------
  async listOrders(q: { status?: string; productId?: string; from?: string; to?: string }) {
    const conds: SQL[] = [eq(productionOrder.companyId, this.db.companyId)];
    if (q.status) conds.push(eq(productionOrder.status, q.status as 'draft'));
    if (q.productId) conds.push(eq(productionOrder.productId, q.productId));
    if (q.from) conds.push(gte(productionOrder.plannedDate, q.from));
    if (q.to) conds.push(lte(productionOrder.plannedDate, q.to));
    const rows = await this.db.q.select().from(productionOrder).where(and(...conds)).orderBy(desc(productionOrder.plannedDate), desc(productionOrder.createdAt)).limit(500);
    const p = await this.products(rows.map((r) => r.productId));
    return rows.map((r) => ({ ...r, productName: p.get(r.productId)?.name ?? '—', uom: p.get(r.productId)?.baseUomCode ?? '' }));
  }

  private async orderRow(id: string) {
    const [o] = await this.db.q.select().from(productionOrder).where(and(eq(productionOrder.id, id), eq(productionOrder.companyId, this.db.companyId)));
    if (!o) throw notFound('Orden de producción', id);
    return o;
  }

  async getOrder(id: string) {
    const o = await this.orderRow(id);
    const lines = await this.db.q.select().from(orderLine).where(eq(orderLine.orderId, id)).orderBy(asc(orderLine.sortOrder));
    const p = await this.products([o.productId, ...lines.map((l) => l.componentId)]);
    const specs = (await this.listSpecs(o.productId)).filter((s) => s.isActive);
    const results = await this.db.q.select().from(qualityResult).where(eq(qualityResult.orderId, id));
    const [b] = await this.db.q.select({ code: bom.code, version: bom.version }).from(bom).where(eq(bom.id, o.bomId));
    return {
      ...o, productName: p.get(o.productId)?.name ?? '—', productCode: p.get(o.productId)?.code ?? '', uom: p.get(o.productId)?.baseUomCode ?? '', bomCode: b?.code, bomVersion: b?.version,
      lines: lines.map((l) => ({ ...l, componentName: p.get(l.componentId)?.name ?? '—', componentCode: p.get(l.componentId)?.code ?? '', uom: p.get(l.componentId)?.baseUomCode ?? '' })),
      quality: specs.map((s) => ({ ...s, result: results.find((r) => r.specId === s.id) ?? null })),
    };
  }

  async createOrder(input: { bomId: string; plannedQty: string; sourceWarehouseId: string; outputWarehouseId: string; plannedDate: string; notes?: string | null }) {
    const b = await this.getBom(input.bomId);
    if (!b.isActive) throw new DomainError('BOM_INACTIVE', 'La fórmula está inactiva', 'business_rule');
    const type = await this.numbering.typeForEntity(MANUFACTURING_ENTITIES.order);
    if (!type) throw new DomainError('NO_SERIES', 'Configure la numeración de órdenes de producción', 'business_rule');
    const number = (await this.numbering.next(type.id, { date: input.plannedDate })).number;
    const id = newId();
    await this.db.q.insert(productionOrder).values({ id, companyId: this.db.companyId, number, productId: b.productId, bomId: b.id, plannedQty: input.plannedQty,
      sourceWarehouseId: input.sourceWarehouseId, outputWarehouseId: input.outputWarehouseId, plannedDate: input.plannedDate, notes: input.notes ?? null,
      createdBy: this.db.ctx.userId, updatedBy: this.db.ctx.userId });
    await this.writeLines(id, b, input.plannedQty);
    return this.getOrder(id);
  }

  private async writeLines(orderId: string, b: Awaited<ReturnType<ProductionService['getBom']>>, qty: string) {
    const req = explode(b, b.lines, qty);
    await this.db.q.delete(orderLine).where(eq(orderLine.orderId, orderId));
    await this.db.q.insert(orderLine).values(req.map((r, i) => ({ id: newId(), companyId: this.db.companyId, orderId, sortOrder: i, componentId: r.componentId, kind: b.lines[i]!.kind,
      theoreticalQty: r.theoretical.toString(), plannedQty: r.qty.toString() })));
  }

  async updateOrder(id: string, input: { plannedQty: string; sourceWarehouseId: string; outputWarehouseId: string; plannedDate: string; notes?: string | null }) {
    const o = await this.orderRow(id);
    if (o.status !== 'draft') throw new DomainError('NOT_DRAFT', 'Solo se modifican órdenes en borrador', 'business_rule');
    await this.db.q.update(productionOrder).set({ ...input, notes: input.notes ?? null, updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(productionOrder.id, id));
    await this.writeLines(id, await this.getBom(o.bomId), input.plannedQty);
    return this.getOrder(id);
  }

  /** Releases the order to the plant and reports shortages in the source warehouse. */
  async release(id: string) {
    const o = await this.orderRow(id);
    if (o.status !== 'draft') throw new DomainError('NOT_DRAFT', 'La orden ya fue liberada', 'business_rule');
    const shortages = await this.shortages(id);
    await this.db.q.update(productionOrder).set({ status: 'released', releasedAt: new Date().toISOString(), releasedBy: this.db.ctx.userId }).where(eq(productionOrder.id, id));
    return { ...(await this.getOrder(id)), shortages };
  }

  async shortages(id: string) {
    const o = await this.getOrder(id);
    const stock = await (await this.inventory()).stockOf(o.lines.map((l) => l.componentId), o.sourceWarehouseId);
    return o.lines.map((l) => {
      const available = stock.filter((s) => s.productId === l.componentId).reduce((a, s) => a.plus(s.qty), dec(0));
      return { componentId: l.componentId, componentName: l.componentName, uom: l.uom, required: l.plannedQty, available: available.toString(),
        shortage: available.lt(l.plannedQty) ? dec(l.plannedQty).minus(available).toString() : '0' };
    }).filter((x) => dec(x.shortage).gt(0));
  }

  async recordQuality(id: string, results: Array<{ specId: string; value: string }>) {
    const o = await this.orderRow(id);
    if (o.status !== 'released') throw new DomainError('NOT_RELEASED', 'El control de calidad se registra con la orden liberada', 'business_rule');
    const specs = (await this.listSpecs(o.productId)).filter((s) => s.isActive);
    for (const r of results) {
      const s = specs.find((x) => x.id === r.specId);
      if (!s) throw new DomainError('VALIDATION', 'Parámetro de calidad desconocido', 'validation');
      const passed = evaluateQuality([{ id: s.id, parameter: s.parameter, min: s.minValue, max: s.maxValue, required: true }], [r]).passed;
      await this.db.q.insert(qualityResult).values({ id: newId(), companyId: this.db.companyId, orderId: id, specId: s.id, parameter: s.parameter, value: r.value, passed, measuredBy: this.db.ctx.userId })
        .onConflictDoUpdate({ target: [qualityResult.orderId, qualityResult.specId], set: { value: r.value, passed, measuredAt: new Date().toISOString(), measuredBy: this.db.ctx.userId } });
    }
    const all = await this.db.q.select().from(qualityResult).where(eq(qualityResult.orderId, id));
    const ev = evaluateQuality(specs.map((s) => ({ id: s.id, parameter: s.parameter, min: s.minValue, max: s.maxValue, required: s.required })),
      all.map((r) => ({ specId: r.specId, value: r.value })));
    const missing = ev.checks.some((c) => c.missing);
    await this.db.q.update(productionOrder).set({ qcStatus: ev.passed ? 'passed' : missing && ev.checks.every((c) => c.passed || c.missing) ? 'pending' : 'failed' }).where(eq(productionOrder.id, id));
    return this.getOrder(id);
  }

  async waiveQuality(id: string, reason: string) {
    const o = await this.orderRow(id);
    if (o.status !== 'released') throw new DomainError('NOT_RELEASED', 'La orden no está liberada', 'business_rule');
    await this.db.q.update(productionOrder).set({ qcStatus: 'waived', qcWaiverReason: reason }).where(eq(productionOrder.id, id));
    return this.getOrder(id);
  }

  /**
   * Closes the order in one transaction: components leave the source warehouse (FEFO lots, real cost), the produced lot enters the
   * output warehouse at its real unit cost (materials + labor + overhead), and labor/overhead absorption is sent to accounting.
   */
  async complete(id: string, input: CompleteInput) {
    const o = await this.getOrder(id);
    if (o.status !== 'released') throw new DomainError('NOT_RELEASED', 'Libere la orden antes de cerrarla', 'business_rule');
    if (o.quality.length && o.qcStatus !== 'passed' && o.qcStatus !== 'waived') {
      throw new DomainError('QUALITY_NOT_PASSED', o.qcStatus === 'failed' ? 'El lote no aprobó el control de calidad' : 'Registre el control de calidad antes de cerrar la orden', 'business_rule');
    }
    const b = await this.getBom(o.bomId);
    const inventory = await this.inventory();
    const [product] = await inventory.getProducts([o.productId]);
    const actualByLine = new Map((input.lines ?? []).map((l) => [l.lineId, l.actualQty]));
    const consumption = o.lines.map((l) => ({ line: l, qty: dec(actualByLine.get(l.id) ?? l.plannedQty) })).filter((x) => x.qty.gt(0));
    const consumed = await inventory.postMoves({
      date: input.completedDate, reason: 'consumption', detail: 'production', sourceEntity: MANUFACTURING_ENTITIES.order, sourceId: id, sourceNumber: o.number,
      moves: consumption.map((x) => ({ productId: x.line.componentId, warehouseId: o.sourceWarehouseId, qty: x.qty.negated().toString(), sourceLineId: x.line.id })),
    });
    const sourceMoves = await inventory.sourceMoves(MANUFACTURING_ENTITIES.order, id);
    let materials = dec(0);
    for (const x of consumption) {
      const moves = consumed.filter((m) => m.sourceLineId === x.line.id);
      const cost = moves.reduce((a, m) => a.plus(dec(m.totalCost).abs()), dec(0));
      materials = materials.plus(cost);
      const lots = sourceMoves.filter((m) => m.sourceLineId === x.line.id && m.lotCode).map((m) => ({ lotCode: m.lotCode!, qty: dec(m.qty).abs().toString(), cost: dec(m.totalCost).abs().toString() }));
      await this.db.q.update(orderLine).set({ actualQty: x.qty.toString(), cost: cost.toString(), lots }).where(eq(orderLine.id, x.line.id));
    }
    const c = lotCost(b, { plannedQty: o.plannedQty, actualQty: input.actualQty, materials: materials.toString() });
    const lotTracked = product?.tracking === 'lot';
    const lotCode = lotTracked ? input.lotCode || await this.nextLotCode(o.productCode, input.completedDate) : null;
    const lotExpiry = lotTracked ? input.lotExpiry || (b.shelfLifeDays ? addDays(input.completedDate, b.shelfLifeDays) : null) : null;
    if (lotTracked && product?.trackExpiry && !lotExpiry) throw new DomainError('VALIDATION', 'Indique la fecha de vencimiento del lote (o la vida útil en la fórmula)', 'validation', { issues: [{ path: 'lotExpiry', message: 'Obligatorio' }] });
    await inventory.postMoves({
      date: input.completedDate, reason: 'production', detail: 'production', sourceEntity: MANUFACTURING_ENTITIES.order, sourceId: id, sourceNumber: o.number,
      moves: [{ productId: o.productId, warehouseId: o.outputWarehouseId, qty: dec(input.actualQty).toString(), unitCost: c.unitCost.toString(), lotCode, lotExpiry }],
    });
    await this.db.q.update(productionOrder).set({
      status: 'posted', actualQty: input.actualQty, lotCode, lotExpiry, materialsCost: c.materials.toString(), laborCost: c.labor.toString(), overheadCost: c.overhead.toString(),
      totalCost: c.total.toString(), unitCost: c.unitCost.toString(), yieldPct: c.yieldPct.toString(), completedDate: input.completedDate, postedAt: new Date().toISOString(), postedBy: this.db.ctx.userId,
    }).where(eq(productionOrder.id, id));
    if (c.labor.plus(c.overhead).gt(0)) {
      await this.events.publish(PostingRequested, { aggregateId: id, payload: {
        eventType: 'manufacturing.order.completed', date: input.completedDate, sourceEntity: MANUFACTURING_ENTITIES.order, sourceId: id, sourceNumber: o.number,
        header: { number: o.number, labor: c.labor.toString(), overhead: c.overhead.toString() }, collections: {},
      } });
    }
    await this.events.publish(ProductionCompleted, { aggregateId: id, payload: {
      orderId: id, number: o.number, productId: o.productId, lotCode, plannedQty: dec(o.plannedQty).toString(), actualQty: dec(input.actualQty).toString(), materials: c.materials.toString(),
      labor: c.labor.toString(), overhead: c.overhead.toString(), unitCost: c.unitCost.toString(), yieldPct: c.yieldPct.toString(),
    } });
    return { ...(await this.getOrder(id)), belowExpectedYield: c.belowExpectedYield };
  }

  async cancel(id: string) {
    const o = await this.orderRow(id);
    if (o.status !== 'draft' && o.status !== 'released') throw new DomainError('NOT_CANCELLABLE', 'Solo se anulan órdenes no cerradas', 'business_rule');
    await this.db.q.update(productionOrder).set({ status: 'cancelled', updatedAt: new Date().toISOString(), updatedBy: this.db.ctx.userId }).where(eq(productionOrder.id, id));
    return this.getOrder(id);
  }

  /** Voids a closed order: the produced lot leaves stock and the components come back (fails if the lot was already used). */
  async voidOrder(id: string, reason: string) {
    const o = await this.orderRow(id);
    if (o.status !== 'posted') throw new DomainError('NOT_POSTED', 'Solo se anulan órdenes cerradas', 'business_rule');
    await (await this.inventory()).reverseSource(MANUFACTURING_ENTITIES.order, id, await this.today() > (o.completedDate ?? '') ? await this.today() : o.completedDate!, 'production', 'production');
    await this.db.q.update(productionOrder).set({ status: 'voided', voidedAt: new Date().toISOString(), voidedBy: this.db.ctx.userId, voidReason: reason }).where(eq(productionOrder.id, id));
    await this.events.publish(ReversalRequested, { aggregateId: id, payload: { sourceEntity: MANUFACTURING_ENTITIES.order, sourceId: id, eventTypes: ['manufacturing.order.completed'], reason } });
    await this.events.publish(ProductionVoided, { aggregateId: id, payload: { orderId: id, number: o.number, reason } });
    return this.getOrder(id);
  }

  private async nextLotCode(productCode: string, date: string) {
    const prefix = `${productCode}-${date.replace(/-/g, '').slice(2)}`;
    const [r] = await this.db.q.select({ n: sql<number>`count(*)::int` }).from(productionOrder)
      .where(and(eq(productionOrder.companyId, this.db.companyId), sql`${productionOrder.lotCode} like ${`${prefix}%`}`));
    return `${prefix}-${String((r?.n ?? 0) + 1).padStart(2, '0')}`;
  }

  // ---------- traceability ----------
  /**
   * Backward: the order that produced the lot and the lots it consumed (recursively for in-house intermediates).
   * Forward: every document that took the lot out (deliveries and invoices with their customer, other production orders).
   */
  async trace(productId: string, lotCode: string, depth = 0): Promise<TraceNode> {
    const inventory = await this.inventory();
    const [info] = await inventory.getProducts([productId]);
    const moves = await inventory.lotMoves(productId, lotCode);
    const [made] = await this.db.q.select().from(productionOrder)
      .where(and(eq(productionOrder.companyId, this.db.companyId), eq(productionOrder.productId, productId), eq(productionOrder.lotCode, lotCode), eq(productionOrder.status, 'posted')));
    const node: TraceNode = { productId, productCode: info?.code ?? '', productName: info?.name ?? '—', lotCode, origin: null, components: [], destinations: [] };
    const label = async (entity: string, id: string) => {
      if (!this.entities.has(entity)) return { title: entity, party: null as string | null };
      const def = this.entities.get(entity);
      const r = await def.load(id).catch(() => null);
      return { title: r && def.title ? def.title(r) : def.label, party: (r?.customerName ?? r?.supplierName ?? null) as string | null };
    };
    const firstIn = moves.find((m) => dec(m.qty).gt(0));
    if (made) {
      node.origin = { kind: 'production', entity: MANUFACTURING_ENTITIES.order, id: made.id, number: made.number, date: made.completedDate, party: null };
      if (depth < 5) {
        const lines = await this.db.q.select().from(orderLine).where(eq(orderLine.orderId, made.id));
        for (const l of lines) for (const lot of l.lots) node.components.push({ ...(await this.trace(l.componentId, lot.lotCode, depth + 1)), qty: lot.qty });
      }
    } else if (firstIn) {
      const l = await label(firstIn.sourceEntity, firstIn.sourceId);
      node.origin = { kind: firstIn.reason, entity: firstIn.sourceEntity, id: firstIn.sourceId, number: firstIn.sourceNumber, date: firstIn.date, party: l.party, title: l.title };
    }
    for (const m of moves.filter((x) => dec(x.qty).lt(0) && !x.reversed)) {
      const l = await label(m.sourceEntity, m.sourceId);
      node.destinations.push({ kind: m.reason, entity: m.sourceEntity, id: m.sourceId, number: m.sourceNumber, date: m.date, qty: dec(m.qty).abs().toString(), party: l.party, title: l.title });
    }
    return node;
  }

  // ---------- reports ----------
  async yieldReport(from: string, to: string) {
    const rows = await this.db.q.select().from(productionOrder).where(and(eq(productionOrder.companyId, this.db.companyId), eq(productionOrder.status, 'posted'),
      gte(productionOrder.completedDate, from), lte(productionOrder.completedDate, to))).orderBy(asc(productionOrder.completedDate));
    const lines = rows.length ? await this.db.q.select().from(orderLine).where(inArray(orderLine.orderId, rows.map((r) => r.id))) : [];
    const p = await this.products([...rows.map((r) => r.productId), ...lines.map((l) => l.componentId)]);
    return rows.map((r) => ({
      id: r.id, number: r.number, date: r.completedDate, productName: p.get(r.productId)?.name ?? '—', lotCode: r.lotCode, plannedQty: r.plannedQty, actualQty: r.actualQty, yieldPct: r.yieldPct,
      unitCost: r.unitCost, totalCost: r.totalCost,
      components: lines.filter((l) => l.orderId === r.id).map((l) => ({ componentName: p.get(l.componentId)?.name ?? '—', theoretical: l.theoreticalQty, actual: l.actualQty,
        // consumption over the theoretical formula quantity (scrap + losses)
        variancePct: l.actualQty && dec(l.theoreticalQty).gt(0) ? dec(l.actualQty).minus(l.theoreticalQty).dividedBy(l.theoreticalQty).times(100).toDecimalPlaces(2).toString() : null })),
    }));
  }

  // ---------- sanitary / product registrations ----------
  async listRegistrations(expiringWithinDays?: number) {
    const conds = [eq(registration.companyId, this.db.companyId)];
    if (expiringWithinDays !== undefined) conds.push(lte(registration.expiryDate, addDays(await this.today(), expiringWithinDays)));
    const rows = await this.db.q.select().from(registration).where(and(...conds)).orderBy(asc(registration.expiryDate));
    const p = await this.products(rows.map((r) => r.productId));
    const today = await this.today();
    return rows.map((r) => ({ ...r, productName: p.get(r.productId)?.name ?? '—', expired: r.expiryDate < today,
      daysLeft: Math.round((Date.parse(r.expiryDate) - Date.parse(today)) / 86_400_000) }));
  }

  async saveRegistration(id: string | null, input: { productId: string; number: string; authority: string; issuedDate?: string | null; expiryDate: string; notes?: string | null }) {
    const values = { ...input, issuedDate: input.issuedDate ?? null, notes: input.notes ?? null, updatedAt: new Date().toISOString() };
    if (id) {
      const rows = await this.db.q.update(registration).set(values).where(and(eq(registration.id, id), eq(registration.companyId, this.db.companyId))).returning();
      if (!rows.length) throw notFound('Registro sanitario', id);
      return rows[0]!;
    }
    const [row] = await this.db.q.insert(registration).values({ id: newId(), companyId: this.db.companyId, ...values }).returning();
    return row!;
  }

  can(permission: string) { return this.permissions.can(permission); }
}

export interface TraceNode {
  productId: string; productCode: string; productName: string; lotCode: string; qty?: string;
  origin: { kind: string; entity: string; id: string; number: string | null; date: string | null; party: string | null; title?: string } | null;
  components: TraceNode[];
  destinations: Array<{ kind: string; entity: string; id: string; number: string | null; date: string; qty: string; party: string | null; title: string }>;
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
