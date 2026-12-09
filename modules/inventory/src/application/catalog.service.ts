import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { DbService, EntityHooks, EntityRegistry, toPage, updateVersioned } from '@erp/core';
import { dec, DomainError, newId, notFound } from '@erp/kernel';
import { INVENTORY_ENTITIES, type ProductInfo } from '../contracts/index.js';
import { category, kitComponent, location, lot, product, productUom, productWarehouse, uom, type ProductType } from '../infrastructure/schema.js';

export interface ProductInput {
  code: string;
  name: string;
  description?: string | null;
  type: ProductType;
  categoryId?: string | null;
  baseUomId: string;
  tracking?: 'none' | 'lot' | 'serial';
  trackExpiry?: boolean;
  barcode?: string | null;
  purchaseTaxId?: string | null;
  saleTaxId?: string | null;
  salePrice?: string | null;
  variantOf?: string | null;
  attributes?: Record<string, string>;
  isActive?: boolean;
  custom?: Record<string, unknown>;
  uoms?: Array<{ uomId: string; factor: string; isPurchaseDefault?: boolean }>;
  components?: Array<{ componentId: string; qty: string }>;
  warehouses?: Array<{ warehouseId: string; minQty?: string | null; maxQty?: string | null }>;
}

const UPDATABLE = ['code', 'name', 'description', 'categoryId', 'barcode', 'purchaseTaxId', 'saleTaxId', 'salePrice', 'attributes', 'isActive', 'trackExpiry'] as const;

@Injectable()
export class CatalogService implements OnModuleInit {
  constructor(private readonly db: DbService, private readonly entities: EntityRegistry, private readonly hooks: EntityHooks) {}

  onModuleInit() {
    const opt = (v: string[]) => v.map((x) => ({ value: x, label: x }));
    this.entities.register({
      entity: INVENTORY_ENTITIES.product, moduleCode: 'inventory', label: 'Producto',
      readPermission: 'inventory.product.read', writePermission: 'inventory.product.write',
      fields: [
        { key: 'code', label: 'Código', type: 'text' }, { key: 'name', label: 'Nombre', type: 'text' },
        { key: 'type', label: 'Tipo', type: 'select', options: opt(['stockable', 'consumable', 'service', 'kit']) },
        { key: 'tracking', label: 'Control', type: 'select', options: opt(['none', 'lot', 'serial']) },
        { key: 'barcode', label: 'Código de barras', type: 'text' }, { key: 'salePrice', label: 'Precio de venta', type: 'money' },
        { key: 'lastPurchaseCost', label: 'Último costo', type: 'money' }, { key: 'isActive', label: 'Activo', type: 'boolean' },
      ],
      load: async (id) => {
        const [row] = await this.db.q.select().from(product).where(and(eq(product.id, id), isNull(product.deletedAt)));
        return row ?? null;
      },
      title: (r) => `${r.code} · ${r.name}`,
      link: (id) => `/inventory/products?id=${id}`,
    });
  }

  // ---------- units & categories ----------
  listUoms() {
    return this.db.q.select().from(uom).where(eq(uom.companyId, this.db.companyId)).orderBy(asc(uom.code));
  }

  async createUom(input: { code: string; name: string; decimals?: number }) {
    const id = newId();
    await this.db.q.insert(uom).values({ id, companyId: this.db.companyId, code: input.code, name: input.name, decimals: input.decimals ?? 2 });
    return (await this.db.q.select().from(uom).where(eq(uom.id, id)))[0]!;
  }

  async updateUom(id: string, input: { name?: string; decimals?: number; isActive?: boolean; version?: number }) {
    const { version, ...values } = input;
    const rows = await this.db.q.update(uom).set({ ...values, updatedAt: new Date().toISOString(), version: sql`${uom.version} + 1` })
      .where(and(eq(uom.id, id), ...(version !== undefined ? [eq(uom.version, version)] : []))).returning();
    if (!rows.length) throw new DomainError('VERSION_CONFLICT', 'La unidad fue modificada por otro usuario', 'conflict');
    return rows[0];
  }

  listCategories() {
    return this.db.q.select().from(category).where(and(eq(category.companyId, this.db.companyId), isNull(category.deletedAt))).orderBy(asc(category.code));
  }

  async createCategory(input: { code: string; name: string; parentId?: string | null }) {
    const id = newId();
    await this.db.q.insert(category).values({ id, companyId: this.db.companyId, code: input.code, name: input.name, parentId: input.parentId ?? null });
    return (await this.db.q.select().from(category).where(eq(category.id, id)))[0]!;
  }

