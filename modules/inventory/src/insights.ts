import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, ImportColumn, ImportHandler, ImportUnit, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { BranchesService, DbService, FinanceService } from '@erp/core';
import { DomainError } from '@erp/kernel';
import { CatalogService } from './application/catalog.service.js';
import { InventoryDocumentsService } from './application/documents.service.js';

const rows = async <T>(db: DbService, q: ReturnType<typeof sql>) => (await db.q.execute(q)).rows as T[];
const fail = (path: string, message: string) => new DomainError('VALIDATION', message, 'validation', { issues: [{ path, message }] });

export const INVENTORY_DATASETS: DatasetDef[] = [
  {
    code: 'inventory.products', label: 'Productos y servicios', description: 'Catálogo con tipo, categoría, unidad, precio de venta y existencia total', permission: 'inventory.product.read',
    sql: `select p.code as "code", p.name as "product", case p.type when 'stockable' then 'Inventariable' when 'consumable' then 'Consumible' when 'service' then 'Servicio' else 'Kit' end as "type",
      cat.name as "category", u.code as "uom", p.sale_price as "salePrice", p.last_purchase_cost as "lastCost", p.barcode as "barcode",
      case when p.is_active then 'Activo' else 'Inactivo' end as "status", (select coalesce(sum(b.qty), 0) from inventory.stock_balance b where b.product_id = p.id) as "stock"
      from inventory.product p join inventory.uom u on u.id = p.base_uom_id left join inventory.product_category cat on cat.id = p.category_id where p.deleted_at is null`,
    fields: [
      { key: 'code', label: 'Código', type: 'text' }, { key: 'product', label: 'Producto', type: 'text' }, { key: 'type', label: 'Tipo', type: 'text' },
      { key: 'category', label: 'Categoría', type: 'text' }, { key: 'uom', label: 'Unidad', type: 'text' }, { key: 'salePrice', label: 'Precio de venta', type: 'money', aggregate: 'avg' },
      { key: 'lastCost', label: 'Último costo', type: 'money', aggregate: 'avg' }, { key: 'barcode', label: 'Código de barras', type: 'text' }, { key: 'status', label: 'Estado', type: 'text' },
      { key: 'stock', label: 'Existencia', type: 'number', aggregate: 'sum' },
    ],
    assistant: {
      topic: 'productos', description: 'Catálogo de productos y servicios que la empresa tiene registrados (aunque no tengan existencias), con su precio de venta.',
      measures: [], documents: { field: 'code', label: 'productos y servicios' },
      groups: { tipo: 'type', categoria: 'category', estado: 'status' },
      search: ['product', 'code', 'barcode', 'category', 'type'], snapshot: true, list: ['code', 'product', 'type', 'uom', 'salePrice', 'stock'],
    },
  },
  {
    code: 'inventory.stock', label: 'Existencias valorizadas', description: 'Saldo por producto, bodega y lote con su valor al costo promedio', permission: 'inventory.valuation.read',
    sql: `select p.code as "code", p.name as "product", cat.name as "category", w.code as "warehouseCode", w.name as "warehouse", l.code as "lot", l.expiry_date as "expiry",
      b.qty as "qty", u.code as "uom", v.avg_cost as "avgCost", round(b.qty * coalesce(v.avg_cost, 0), 2) as "value"
      from inventory.stock_balance b join inventory.product p on p.id = b.product_id join core.warehouse w on w.id = b.warehouse_id join inventory.uom u on u.id = p.base_uom_id
      left join inventory.product_category cat on cat.id = p.category_id left join inventory.lot l on l.id = b.lot_id left join inventory.product_valuation v on v.product_id = p.id
      where b.qty <> 0`,
    fields: [
      { key: 'code', label: 'Código', type: 'text' }, { key: 'product', label: 'Producto', type: 'text' }, { key: 'category', label: 'Categoría', type: 'text' },
      { key: 'warehouseCode', label: 'Código de bodega', type: 'text' }, { key: 'warehouse', label: 'Bodega', type: 'text' }, { key: 'lot', label: 'Lote', type: 'text' },
      { key: 'expiry', label: 'Vencimiento', type: 'date' }, { key: 'qty', label: 'Cantidad', type: 'number', aggregate: 'sum' }, { key: 'uom', label: 'Unidad', type: 'text' },
      { key: 'avgCost', label: 'Costo promedio', type: 'money', aggregate: 'avg' }, { key: 'value', label: 'Valor', type: 'money', aggregate: 'sum' },
    ],
    assistant: {
      topic: 'existencias', description: 'Stock actual: unidades en bodega y su valor al costo (solo productos con saldo distinto de cero).',
      measures: [{ field: 'value', label: 'Valor al costo' }, { field: 'qty', label: 'Cantidad', total: false }], row: ['qty', 'value'], defaultGroup: 'producto',
      documents: { field: 'code', label: 'productos con existencia' },
      groups: { producto: 'product', bodega: 'warehouse', categoria: 'category', lote: 'lot' },
      search: ['product', 'code', 'warehouse', 'category', 'lot'], snapshot: true,
    },
  },
  {
    code: 'inventory.moves', label: 'Kardex (movimientos de inventario)', description: 'Entradas y salidas con su costo y documento de origen', permission: 'inventory.valuation.read', dateField: 'date',
    sql: `select m.move_date as "date", p.code as "code", p.name as "product", w.name as "warehouse", m.reason as "reason", m.source_number as "document", l.code as "lot",
      case when m.qty > 0 then m.qty else 0 end as "qtyIn", case when m.qty < 0 then -m.qty else 0 end as "qtyOut", m.qty as "qty", m.unit_cost as "unitCost", m.total_cost as "totalCost"
      from inventory.stock_move m join inventory.product p on p.id = m.product_id join core.warehouse w on w.id = m.warehouse_id left join inventory.lot l on l.id = m.lot_id`,
    fields: [
      { key: 'date', label: 'Fecha', type: 'date' }, { key: 'code', label: 'Código', type: 'text' }, { key: 'product', label: 'Producto', type: 'text' },
      { key: 'warehouse', label: 'Bodega', type: 'text' }, { key: 'reason', label: 'Tipo de movimiento', type: 'text' }, { key: 'document', label: 'Documento', type: 'text' },
      { key: 'lot', label: 'Lote', type: 'text' }, { key: 'qtyIn', label: 'Entradas', type: 'number', aggregate: 'sum' }, { key: 'qtyOut', label: 'Salidas', type: 'number', aggregate: 'sum' },
      { key: 'qty', label: 'Cantidad neta', type: 'number', aggregate: 'sum' }, { key: 'unitCost', label: 'Costo unitario', type: 'money', aggregate: 'avg' },
      { key: 'totalCost', label: 'Costo total', type: 'money', aggregate: 'sum' },
    ],
    assistant: {
      topic: 'kardex', description: 'Kardex: entradas y salidas de inventario por producto, bodega y tipo de movimiento.',
      measures: [{ field: 'qtyIn', label: 'Unidades que entraron' }, { field: 'qtyOut', label: 'Unidades que salieron' }, { field: 'totalCost', label: 'Costo neto movido' }],
      documents: { field: 'document', label: 'documentos' },
      groups: { producto: 'product', bodega: 'warehouse', tipo: 'reason', mes: 'date' }, search: ['product', 'code', 'warehouse', 'document', 'reason'],
    },
  },
];

