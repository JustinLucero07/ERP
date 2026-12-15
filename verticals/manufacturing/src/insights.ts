import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatasetDef, ImportColumn, ImportHandler, ImportUnit, SampleDataProvider, WidgetData, WidgetProvider } from '@erp/module-sdk';
import { companyToday, CoreSampleData, DbService, PortRegistryService } from '@erp/core';
import { InventoryPortToken } from '@erp/inventory/contracts';
import { DomainError } from '@erp/kernel';
import { ProductionService } from './application/production.service.js';

export const MANUFACTURING_DATASETS: DatasetDef[] = [{
  code: 'manufacturing.production_orders', label: 'Órdenes de producción', description: 'Lotes producidos con rendimiento y costo real', permission: 'manufacturing.order.read', dateField: 'date',
  sql: `select coalesce(o.completed_date, o.planned_date) as "date", o.number as "number", p.code as "productCode", p.name as "product", o.lot_code as "lot", o.status as "status",
    o.planned_qty as "plannedQty", o.actual_qty as "actualQty", o.yield_pct as "yieldPct", o.materials_cost as "materials", o.labor_cost as "labor", o.overhead_cost as "overhead",
    o.total_cost as "totalCost", o.unit_cost as "unitCost" from manufacturing.production_order o join inventory.product p on p.id = o.product_id`,
  fields: [
    { key: 'date', label: 'Fecha', type: 'date' }, { key: 'number', label: 'Orden', type: 'text' }, { key: 'productCode', label: 'Código', type: 'text' }, { key: 'product', label: 'Producto', type: 'text' },
    { key: 'lot', label: 'Lote', type: 'text' }, { key: 'status', label: 'Estado', type: 'text' }, { key: 'plannedQty', label: 'Planificado', type: 'number', aggregate: 'sum' },
    { key: 'actualQty', label: 'Producido', type: 'number', aggregate: 'sum' }, { key: 'yieldPct', label: 'Rendimiento %', type: 'number', aggregate: 'avg' },
    { key: 'materials', label: 'Materiales', type: 'money', aggregate: 'sum' }, { key: 'labor', label: 'Mano de obra', type: 'money', aggregate: 'sum' },
    { key: 'overhead', label: 'Indirectos', type: 'money', aggregate: 'sum' }, { key: 'totalCost', label: 'Costo total', type: 'money', aggregate: 'sum' },
    { key: 'unitCost', label: 'Costo unitario', type: 'money', aggregate: 'avg' },
  ],
  assistant: {
    topic: 'produccion', description: 'Órdenes de producción: cantidades producidas, rendimiento y costos por producto o estado.',
    measures: [{ field: 'actualQty', label: 'Unidades producidas' }, { field: 'plannedQty', label: 'Unidades planificadas' }, { field: 'totalCost', label: 'Costo total' }],
    documents: { field: 'number', label: 'órdenes' },
    groups: { producto: 'product', estado: 'status', mes: 'date' }, search: ['product', 'productCode', 'number', 'lot', 'status'],
  },
}];

@Injectable()
export class ProductionStatusWidget implements WidgetProvider {
  constructor(private readonly db: DbService) {}
  async load(): Promise<WidgetData> {
    const today = await companyToday(this.db);
    const [r] = (await this.db.q.execute(sql`select count(*) filter (where status = 'draft')::int as draft, count(*) filter (where status = 'released')::int as released,
      count(*) filter (where status = 'released' and qc_status in ('pending', 'failed'))::int as qc,
      (select count(*)::int from manufacturing.product_registration where expiry_date <= ${today}::date + 90) as regs from manufacturing.production_order`)).rows as Array<Record<string, number>>;
    return { kind: 'list', link: '/manufacturing/orders', items: [
      { label: 'Órdenes liberadas en planta', value: String(r!.released), tone: 'neutral' }, { label: 'Órdenes en borrador', value: String(r!.draft), tone: 'neutral' },
      { label: 'Con calidad pendiente o rechazada', value: String(r!.qc), tone: r!.qc ? 'warn' : 'ok' },
      { label: 'Registros sanitarios por vencer (90 días)', value: String(r!.regs), tone: r!.regs ? 'danger' : 'ok', link: '/manufacturing/registrations' },
    ] };
  }
}