  async updateCategory(id: string, input: { name?: string; parentId?: string | null }) {
    if (input.parentId === id) throw new DomainError('INVALID_PARENT', 'Una categoría no puede ser su propia madre', 'validation');
    const rows = await this.db.q.update(category).set({ ...input, updatedAt: new Date().toISOString() }).where(and(eq(category.id, id), isNull(category.deletedAt))).returning();
    if (!rows.length) throw notFound('Categoría', id);
    return rows[0];
  }

  // ---------- products ----------
  async listProducts(q: { q?: string; type?: string; categoryId?: string; active?: boolean; cursor?: string; limit: number }) {
    const conds: SQL[] = [eq(product.companyId, this.db.companyId), isNull(product.deletedAt)];
    if (q.q) {
      const t = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(or(ilike(product.name, t), ilike(product.code, t), eq(product.barcode, q.q))!);
    }
    if (q.type) conds.push(eq(product.type, q.type as ProductType));
    if (q.categoryId) conds.push(eq(product.categoryId, q.categoryId));
    if (q.active !== undefined) conds.push(eq(product.isActive, q.active));
    if (q.cursor) conds.push(lt(product.id, q.cursor));
    const rows = await this.db.q.select({
      id: product.id, code: product.code, name: product.name, type: product.type, tracking: product.tracking, categoryId: product.categoryId,
      baseUomId: product.baseUomId, baseUom: uom.code, barcode: product.barcode, salePrice: product.salePrice, lastPurchaseCost: product.lastPurchaseCost,
      isActive: product.isActive, custom: product.custom, variantOf: product.variantOf, attributes: product.attributes,
      stock: sql<string>`coalesce((select sum(b.qty) from inventory.stock_balance b where b.product_id = ${product.id}), 0)`,
    }).from(product).innerJoin(uom, eq(uom.id, product.baseUomId)).where(and(...conds)).orderBy(desc(product.id)).limit(q.limit + 1);
    return toPage(rows, q.limit);
  }

  async getProduct(id: string) {
    const [p] = await this.db.q.select().from(product).where(and(eq(product.id, id), isNull(product.deletedAt)));
    if (!p) throw notFound('Producto', id);
    const uoms = await this.db.q.select({ id: productUom.id, uomId: productUom.uomId, code: uom.code, name: uom.name, factor: productUom.factor, isPurchaseDefault: productUom.isPurchaseDefault })
      .from(productUom).innerJoin(uom, eq(uom.id, productUom.uomId)).where(eq(productUom.productId, id));
    const components = await this.db.q.select({ componentId: kitComponent.componentId, qty: kitComponent.qty, code: product.code, name: product.name })
      .from(kitComponent).innerJoin(product, eq(product.id, kitComponent.componentId)).where(eq(kitComponent.kitId, id));
    const warehouses = await this.db.q.select().from(productWarehouse).where(eq(productWarehouse.productId, id));
    const variants = await this.db.q.select({ id: product.id, code: product.code, name: product.name, attributes: product.attributes })
      .from(product).where(and(eq(product.variantOf, id), isNull(product.deletedAt)));
    return { ...p, uoms, components, warehouses, variants };
  }

  async createProduct(input: ProductInput) {
    await this.assertProduct(input);
    const id = newId();
    const userId = this.db.ctx.userId;
    const base = {
      code: input.code, name: input.name, description: input.description ?? null, type: input.type, categoryId: input.categoryId ?? null,
      baseUomId: input.baseUomId, tracking: input.type === 'stockable' ? input.tracking ?? 'none' : 'none', trackExpiry: input.trackExpiry ?? false,
      barcode: input.barcode ?? null, purchaseTaxId: input.purchaseTaxId ?? null, saleTaxId: input.saleTaxId ?? null, salePrice: input.salePrice ?? null,
      variantOf: input.variantOf ?? null, attributes: input.attributes ?? {}, isActive: input.isActive ?? true,
    };
    const hooks = await this.hooks.beforeSave(INVENTORY_ENTITIES.product, { record: { id, ...base }, customInput: input.custom, isNew: true });
    await this.db.q.insert(product).values({ id, companyId: this.db.companyId, ...base, custom: hooks.custom, createdBy: userId, updatedBy: userId });
    await this.replaceChildren(id, input);
    await this.hooks.afterCreate(INVENTORY_ENTITIES.product, id, { id, ...base, custom: hooks.custom });
    return { ...(await this.getProduct(id)), warnings: hooks.warnings };
  }