@Injectable()
export class InventoryValueWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const [r] = await rows<{ v: string; n: number }>(this.db, sql`select coalesce(sum(value), 0) as v, count(*) filter (where qty > 0)::int as n from inventory.product_valuation`);
    return { kind: 'kpi', format: 'money', value: Number(r!.v), caption: `${r!.n} producto(s) con existencias`, link: '/inventory/valuation' };
  }
}

@Injectable()
export class LowStockWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const r = await rows<{ product: string; warehouse: string; qty: string; min: string }>(this.db, sql`select p.name as product, w.name as warehouse,
      coalesce((select sum(b.qty) from inventory.stock_balance b where b.product_id = pw.product_id and b.warehouse_id = pw.warehouse_id), 0) as qty, pw.min_qty as min
      from inventory.product_warehouse pw join inventory.product p on p.id = pw.product_id join core.warehouse w on w.id = pw.warehouse_id
      where pw.min_qty is not null and coalesce((select sum(b.qty) from inventory.stock_balance b where b.product_id = pw.product_id and b.warehouse_id = pw.warehouse_id), 0) < pw.min_qty
      order by p.name limit 8`);
    const n = (v: string) => new Intl.NumberFormat('es-EC', { maximumFractionDigits: 2 }).format(Number(v));
    return { kind: 'list', empty: 'Ningún producto bajo el mínimo', link: '/inventory/stock',
      items: r.map((x) => ({ label: `${x.product} · ${x.warehouse}`, value: `${n(x.qty)} / mín. ${n(x.min)}`, tone: Number(x.qty) <= 0 ? 'danger' as const : 'warn' as const })) };
  }
}