const KIND: Record<string, 'material' | 'packaging'> = { 'Materia prima': 'material', 'Envase': 'packaging' };
const MODE: Record<string, 'qty' | 'pct'> = { 'Cantidad': 'qty', 'Porcentaje': 'pct' };
export const BOM_COLUMNS: ImportColumn[] = [
  { key: 'bom', header: 'Código de fórmula', type: 'text', required: true, example: 'F-DES-1L', help: 'Las filas con el mismo código forman una fórmula (una fila por componente)' },
  { key: 'product', header: 'Producto terminado', type: 'text', required: true, example: 'PT-100', help: 'Código del producto que se fabrica' },
  { key: 'name', header: 'Nombre de la fórmula', type: 'text', required: true, example: 'Desinfectante 1 L' },
  { key: 'baseQty', header: 'Lote base', type: 'number', required: true, example: '100' },
  { key: 'component', header: 'Componente', type: 'text', required: true, example: 'MP-010', help: 'Código del insumo o envase' },
  { key: 'kind', header: 'Tipo de componente', type: 'enum', required: true, options: Object.keys(KIND), example: 'Materia prima' },
  { key: 'mode', header: 'Cantidad por', type: 'enum', required: true, options: Object.keys(MODE), example: 'Cantidad', help: 'Cantidad del lote base o porcentaje del producto' },
  { key: 'qty', header: 'Cantidad', type: 'number', required: true, example: '12' },
  { key: 'scrap', header: 'Merma %', type: 'number', example: '2' },
  { key: 'labor', header: 'Mano de obra por lote', type: 'number', example: '25', help: 'Se toma de la primera fila de la fórmula' },
  { key: 'overheadPct', header: 'Indirectos %', type: 'number', example: '10' },
  { key: 'shelfLife', header: 'Vida útil (días)', type: 'number', example: '730' },
];

/** One formula per code (several rows); a new version is saved when the formula already exists. */
@Injectable()
export class BomImporter implements ImportHandler {
  constructor(private readonly db: DbService, private readonly ports: PortRegistryService, private readonly production: ProductionService) {}
  async importUnit(unit: ImportUnit) {
    const head = unit.rows[0]!;
    const inventory = await this.ports.resolve(InventoryPortToken);
    const codes = [String(head.product), ...unit.rows.map((r) => String(r.component))];
    const products = await inventory.productsByCode(codes);
    const id = (code: string, line: number) => {
      const p = products.find((x) => x.code.toLowerCase() === code.toLowerCase());
      if (!p) throw new DomainError('VALIDATION', `Fila ${line}: producto desconocido ${code}`, 'validation', { issues: [{ path: 'component', message: 'Desconocido' }] });
      return p.id;
    };
    const existing = (await this.production.listBoms()).find((b) => b.code.toLowerCase() === String(head.bom).toLowerCase());
    await this.production.saveBom(existing?.id ?? null, {
      productId: id(String(head.product), unit.lines[0]!), code: String(head.bom), name: String(head.name), baseQty: String(head.baseQty), laborCost: (head.labor as string) ?? '0',
      overheadPct: (head.overheadPct as string) ?? '0', shelfLifeDays: head.shelfLife ? Number(head.shelfLife) : null, isDefault: true,
      lines: unit.rows.map((r, i) => ({ componentId: id(String(r.component), unit.lines[i]!), kind: KIND[String(r.kind)]!, mode: MODE[String(r.mode)]!, qty: String(r.qty), scrapPct: (r.scrap as string) ?? '0' })),
    });
  }
}

/** Example plant: raw materials, packaging, a finished product with its formula and quality parameters. */
@Injectable()
export class ManufacturingSample implements SampleDataProvider {
  constructor(private readonly core: CoreSampleData, private readonly ports: PortRegistryService, private readonly production: ProductionService) {}
  async load() {
    await this.core.load();
    const inv = await this.ports.resolve(InventoryPortToken);
    const base = await inv.ensureProduct({ code: 'MP-EJ-01', name: 'Tensoactivo (ejemplo)', type: 'stockable', uomCode: 'KG', purchaseTaxCode: 'IVA15', tracking: 'lot' });
    const scent = await inv.ensureProduct({ code: 'MP-EJ-02', name: 'Fragancia (ejemplo)', type: 'stockable', uomCode: 'KG', purchaseTaxCode: 'IVA15' });
    const bottle = await inv.ensureProduct({ code: 'ENV-EJ-01', name: 'Envase 1 L (ejemplo)', type: 'stockable', uomCode: 'UND', purchaseTaxCode: 'IVA15' });
    const pt = await inv.ensureProduct({ code: 'PT-EJ-01', name: 'Limpiador multiuso 1 L (ejemplo)', type: 'stockable', uomCode: 'UND', saleTaxCode: 'IVA15', salePrice: '2.50', tracking: 'lot', trackExpiry: true });
    await this.production.saveBom(null, { productId: pt.id, code: 'F-EJ-01', name: 'Limpiador multiuso 1 L', baseQty: '100', laborCost: '20', overheadPct: '8', shelfLifeDays: 540, isDefault: true,
      lines: [{ componentId: base.id, kind: 'material', mode: 'qty', qty: '10', scrapPct: '2' }, { componentId: scent.id, kind: 'material', mode: 'qty', qty: '0.5' },
        { componentId: bottle.id, kind: 'packaging', mode: 'qty', qty: '100', scrapPct: '1' }] });
    await this.production.saveSpec(null, { productId: pt.id, parameter: 'pH', minValue: '6.5', maxValue: '8.5', required: true, sortOrder: 1 });
  }
}