  async updateProduct(id: string, input: Partial<ProductInput> & { version?: number }) {
    const current = await this.getProduct(id);
    const values: Record<string, unknown> = {};
    for (const k of UPDATABLE) if (k in input) values[k] = input[k as keyof ProductInput];
    if (input.type && input.type !== current.type) throw new DomainError('TYPE_LOCKED', 'El tipo de producto no se puede cambiar', 'business_rule');
    if (input.baseUomId && input.baseUomId !== current.baseUomId) throw new DomainError('UOM_LOCKED', 'La unidad base no se puede cambiar', 'business_rule');
    const hooks = await this.hooks.beforeSave(INVENTORY_ENTITIES.product, { record: { ...current, ...values }, customInput: input.custom, existingCustom: current.custom, isNew: false });
    if (input.custom !== undefined) values.custom = hooks.custom;
    await updateVersioned(this.db, product, id, input.version, values, 'Producto', isNull(product.deletedAt));
    await this.replaceChildren(id, input);
    return { ...(await this.getProduct(id)), warnings: hooks.warnings };
  }

  async deleteProduct(id: string) {
    await this.getProduct(id);
    const [stock] = await this.db.q.select({ n: sql<string>`coalesce(sum(qty), 0)` }).from(sql`inventory.stock_balance`).where(sql`product_id = ${id}`);
    if (!dec(stock?.n ?? 0).isZero()) throw new DomainError('PRODUCT_HAS_STOCK', 'No se puede eliminar un producto con stock', 'business_rule');
    await this.db.q.update(product).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(product.id, id));
  }

  /** Creates one variant per combination of attribute values (e.g. color × talla). */
  async generateVariants(id: string, attributes: Record<string, string[]>) {
    const parent = await this.getProduct(id);
    const keys = Object.keys(attributes);
    const combos = keys.reduce<Array<Record<string, string>>>((acc, k) => acc.flatMap((c) => attributes[k]!.map((v) => ({ ...c, [k]: v }))), [{}]);
    const created: string[] = [];
    for (const combo of combos) {
      const suffix = keys.map((k) => combo[k]!.toUpperCase().replace(/[^A-Z0-9]+/g, '')).join('-');
      const code = `${parent.code}-${suffix}`;
      const exists = parent.variants.some((v) => v.code === code);
      if (exists) continue;
      const v = await this.createProduct({
        code, name: `${parent.name} ${keys.map((k) => combo[k]).join(' ')}`, type: parent.type, categoryId: parent.categoryId, baseUomId: parent.baseUomId,
        tracking: parent.tracking, trackExpiry: parent.trackExpiry, purchaseTaxId: parent.purchaseTaxId, saleTaxId: parent.saleTaxId,
        salePrice: parent.salePrice, variantOf: parent.id, attributes: combo,
      });
      created.push(v.id);
    }
    return { created: created.length };
  }

  /** Ids of the products with these codes (case-insensitive). */
  async idsByCode(codes: string[]) {
    const lower = [...new Set(codes.map((c) => c.toLowerCase()))];
    const rows = await this.db.q.select({ id: product.id }).from(product)
      .where(and(eq(product.companyId, this.db.companyId), isNull(product.deletedAt), inArray(sql`lower(${product.code})`, lower)));
    return rows.map((r) => r.id);
  }

  async productInfo(ids: string[]): Promise<ProductInfo[]> {
    if (!ids.length) return [];
    const rows = await this.db.q.select({ p: product, baseUomCode: uom.code }).from(product).innerJoin(uom, eq(uom.id, product.baseUomId))
      .where(and(inArray(product.id, ids), isNull(product.deletedAt)));
    const uoms = await this.db.q.select({ productId: productUom.productId, uomId: productUom.uomId, code: uom.code, factor: productUom.factor, isPurchaseDefault: productUom.isPurchaseDefault })
      .from(productUom).innerJoin(uom, eq(uom.id, productUom.uomId)).where(inArray(productUom.productId, ids));
    return rows.map(({ p, baseUomCode }) => ({
      id: p.id, code: p.code, name: p.name, type: p.type, categoryId: p.categoryId, baseUomId: p.baseUomId, baseUomCode, tracking: p.tracking, trackExpiry: p.trackExpiry,
      purchaseTaxId: p.purchaseTaxId, saleTaxId: p.saleTaxId, lastPurchaseCost: p.lastPurchaseCost, custom: p.custom ?? {},
      uoms: [{ uomId: p.baseUomId, code: baseUomCode, factor: '1', isPurchaseDefault: !uoms.some((u) => u.productId === p.id && u.isPurchaseDefault) },
        ...uoms.filter((u) => u.productId === p.id).map((u) => ({ uomId: u.uomId, code: u.code, factor: dec(u.factor).toString(), isPurchaseDefault: u.isPurchaseDefault }))],
    }));
  }

  async toBaseQty(productId: string, uomId: string, qty: string): Promise<string> {
    const [info] = await this.productInfo([productId]);
    if (!info) throw notFound('Producto', productId);
    const u = info.uoms.find((x) => x.uomId === uomId);
    if (!u) throw new DomainError('UOM_NOT_ALLOWED', `La unidad indicada no está configurada para ${info.name}`, 'validation');
    return dec(qty).times(u.factor).toString();
  }

  // ---------- locations & lots ----------
  listLocations(warehouseId?: string) {
    const conds = [eq(location.companyId, this.db.companyId)];
    if (warehouseId) conds.push(eq(location.warehouseId, warehouseId));
    return this.db.q.select().from(location).where(and(...conds)).orderBy(asc(location.code));
  }

  async createLocation(input: { warehouseId: string; code: string; name: string }) {
    const id = newId();
    await this.db.q.insert(location).values({ id, companyId: this.db.companyId, ...input });
    return (await this.db.q.select().from(location).where(eq(location.id, id)))[0]!;
  }

  listLots(q: { productId?: string; expiringBefore?: string }) {
    const conds: SQL[] = [eq(lot.companyId, this.db.companyId)];
    if (q.productId) conds.push(eq(lot.productId, q.productId));
    if (q.expiringBefore) conds.push(sql`${lot.expiryDate} <= ${q.expiringBefore}`);
    return this.db.q.select({
      id: lot.id, code: lot.code, productId: lot.productId, productName: product.name, expiryDate: lot.expiryDate, isSerial: lot.isSerial,
      qty: sql<string>`coalesce((select sum(b.qty) from inventory.stock_balance b where b.lot_id = ${lot.id}), 0)`,
    }).from(lot).innerJoin(product, eq(product.id, lot.productId)).where(and(...conds)).orderBy(sql`${lot.expiryDate} asc nulls last`).limit(500);
  }

  // ---------------------------------------------------------------------------------------------

  private async assertProduct(input: ProductInput) {
    const [u] = await this.db.q.select().from(uom).where(eq(uom.id, input.baseUomId));
    if (!u) throw new DomainError('VALIDATION', 'Unidad base inválida', 'validation', { issues: [{ path: 'baseUomId', message: 'Unidad inválida' }] });
    if (input.type !== 'stockable' && input.tracking && input.tracking !== 'none') {
      throw new DomainError('VALIDATION', 'Solo los productos inventariables pueden llevar lotes o series', 'validation', { issues: [{ path: 'tracking', message: 'No aplica a este tipo' }] });
    }
    if (input.type === 'kit' && !(input.components?.length)) throw new DomainError('VALIDATION', 'Un kit necesita componentes', 'validation', { issues: [{ path: 'components', message: 'Agregue componentes' }] });
  }

  private async replaceChildren(id: string, input: Partial<ProductInput>) {
    const companyId = this.db.companyId;
    if (input.uoms) {
      await this.db.q.delete(productUom).where(eq(productUom.productId, id));
      if (input.uoms.length) await this.db.q.insert(productUom).values(input.uoms.map((u) => ({ id: newId(), companyId, productId: id, uomId: u.uomId, factor: u.factor, isPurchaseDefault: u.isPurchaseDefault ?? false })));
    }
    if (input.components) {
      const comps = await this.db.q.select({ id: product.id, type: product.type }).from(product).where(inArray(product.id, input.components.map((c) => c.componentId).length ? input.components.map((c) => c.componentId) : [id]));
      if (comps.some((c) => c.type === 'kit' || c.id === id)) throw new DomainError('VALIDATION', 'Un kit no puede contener kits ni a sí mismo', 'validation', { issues: [{ path: 'components', message: 'Componente inválido' }] });
      await this.db.q.delete(kitComponent).where(eq(kitComponent.kitId, id));
      if (input.components.length) await this.db.q.insert(kitComponent).values(input.components.map((c) => ({ id: newId(), companyId, kitId: id, componentId: c.componentId, qty: c.qty })));
    }
    if (input.warehouses) {
      await this.db.q.delete(productWarehouse).where(eq(productWarehouse.productId, id));
      const rows = input.warehouses.filter((w) => w.minQty || w.maxQty);
      if (rows.length) await this.db.q.insert(productWarehouse).values(rows.map((w) => ({ companyId, productId: id, warehouseId: w.warehouseId, minQty: w.minQty ?? null, maxQty: w.maxQty ?? null })));
    }
  }
}