const TYPES: Record<string, 'stockable' | 'consumable' | 'service' | 'kit'> = { Inventariable: 'stockable', Consumible: 'consumable', Servicio: 'service' };
const TRACKING: Record<string, 'none' | 'lot' | 'serial'> = { Ninguno: 'none', Lote: 'lot', Serie: 'serial' };
export const PRODUCT_COLUMNS: ImportColumn[] = [
  { key: 'code', header: 'Código', type: 'text', required: true, example: 'PT-100' },
  { key: 'name', header: 'Nombre', type: 'text', required: true, example: 'Desinfectante 1 L' },
  { key: 'type', header: 'Tipo', type: 'enum', required: true, options: Object.keys(TYPES), example: 'Inventariable' },
  { key: 'category', header: 'Categoría', type: 'text', example: 'Limpieza', help: 'Si no existe se crea' },
  { key: 'uom', header: 'Unidad', type: 'text', required: true, example: 'UND', help: 'Código de la unidad de medida (UND, KG, L…)' },
  { key: 'salePrice', header: 'Precio de venta', type: 'number', example: '3.50' },
  { key: 'saleTax', header: 'Impuesto en ventas', type: 'text', example: 'IVA15', help: 'Código del impuesto (Configuración → Impuestos)' },
  { key: 'purchaseTax', header: 'Impuesto en compras', type: 'text', example: 'IVA15' },
  { key: 'barcode', header: 'Código de barras', type: 'text', example: '7861000000123' },
  { key: 'tracking', header: 'Control', type: 'enum', options: Object.keys(TRACKING), example: 'Ninguno' },
  { key: 'trackExpiry', header: 'Controla vencimiento', type: 'boolean', example: 'No' },
  { key: 'description', header: 'Descripción', type: 'text' },
];

/** One product per row; an existing code is rejected (products are edited on screen to keep their history). */
@Injectable()
export class ProductsImporter implements ImportHandler {
  constructor(private readonly db: DbService, private readonly catalog: CatalogService, private readonly finance: FinanceService) {}
  async importUnit(unit: ImportUnit) {
    const r = unit.rows[0]!;
    const uoms = await this.db.memo('imp:uoms', () => this.catalog.listUoms());
    const uom = uoms.find((u) => u.code.toLowerCase() === String(r.uom).toLowerCase());
    if (!uom) throw fail('uom', `Unidad desconocida: ${String(r.uom)}`);
    const taxes = await this.db.memo('imp:taxes', () => this.finance.listTaxes({ kind: 'vat' }));
    const tax = (code: unknown, path: string) => {
      if (!code) return null;
      const t = taxes.find((x) => x.code.toLowerCase() === String(code).toLowerCase());
      if (!t) throw fail(path, `Impuesto desconocido: ${String(code)}`);
      return t.id;
    };
    let categoryId: string | null = null;
    if (r.category) {
      const cats = await this.catalog.listCategories();
      const name = String(r.category);
      categoryId = cats.find((c) => c.name.toLowerCase() === name.toLowerCase() || c.code.toLowerCase() === name.toLowerCase())?.id
        ?? (await this.catalog.createCategory({ code: name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 20), name })).id;
    }
    await this.catalog.createProduct({ code: String(r.code), name: String(r.name), type: TYPES[String(r.type)]!, categoryId, baseUomId: uom.id,
      salePrice: (r.salePrice as string) ?? null, saleTaxId: tax(r.saleTax, 'saleTax'), purchaseTaxId: tax(r.purchaseTax, 'purchaseTax'), barcode: (r.barcode as string) ?? null,
      tracking: TRACKING[String(r.tracking ?? 'Ninguno')] ?? 'none', trackExpiry: r.trackExpiry === true, description: (r.description as string) ?? null });
  }
}

export const OPENING_STOCK_COLUMNS: ImportColumn[] = [
  { key: 'warehouse', header: 'Bodega', type: 'text', required: true, example: 'BOD-01', help: 'Código de la bodega; se crea un ajuste de inventario inicial por bodega' },
  { key: 'product', header: 'Código de producto', type: 'text', required: true, example: 'PT-100' },
  { key: 'qty', header: 'Cantidad', type: 'number', required: true, example: '120' },
  { key: 'unitCost', header: 'Costo unitario', type: 'number', required: true, example: '1.85' },
  { key: 'lot', header: 'Lote', type: 'text', help: 'Obligatorio para productos con control por lote' },
  { key: 'expiry', header: 'Vencimiento', type: 'date', help: 'Obligatorio si el producto controla vencimiento' },
];

/** One opening adjustment per warehouse, posted at the given date (it values the stock and makes its accounting entry). */
@Injectable()
export class OpeningStockImporter implements ImportHandler {
  constructor(private readonly db: DbService, private readonly branches: BranchesService, private readonly docs: InventoryDocumentsService) {}
  async importUnit(unit: ImportUnit, params: Record<string, string>) {
    const code = String(unit.rows[0]!.warehouse);
    const wh = (await this.branches.listWarehouses()).find((w) => w.code.toLowerCase() === code.toLowerCase());
    if (!wh) throw fail('warehouse', `Bodega desconocida: ${code}`);
    const lines = [];
    for (const [i, r] of unit.rows.entries()) {
      const [p] = await rows<{ id: string; uomId: string }>(this.db, sql`select id, base_uom_id as "uomId" from inventory.product where company_id = ${this.db.companyId}
        and lower(code) = lower(${String(r.product)}) and deleted_at is null`);
      if (!p) throw new DomainError('VALIDATION', `Fila ${unit.lines[i]}: producto desconocido ${String(r.product)}`, 'validation', { issues: [{ path: 'product', message: 'Desconocido' }] });
      lines.push({ productId: p.id, uomId: p.uomId, qty: String(r.qty), unitCost: String(r.unitCost), lotCode: (r.lot as string) ?? null, lotExpiry: (r.expiry as string) ?? null });
    }
    const adj = await this.docs.saveAdjustment(null, { docDate: params.date!, warehouseId: wh.id, reason: 'opening', notes: 'Saldos iniciales importados desde Excel', lines });
    await this.docs.postAdjustment(adj.id);
  }
}

/** Counted quantities of an open physical count, from a spreadsheet (product code, lot, quantity). */
@Injectable()
export class CountLinesImporter implements ImportHandler {
  constructor(private readonly docs: InventoryDocumentsService) {}
  async importUnit(unit: ImportUnit, params: Record<string, string>) {
    const count = await this.docs.getCount(params.count!);
    if (count.status !== 'draft') throw new DomainError('VALIDATION', 'La toma física ya está cerrada', 'business_rule');
    const updates: Array<{ lineId: string; countedQty: string }> = [];
    for (const [i, r] of unit.rows.entries()) {
      const code = String(r.product).trim().toLowerCase();
      const lotCode = r.lot === undefined || r.lot === null || r.lot === '' ? null : String(r.lot).trim().toLowerCase();
      const line = count.lines.find((l) => l.productCode.toLowerCase() === code && (lotCode === null ? true : (l.lotCode ?? '').toLowerCase() === lotCode));
      if (!line) throw new DomainError('VALIDATION', `Fila ${unit.lines[i]}: ${String(r.product)}${lotCode ? ` lote ${String(r.lot)}` : ''} no está en esta toma física`, 'validation', { issues: [{ path: 'product', message: 'No está en la toma' }] });
      updates.push({ lineId: line.id, countedQty: String(r.counted) });
    }
    await this.docs.setCounted(count.id, updates);
  }
}
